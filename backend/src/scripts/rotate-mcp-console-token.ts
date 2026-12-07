import { randomBytes } from 'node:crypto'
import { Logger } from '@nestjs/common'
import { describeError } from '../common/utils/describe-error'
import { kubernetesSecretData, SecretData } from './kubernetes-secret'

/**
 * Keeps the backend's MCP console API token current. Run by the mcp-console-token-rotate
 * CronJob.
 *
 * When the token in the Secret is missing, rejected by the console, or older than
 * rotateAfterDays, a new one is created and written to the Secret, and only then are this
 * release's older tokens beyond the newest keepTokens revoked. The backend mounts the Secret
 * and re-reads it, so it switches without a restart while the previous token still works.
 */

export interface StoredToken {
  token: string
  tokenId: string
  createdAt: string
  expiresAt: string
}

export interface TokenSecret {
  read(): Promise<Partial<StoredToken>>
  write(token: StoredToken): Promise<void>
}

export interface ConsoleToken {
  id: string
  name: string
  createdAt: string
  isRevoked: boolean
}

export interface ConsoleTokens {
  /** False when the console rejects the token; throws on any other failure. */
  isAccepted(token: string): Promise<boolean>
  /** A session for the console admin; API tokens cannot manage tokens. */
  adminSession(): Promise<string>
  create(
    session: string,
    name: string,
    expiresInDays: number,
  ): Promise<Omit<StoredToken, 'createdAt'>>
  list(session: string): Promise<ConsoleToken[]>
  revoke(session: string, id: string): Promise<void>
}

export interface RotationSettings {
  /** PR environments share one console database, so each release only manages its own tokens. */
  prefix: string
  expiresInDays: number
  rotateAfterDays: number
  keepTokens: number
}

export type RotationResult =
  | { outcome: 'unchanged'; reason: string }
  | { outcome: 'rotated'; reason: string; tokenId: string; revoked: string[] }

const DAY_MS = 24 * 60 * 60 * 1000

/** Why the stored token must be replaced, or undefined when it is still good. */
export async function rotationReason(
  stored: Partial<StoredToken>,
  consoleTokens: ConsoleTokens,
  rotateAfterDays: number,
  now: Date,
): Promise<string | undefined> {
  if (!stored.token || !stored.createdAt) return 'no token yet'
  const ageDays = Math.floor((now.getTime() - new Date(stored.createdAt).getTime()) / DAY_MS)
  if (ageDays >= rotateAfterDays) return `token is ${ageDays} days old`
  if (!(await consoleTokens.isAccepted(stored.token))) return 'console rejected the token'
  return undefined
}

/** Unique per release and per run; two runs can land in the same second on a retry. */
export function tokenName(prefix: string, now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  return `${prefix}${stamp}-${randomBytes(3).toString('hex')}`
}

/** This release's live tokens beyond the newest `keep`. */
export function tokensToRevoke(
  tokens: ConsoleToken[],
  prefix: string,
  keep: number,
): ConsoleToken[] {
  return tokens
    .filter((token) => token.name.startsWith(prefix) && !token.isRevoked)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(keep)
}

export async function rotateMcpConsoleToken(
  secret: TokenSecret,
  consoleTokens: ConsoleTokens,
  settings: RotationSettings,
  now = new Date(),
): Promise<RotationResult> {
  const stored = await secret.read()
  const reason = await rotationReason(stored, consoleTokens, settings.rotateAfterDays, now)
  if (!reason) return { outcome: 'unchanged', reason: 'token is current and accepted' }

  const session = await consoleTokens.adminSession()
  const created = await consoleTokens.create(
    session,
    tokenName(settings.prefix, now),
    settings.expiresInDays,
  )
  // Publish the new token before revoking anything, so the backend always holds a valid one.
  await secret.write({ ...created, createdAt: now.toISOString() })

  const stale = tokensToRevoke(
    await consoleTokens.list(session),
    settings.prefix,
    settings.keepTokens,
  )
  for (const token of stale) {
    await consoleTokens.revoke(session, token.id)
  }
  return { outcome: 'rotated', reason, tokenId: created.tokenId, revoked: stale.map((t) => t.name) }
}

/** The Secret the backend mounts; `token` is the file the backend reads. */
export function tokenSecret(data: SecretData): TokenSecret {
  return {
    async read() {
      const values = await data.read()
      return {
        token: values.token?.trim(),
        tokenId: values.token_id,
        createdAt: values.created_at,
        expiresAt: values.expires_at,
      }
    },
    async write(token) {
      await data.patch({
        token: token.token,
        token_id: token.tokenId,
        created_at: token.createdAt,
        expires_at: token.expiresAt,
      })
    },
  }
}

/** ContextForge's token API. Errors report the status only, never the response body. */
export function consoleTokens(
  baseUrl: string,
  admin: { email: string; password: string },
  fetchFn: typeof fetch = fetch,
): ConsoleTokens {
  const call = async (method: string, path: string, bearer?: string, body?: unknown) => {
    const response = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${method} ${path} failed: HTTP ${response.status}`)
    return response
  }

  return {
    async isAccepted(token) {
      // API tokens may not call /tokens, so check an endpoint the backend itself uses.
      const response = await fetchFn(`${baseUrl}/gateways`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      })
      if (response.status === 401 || response.status === 403) return false
      if (!response.ok) throw new Error(`GET /gateways failed: HTTP ${response.status}`)
      return true
    },
    async adminSession() {
      const response = await call('POST', '/auth/email/login', undefined, admin)
      return ((await response.json()) as { access_token: string }).access_token
    },
    async create(session, name, expiresInDays) {
      const response = await call('POST', '/tokens', session, {
        name,
        description: 'Notify backend. Rotated automatically; do not use elsewhere.',
        expires_in_days: expiresInDays,
      })
      const body = (await response.json()) as {
        access_token: string
        token: { id: string; expires_at?: string | null }
      }
      return {
        token: body.access_token,
        tokenId: body.token.id,
        expiresAt: body.token.expires_at ?? '',
      }
    },
    async list(session) {
      const response = await call('GET', '/tokens?limit=200', session)
      const body = (await response.json()) as {
        tokens: Array<{ id: string; name: string; created_at: string; is_revoked?: boolean }>
      }
      return body.tokens.map((t) => ({
        id: t.id,
        name: t.name,
        createdAt: t.created_at,
        isRevoked: t.is_revoked ?? false,
      }))
    },
    async revoke(session, id) {
      await call('DELETE', `/tokens/${id}`, session)
    },
  }
}

function requiredEnv(names: string[]): Record<string, string> {
  const missing = names.filter((name) => !process.env[name])
  if (missing.length) throw new Error(`${missing.join(', ')} required`)
  return Object.fromEntries(names.map((name) => [name, process.env[name] as string]))
}

async function main(logger: Logger): Promise<void> {
  const env = requiredEnv([
    'MCP_CONSOLE_URL',
    'PLATFORM_ADMIN_EMAIL',
    'PLATFORM_ADMIN_PASSWORD',
    'MCP_CONSOLE_TOKEN_SECRET',
    'MCP_CONSOLE_TOKEN_PREFIX',
  ])
  const result = await rotateMcpConsoleToken(
    tokenSecret(kubernetesSecretData(env.MCP_CONSOLE_TOKEN_SECRET)),
    consoleTokens(env.MCP_CONSOLE_URL.replace(/\/$/, ''), {
      email: env.PLATFORM_ADMIN_EMAIL,
      password: env.PLATFORM_ADMIN_PASSWORD,
    }),
    {
      prefix: env.MCP_CONSOLE_TOKEN_PREFIX,
      expiresInDays: Number(process.env.EXPIRES_IN_DAYS ?? 30),
      rotateAfterDays: Number(process.env.ROTATE_AFTER_DAYS ?? 20),
      keepTokens: Number(process.env.KEEP_TOKENS ?? 2),
    },
  )
  if (result.outcome === 'unchanged') {
    logger.log(`No rotation needed: ${result.reason}`)
    return
  }
  logger.log(`Rotated (${result.reason}): stored token ${result.tokenId}`)
  result.revoked.forEach((name) => logger.log(`Revoked ${name}`))
}

if (require.main === module) {
  const logger = new Logger('RotateMcpConsoleToken')
  main(logger).catch((error: unknown) => {
    logger.error(`MCP console token rotation failed: ${describeError(error)}`)
    process.exitCode = 1
  })
}
