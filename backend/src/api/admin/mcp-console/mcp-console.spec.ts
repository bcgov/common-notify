import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GUARDS_METADATA } from '@nestjs/common/constants'
import { McpClientService } from '../../../services/mcp/mcp-client.service'
import { McpConsoleService } from './mcp-console.service'
import { McpConsoleController } from './mcp-console.controller'
import { NotifyAdminGuard } from '../../../common/guards/notify-admin.guard'
import { ROLES_KEY } from '../../../common/decorators/roles.decorator'
import { SsoRole } from '../../../enum/sso-role.enum'

const request = vi.fn()
const service = new McpConsoleService({
  adminRequest: request,
  enabled: true,
} as unknown as McpClientService)
const input = { name: 'cstar', url: 'http://cstar/mcp' }
describe('MCP console administration', () => {
  beforeEach(() => vi.resetAllMocks())
  it('requires the global administrator role without a tenant feature guard', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, McpConsoleController)).toEqual([NotifyAdminGuard])
    expect(Reflect.getMetadata(ROLES_KEY, McpConsoleController)).toEqual([SsoRole.NOTIFY_ADMIN])
  })
  it('rejects a URL change without a replacement key', async () => {
    request.mockResolvedValueOnce({ url: 'http://original/mcp' })
    await expect(service.save(input, 'gateway')).rejects.toThrow('requires a new key')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('passes a new key to the console and drops all response secrets', async () => {
    request
      .mockResolvedValueOnce({ url: 'http://original/mcp' })
      .mockResolvedValueOnce({ auth_token: 'secret' })
    expect(await service.save({ ...input, key: 'replacement' }, 'gateway')).toEqual({
      success: true,
    })
    expect(request).toHaveBeenLastCalledWith(
      '/gateways/gateway',
      'PUT',
      expect.objectContaining({
        auth_type: 'bearer',
        auth_token: 'replacement',
        passthrough_headers: ['X-Tenant-Id'],
      }),
    )
  })
  it('preserves authentication when saving an unchanged URL without a key', async () => {
    request.mockResolvedValueOnce({ url: input.url }).mockResolvedValueOnce({})
    await service.save(input, 'gateway')
    expect(request.mock.calls[1][2]).not.toHaveProperty('auth_token')
    expect(request.mock.calls[1][2]).not.toHaveProperty('auth_type')
  })
  it('projects only safe server and tool fields', async () => {
    request
      .mockResolvedValueOnce([{ id: 'g', ...input, auth_token: 'secret' }])
      .mockResolvedValueOnce([
        {
          id: 't',
          name: 'cstar-list-groups',
          description: 'Groups',
          enabled: true,
          auth: 'secret',
        },
      ])
    expect(await service.list()).toEqual([
      {
        id: 'g',
        ...input,
        tools: [{ id: 't', name: 'cstar-list-groups', description: 'Groups', enabled: true }],
      },
    ])
  })
  it('does not accept credentials in URLs', async () => {
    await expect(
      service.save({ ...input, url: 'https://user:secret@example.com' }),
    ).rejects.toThrow('without credentials')
    expect(request).not.toHaveBeenCalled()
  })
  it('only toggles a tool belonging to the specified gateway', async () => {
    request.mockResolvedValueOnce([])
    await expect(service.setToolState('g', 'other', true)).rejects.toThrow('does not belong')
    expect(request).toHaveBeenCalledTimes(1)
  })
})
