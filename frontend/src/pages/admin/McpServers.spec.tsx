import { render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import McpServers from './McpServers'
import {
  listMcpServers,
  saveMcpServer,
  removeMcpServer,
  setMcpToolState,
} from '@/api/mcpConsole.api'
import UserService from '@/service/user-service'
vi.mock('@/service/user-service', () => ({ default: { hasRole: vi.fn() } }))
vi.mock('@/api/mcpConsole.api', () => ({
  listMcpServers: vi.fn(),
  saveMcpServer: vi.fn(),
  removeMcpServer: vi.fn(),
  setMcpToolState: vi.fn(),
}))
vi.mock('@/redux/utils/toastUtils', () => ({ showSuccessToast: vi.fn() }))
vi.mock('@/components/PageHeading', () => ({
  default: ({ title }: { title: string }) => <h1>{title}</h1>,
}))
vi.mock('@/components/NotAuthorized', () => ({ default: () => <p>Not authorized</p> }))

describe('MCP console screen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(UserService.hasRole).mockReturnValue(true)
    vi.mocked(listMcpServers).mockResolvedValue([
      {
        id: 'g',
        name: 'cstar',
        url: 'http://cstar/mcp',
        tools: [
          { id: 't', name: 'cstar-list-groups', description: 'Tenant groups', enabled: true },
        ],
      },
    ])
    vi.mocked(saveMcpServer).mockResolvedValue({ success: true })
  })
  it('shows discovered tool names and descriptions with only a state control', async () => {
    render(<McpServers />)
    expect(await screen.findByText('cstar-list-groups')).toBeInTheDocument()
    expect(screen.getByText('Tenant groups')).toBeInTheDocument()
    expect(screen.queryByLabelText('Tool name')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add tool' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove tool' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Enable cstar-list-groups' }))
    await waitFor(() => expect(setMcpToolState).toHaveBeenCalledWith('g', 't', false))
  })
  it('keeps the key empty when editing and saves no stored key', async () => {
    render(<McpServers />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit cstar' }))
    expect(screen.getByLabelText('Server key')).toHaveValue('')
    await userEvent.click(screen.getByRole('button', { name: 'Save server' }))
    await waitFor(() =>
      expect(saveMcpServer).toHaveBeenCalledWith({
        id: 'g',
        name: 'cstar',
        url: 'http://cstar/mcp',
        key: undefined,
      }),
    )
  })
  it('requires a replacement key when the URL changes', async () => {
    const user = userEvent.setup()
    render(<McpServers />)
    await user.click(await screen.findByRole('button', { name: 'Edit cstar' }))
    await user.clear(screen.getByLabelText(/Server URL/))
    await user.type(screen.getByLabelText(/Server URL/), 'http://new/mcp')
    expect(screen.getByLabelText(/Server key/)).toBeRequired()
    await user.type(screen.getByLabelText(/Server key/), 'new-secret')
    await user.click(screen.getByRole('button', { name: 'Save server' }))
    await waitFor(() =>
      expect(saveMcpServer).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://new/mcp', key: 'new-secret' }),
      ),
    )
  })
  it('removes a server through the console API', async () => {
    render(<McpServers />)
    await userEvent.click(await screen.findByRole('button', { name: 'Remove cstar' }))
    await waitFor(() => expect(removeMcpServer).toHaveBeenCalledWith('g'))
  })
  it('does not fetch data for non-administrators', () => {
    vi.mocked(UserService.hasRole).mockReturnValue(false)
    render(<McpServers />)
    expect(screen.getByText('Not authorized')).toBeInTheDocument()
    expect(listMcpServers).not.toHaveBeenCalled()
  })
})
