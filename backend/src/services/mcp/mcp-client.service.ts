import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common'
import { readFile } from 'node:fs/promises'

export interface ConsoleTool {
  id: string
  name: string
  description?: string
  enabled: boolean
}

@Injectable()
export class McpClientService {
  get enabled(): boolean {
    return Boolean(process.env.MCP_CONSOLE_URL?.trim())
  }

  adminRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    return this.request<T>(path, method, body, undefined, 'admin')
  }

  async request<T>(
    path: string,
    method = 'GET',
    body?: unknown,
    tenantId?: string,
    scope: 'runtime' | 'admin' = 'runtime',
  ): Promise<T> {
    if (!this.enabled) throw new ServiceUnavailableException('MCP console is not enabled')
    // Mounted secrets rotate independently of the backend process.
    const token = async () => {
      try {
        const value = (
          await readFile(
            (scope === 'admin'
              ? process.env.MCP_CONSOLE_ADMIN_TOKEN_FILE
              : process.env.MCP_CONSOLE_RUNTIME_TOKEN_FILE) ||
              process.env.MCP_CONSOLE_TOKEN_FILE ||
              '/run/secrets/mcp-console/token',
            'utf8',
          )
        ).trim()
        if (value) return value
      } catch {
        // Do not expose paths or credentials in API errors.
      }
      throw new ServiceUnavailableException(
        'MCP console is not configured yet: token is unavailable',
      )
    }
    const deadline = AbortSignal.timeout(35000)
    for (let attempt = 0; attempt < 2; attempt++) {
      const credential = await token()
      let response: Response
      try {
        response = await fetch(`${process.env.MCP_CONSOLE_URL!.replace(/\/$/, '')}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${credential}`,
            'Content-Type': 'application/json',
            ...(tenantId ? { 'X-Tenant-Id': tenantId } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: deadline,
          redirect: 'error',
        })
      } catch {
        throw new BadGatewayException('MCP console request failed')
      }
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel()
        continue
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw new BadGatewayException('MCP console request failed')
      }
      if (response.status === 204) return undefined as T
      try {
        return (await response.json()) as T
      } catch {
        throw new BadGatewayException('Invalid MCP console response')
      }
    }
    throw new BadGatewayException('MCP console authentication failed')
  }

  async areToolsEnabled(serverName: string, tools: string[]): Promise<boolean> {
    if (!this.enabled) return false
    const published = await this.request<ConsoleTool[]>('/tools?include_inactive=true')
    return tools.every((tool) =>
      published.some(
        (item) => item.name === `${serverName}-${tool.replaceAll('_', '-')}` && item.enabled,
      ),
    )
  }

  async call(
    serverName: string,
    tool: string,
    tenantId: string,
    parameters: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!tenantId || !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId))
      throw new ForbiddenException('Invalid tenant context')
    const response = await this.request<{
      error?: unknown
      result?: {
        isError?: boolean
        structuredContent?: Record<string, unknown>
        content?: Array<{ type: string; text?: string }>
      }
    }>(
      '/rpc',
      'POST',
      {
        jsonrpc: '2.0',
        id: crypto.randomUUID(),
        method: 'tools/call',
        params: { name: `${serverName}-${tool.replaceAll('_', '-')}`, arguments: parameters },
      },
      tenantId,
    )
    try {
      if (response.error || !response.result || response.result.isError) throw new Error()
      const result =
        response.result.structuredContent ??
        JSON.parse(response.result.content?.find((item) => item.type === 'text')?.text ?? '')
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error()
      return result as Record<string, unknown>
    } catch {
      throw new BadGatewayException('MCP lookup failed')
    }
  }
}
