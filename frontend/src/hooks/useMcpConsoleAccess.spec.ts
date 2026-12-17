import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMcpConsoleAccess } from './useMcpConsoleAccess'
import { getMcpConsoleStatus } from '@/api/mcpConsole.api'
import UserService from '@/service/user-service'
vi.mock('@/api/mcpConsole.api', () => ({ getMcpConsoleStatus: vi.fn() }))
vi.mock('@/service/user-service', () => ({ default: { hasRole: vi.fn() } }))
describe('global MCP console access', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(UserService.hasRole).mockReturnValue(true)
  })
  afterEach(() => vi.clearAllMocks())
  it('resolves enabled access without tenant state', async () => {
    vi.mocked(getMcpConsoleStatus).mockResolvedValue({ enabled: true })
    const { result } = renderHook(useMcpConsoleAccess)
    await waitFor(() => expect(result.current).toEqual({ isResolved: true, canAccess: true }))
  })
  it('denies disabled environments', async () => {
    vi.mocked(getMcpConsoleStatus).mockResolvedValue({ enabled: false })
    const { result } = renderHook(useMcpConsoleAccess)
    await waitFor(() => expect(result.current).toEqual({ isResolved: true, canAccess: false }))
  })
  it('does not request console status for non-admins', () => {
    vi.mocked(UserService.hasRole).mockReturnValue(false)
    const { result } = renderHook(useMcpConsoleAccess)
    expect(result.current.canAccess).toBe(false)
    expect(getMcpConsoleStatus).not.toHaveBeenCalled()
  })
})
