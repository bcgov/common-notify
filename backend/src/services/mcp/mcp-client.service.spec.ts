import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { McpClientService } from './mcp-client.service'
import { readFile } from 'node:fs/promises'

vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }))
const request = vi.fn()
const client = new McpClientService()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('MCP console client', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MCP_CONSOLE_URL', 'http://console')
    vi.stubEnv('MCP_CONSOLE_TOKEN_FILE', '/mounted/token')
    vi.stubGlobal('fetch', request)
    vi.mocked(readFile).mockResolvedValue('first-token\n')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('reads the token for every call and once again on a 401', async () => {
    vi.mocked(readFile)
      .mockResolvedValueOnce('old')
      .mockResolvedValueOnce('new')
      .mockResolvedValueOnce('rotated')
    request
      .mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(json([]))
    await client.request('/tools')
    await client.request('/tools')
    expect(request.mock.calls.map((call) => call[1].headers.Authorization)).toEqual([
      'Bearer old',
      'Bearer new',
      'Bearer rotated',
    ])
    expect(readFile).toHaveBeenCalledTimes(3)
  })
  it('uses the separately mounted runtime and admin tokens', async () => {
    vi.stubEnv('MCP_CONSOLE_RUNTIME_TOKEN_FILE', '/runtime/token')
    vi.stubEnv('MCP_CONSOLE_ADMIN_TOKEN_FILE', '/admin/token')
    request.mockImplementation(() => Promise.resolve(json([])))
    await client.request('/tools')
    await client.adminRequest('/gateways')
    expect(readFile).toHaveBeenNthCalledWith(1, '/runtime/token', 'utf8')
    expect(readFile).toHaveBeenNthCalledWith(2, '/admin/token', 'utf8')
  })
  it('fails clearly before sending a request when the token is absent', async () => {
    vi.mocked(readFile).mockRejectedValue(new Error('ENOENT'))
    await expect(client.request('/tools')).rejects.toThrow('not configured yet')
    expect(request).not.toHaveBeenCalled()
  })
  it('never sends requests when the console is disabled', async () => {
    vi.stubEnv('MCP_CONSOLE_URL', '')
    expect(await client.areToolsEnabled('cstar', ['list_groups'])).toBe(false)
    await expect(client.request('/tools')).rejects.toThrow('not enabled')
  })
  it('retries authentication only once and hides console error bodies', async () => {
    request.mockResolvedValue(json({ secret: 'must-not-escape' }, 401))
    await expect(client.request('/tools')).rejects.toThrow('MCP console request failed')
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('calls the published tool name with tenant context and keeps arguments intact', async () => {
    request.mockResolvedValue(
      json({ result: { structuredContent: { emails: [], missingGroupIds: ['gone'] } } }),
    )
    expect(
      await client.call('cstar', 'get_recipients', 'tenant-a', { groupIds: ['gone'] }),
    ).toEqual({ emails: [], missingGroupIds: ['gone'] })
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('http://console/rpc')
    expect(options.headers['X-Tenant-Id']).toBe('tenant-a')
    expect(JSON.parse(options.body)).toMatchObject({
      method: 'tools/call',
      params: { name: 'cstar-get-recipients', arguments: { groupIds: ['gone'] } },
    })
  })
  it('reads text results and rejects tool errors', async () => {
    request
      .mockResolvedValueOnce(
        json({ result: { content: [{ type: 'text', text: '{"groups":[]}' }] } }),
      )
      .mockResolvedValueOnce(json({ result: { isError: true } }))
    expect(await client.call('cstar', 'list_groups', 'tenant-a', {})).toEqual({ groups: [] })
    await expect(client.call('cstar', 'list_groups', 'tenant-a', {})).rejects.toThrow(
      'MCP lookup failed',
    )
  })
  it('rejects invalid tenant context before making a console call', async () => {
    await expect(client.call('cstar', 'list_groups', '../tenant', {})).rejects.toThrow(
      'Invalid tenant context',
    )
    expect(request).not.toHaveBeenCalled()
  })
  it('checks global published tool states', async () => {
    request.mockImplementation(() =>
      Promise.resolve(
        json([
          { name: 'cstar-list-groups', enabled: true },
          { name: 'cstar-get-recipients', enabled: false },
        ]),
      ),
    )
    expect(await client.areToolsEnabled('cstar', ['list_groups'])).toBe(true)
    expect(await client.areToolsEnabled('cstar', ['get_recipients'])).toBe(false)
  })
})
