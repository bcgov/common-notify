import { BadRequestException, Injectable } from '@nestjs/common'
import { McpClientService, ConsoleTool } from '../../../services/mcp/mcp-client.service'
import { SaveMcpServerDto } from './mcp-console.dto'

interface Gateway {
  id: string
  name: string
  url: string
}

@Injectable()
export class McpConsoleService {
  constructor(private readonly console: McpClientService) {}

  status() {
    return { enabled: this.console.enabled }
  }

  async list() {
    const gateways = await this.console.adminRequest<Gateway[]>('/gateways?include_inactive=true')
    return Promise.all(
      gateways.map(async ({ id, name, url }) => ({
        id,
        name,
        url,
        tools: await this.tools(id),
      })),
    )
  }

  async tools(id: string) {
    const tools = await this.console.adminRequest<ConsoleTool[]>(
      `/tools?gateway_id=${encodeURIComponent(id)}&include_inactive=true`,
    )
    // Explicit projections prevent console credentials or future fields escaping to clients.
    return tools.map(({ id, name, description, enabled }) => ({ id, name, description, enabled }))
  }

  async save(input: SaveMcpServerDto, id?: string) {
    let destination: URL
    try {
      destination = new URL(input.url)
    } catch {
      throw new BadRequestException('Invalid MCP server URL')
    }
    if (
      !['http:', 'https:'].includes(destination.protocol) ||
      destination.username ||
      destination.password ||
      destination.hash ||
      destination.search
    ) {
      throw new BadRequestException('Use an HTTP(S) URL without credentials, query or fragment')
    }
    if (id) {
      const previous = await this.console.adminRequest<Gateway>(
        `/gateways/${encodeURIComponent(id)}`,
      )
      if (previous.url !== input.url && !input.key?.trim()) {
        throw new BadRequestException('Changing the server URL requires a new key')
      }
    }
    await this.console.adminRequest(
      id ? `/gateways/${encodeURIComponent(id)}` : '/gateways',
      id ? 'PUT' : 'POST',
      {
        name: input.name,
        url: input.url,
        transport: 'STREAMABLEHTTP',
        passthrough_headers: ['X-Tenant-Id'],
        ...(input.key ? { auth_type: 'bearer', auth_token: input.key } : {}),
      },
    )
    return { success: true }
  }

  async remove(id: string) {
    await this.console.adminRequest(`/gateways/${encodeURIComponent(id)}`, 'DELETE')
    return { success: true }
  }

  async setToolState(serverId: string, toolId: string, activate: boolean) {
    if (!(await this.tools(serverId)).some((tool) => tool.id === toolId))
      throw new BadRequestException('Tool does not belong to server')
    await this.console.adminRequest(
      `/tools/${encodeURIComponent(toolId)}/state?activate=${activate}`,
      'POST',
    )
    return { success: true }
  }
}
