import {
  ConsoleToken,
  ConsoleTokens,
  consoleTokens,
  rotateMcpConsoleToken,
  StoredToken,
  tokenName,
  tokenSecret,
  tokensToRevoke,
  TOKEN_PERMISSIONS,
  TokenSecret,
} from './rotate-mcp-console-token'
import { SecretData } from './kubernetes-secret'

const now = new Date('2026-12-07T12:00:00.000Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()
const settings = {
  prefix: 'notify-337-backend-',
  permissions: ['tools.read', 'tools.execute'],
  expiresInDays: 30,
  rotateAfterDays: 20,
  keepTokens: 2,
}

const created = { token: 'new-token', tokenId: 'id-new', expiresAt: '2027-01-06T12:00:00Z' }

function fakeSecret(stored: Partial<StoredToken>) {
  return { read: vi.fn().mockResolvedValue(stored), write: vi.fn() } satisfies TokenSecret
}

function fakeConsole(accepted: boolean, existing: ConsoleToken[] = []) {
  return {
    isAccepted: vi.fn().mockResolvedValue(accepted),
    adminSession: vi.fn().mockResolvedValue('session'),
    create: vi.fn().mockResolvedValue(created),
    list: vi.fn().mockResolvedValue(existing),
    revoke: vi.fn(),
  } satisfies ConsoleTokens
}

const consoleToken = (name: string, createdAt: string, isRevoked = false): ConsoleToken => ({
  id: `id-${name}`,
  name,
  createdAt,
  isRevoked,
})

describe('rotateMcpConsoleToken', () => {
  it('creates and stores a token when the Secret has none', async () => {
    const secret = fakeSecret({})
    const tokens = fakeConsole(true)

    const result = await rotateMcpConsoleToken(secret, tokens, settings, now)

    expect(result).toMatchObject({ outcome: 'rotated', reason: 'no token yet', tokenId: 'id-new' })
    expect(tokens.isAccepted).not.toHaveBeenCalled()
    expect(tokens.create).toHaveBeenCalledWith(
      'session',
      expect.stringMatching(/^notify-337-backend-/),
      30,
      ['tools.read', 'tools.execute'],
    )
    expect(secret.write).toHaveBeenCalledWith({ ...created, createdAt: now.toISOString() })
  })

  it('leaves a current, accepted token alone', async () => {
    const secret = fakeSecret({ token: 'current', createdAt: daysAgo(3) })
    const tokens = fakeConsole(true)

    const result = await rotateMcpConsoleToken(secret, tokens, settings, now)

    expect(result).toEqual({ outcome: 'unchanged', reason: 'token is current and accepted' })
    expect(tokens.isAccepted).toHaveBeenCalledWith('current')
    expect(tokens.adminSession).not.toHaveBeenCalled()
    expect(secret.write).not.toHaveBeenCalled()
  })

  it('rotates a token that has reached rotateAfterDays without asking the console', async () => {
    const tokens = fakeConsole(true)

    const result = await rotateMcpConsoleToken(
      fakeSecret({ token: 'old', createdAt: daysAgo(20) }),
      tokens,
      settings,
      now,
    )

    expect(result).toMatchObject({ outcome: 'rotated', reason: 'token is 20 days old' })
    expect(tokens.isAccepted).not.toHaveBeenCalled()
  })

  it('rotates a token the console rejects', async () => {
    const result = await rotateMcpConsoleToken(
      fakeSecret({ token: 'revoked', createdAt: daysAgo(1) }),
      fakeConsole(false),
      settings,
      now,
    )

    expect(result).toMatchObject({ outcome: 'rotated', reason: 'console rejected the token' })
  })

  it('stores the new token before revoking old ones', async () => {
    const order: string[] = []
    const secret = fakeSecret({})
    secret.write.mockImplementation(async () => void order.push('write'))
    const tokens = fakeConsole(true, [
      consoleToken('notify-337-backend-a', daysAgo(40)),
      consoleToken('notify-337-backend-b', daysAgo(20)),
      consoleToken('notify-337-backend-c', daysAgo(0)),
    ])
    tokens.revoke.mockImplementation(async () => void order.push('revoke'))

    const result = await rotateMcpConsoleToken(secret, tokens, settings, now)

    expect(order).toEqual(['write', 'revoke'])
    expect(tokens.revoke).toHaveBeenCalledWith('session', 'id-notify-337-backend-a')
    expect(result).toMatchObject({ revoked: ['notify-337-backend-a'] })
  })

  it('does not touch the Secret when the console check fails', async () => {
    const secret = fakeSecret({ token: 'current', createdAt: daysAgo(1) })
    const tokens = fakeConsole(true)
    tokens.isAccepted.mockRejectedValue(new Error('GET /tools failed: HTTP 503'))

    await expect(rotateMcpConsoleToken(secret, tokens, settings, now)).rejects.toThrow('HTTP 503')
    expect(secret.write).not.toHaveBeenCalled()
  })

  it('revokes nothing when creating the token fails', async () => {
    const secret = fakeSecret({})
    const tokens = fakeConsole(true, [consoleToken('notify-337-backend-a', daysAgo(40))])
    tokens.create.mockRejectedValue(new Error('POST /tokens failed: HTTP 400'))

    await expect(rotateMcpConsoleToken(secret, tokens, settings, now)).rejects.toThrow('HTTP 400')
    expect(secret.write).not.toHaveBeenCalled()
    expect(tokens.revoke).not.toHaveBeenCalled()
  })
})

describe('tokensToRevoke', () => {
  it('keeps the newest live tokens of this release and ignores everything else', () => {
    const tokens = [
      consoleToken('notify-337-backend-old', daysAgo(30)),
      consoleToken('notify-337-backend-new', daysAgo(0)),
      consoleToken('notify-337-backend-mid', daysAgo(10)),
      consoleToken('notify-337-backend-gone', daysAgo(50), true),
      consoleToken('notify-999-backend-other', daysAgo(90)),
    ]

    expect(tokensToRevoke(tokens, 'notify-337-backend-', 2).map((t) => t.name)).toEqual([
      'notify-337-backend-old',
    ])
  })
})

describe('tokenName', () => {
  it('carries the prefix, a compact UTC timestamp and a random suffix', () => {
    expect(tokenName('notify-337-backend-', now)).toMatch(
      /^notify-337-backend-20261207T120000Z-[0-9a-f]{6}$/,
    )
  })

  it('differs between two runs in the same second', () => {
    expect(tokenName('p-', now)).not.toBe(tokenName('p-', now))
  })
})

describe('tokenSecret', () => {
  const data = (values: Record<string, string>) =>
    ({ read: vi.fn().mockResolvedValue(values), patch: vi.fn() }) satisfies SecretData

  it('reads the stored token fields', async () => {
    const stored = await tokenSecret(
      data({ token: 'abc\n', token_id: 'id', created_at: '2026-12-01T00:00:00Z', expires_at: 'x' }),
    ).read()

    expect(stored).toEqual({
      token: 'abc',
      tokenId: 'id',
      createdAt: '2026-12-01T00:00:00Z',
      expiresAt: 'x',
    })
  })

  it('treats an empty Secret as having no token', async () => {
    expect((await tokenSecret(data({})).read()).token).toBeUndefined()
  })

  it('writes the token under the key the backend reads', async () => {
    const secretData = data({})
    await tokenSecret(secretData).write({ ...created, createdAt: now.toISOString() })

    expect(secretData.patch).toHaveBeenCalledWith({
      token: 'new-token',
      token_id: 'id-new',
      created_at: now.toISOString(),
      expires_at: '2027-01-06T12:00:00Z',
    })
  })
})

describe('consoleTokens', () => {
  const base = 'http://console:4444'
  const admin = { email: 'admin@example.gov', password: 'pw' }
  const respond = (status: number, body: unknown = {}) =>
    vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))

  it.each([
    [200, true],
    [401, false],
    [403, false],
  ])('checks the token against /tools (HTTP %i → %s)', async (status, accepted) => {
    const fetchFn = respond(status, [])

    expect(await consoleTokens(base, admin, fetchFn).isAccepted('tok')).toBe(accepted)
    expect(fetchFn).toHaveBeenCalledWith(
      `${base}/tools`,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tok' }),
      }),
    )
  })

  it('fails the check on a console error instead of rotating', async () => {
    await expect(consoleTokens(base, admin, respond(500)).isAccepted('tok')).rejects.toThrow(
      'GET /tools failed: HTTP 500',
    )
  })

  it('logs in as the console admin', async () => {
    const fetchFn = respond(200, { access_token: 'session' })

    expect(await consoleTokens(base, admin, fetchFn).adminSession()).toBe('session')
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${base}/auth/email/login`)
    expect(JSON.parse(init.body)).toEqual(admin)
  })

  it('creates a token with an expiry', async () => {
    const fetchFn = respond(201, {
      access_token: 'raw',
      token: { id: 'id-1', expires_at: '2027-01-06' },
    })

    const token = await consoleTokens(base, admin, fetchFn).create('session', 'name-1', 30, [
      'tools.execute',
    ])

    expect(token).toEqual({ token: 'raw', tokenId: 'id-1', expiresAt: '2027-01-06' })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${base}/tokens`)
    expect(init.headers.Authorization).toBe('Bearer session')
    expect(JSON.parse(init.body)).toMatchObject({
      name: 'name-1',
      expires_in_days: 30,
      scope: { permissions: ['tools.execute'] },
    })
  })

  it('lists and revokes tokens', async () => {
    const fetchFn = respond(200, {
      tokens: [{ id: 'id-1', name: 'n', created_at: '2026-12-01', is_revoked: false }],
    })
    const client = consoleTokens(base, admin, fetchFn)

    expect(await client.list('session')).toEqual([
      { id: 'id-1', name: 'n', createdAt: '2026-12-01', isRevoked: false },
    ])

    fetchFn.mockResolvedValue(new Response(null, { status: 204 }))
    await client.revoke('session', 'id-1')
    expect(fetchFn).toHaveBeenLastCalledWith(
      `${base}/tokens/id-1`,
      expect.objectContaining({ method: 'DELETE' }),
    )
  })

  it('reports a failed call without echoing the response', async () => {
    await expect(
      consoleTokens(base, admin, respond(400, { detail: 'secret detail' })).create(
        's',
        'n',
        30,
        [],
      ),
    ).rejects.toThrow(/^POST \/tokens failed: HTTP 400$/)
  })
})

describe('TOKEN_PERMISSIONS', () => {
  it('lets only the runtime token call tools', () => {
    expect(TOKEN_PERMISSIONS.runtime).toContain('tools.execute')
    expect(TOKEN_PERMISSIONS.admin).not.toContain('tools.execute')
  })

  it('lets only the admin token change MCP servers or tools', () => {
    const changes = (p: string) => p.startsWith('gateways.') || p === 'tools.update'
    expect(TOKEN_PERMISSIONS.runtime.filter(changes)).toEqual([])
    expect(TOKEN_PERMISSIONS.admin.filter(changes).length).toBeGreaterThan(0)
  })

  it('gives both tokens tools.read, which the rotation check uses', () => {
    expect(TOKEN_PERMISSIONS.runtime).toContain('tools.read')
    expect(TOKEN_PERMISSIONS.admin).toContain('tools.read')
  })
})
