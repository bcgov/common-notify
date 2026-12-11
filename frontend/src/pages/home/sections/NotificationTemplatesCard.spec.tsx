import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationTemplatesCard } from './NotificationTemplatesCard'
import { getTemplates } from '@/api/templates.api'
import { showErrorToast } from '@/redux/utils/toastUtils'

let state: any
let canEdit = true
const navigateMock = vi.fn()

vi.mock('@/redux/hooks', () => ({
  useAppSelector: (selector: (value: unknown) => unknown) => selector(state),
}))

vi.mock('@/api/templates.api', () => ({
  getTemplates: vi.fn(),
}))

vi.mock('@/redux/utils/toastUtils', () => ({
  showErrorToast: vi.fn(),
}))

vi.mock('@/hooks/useCstarRoles', () => ({
  useCstarRoles: () => ({ canEdit }),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, params }: any) => (
    <a href={`/template-edit/${params.templateId}`}>{children}</a>
  ),
  useNavigate: () => navigateMock,
}))

describe('NotificationTemplatesCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    canEdit = true
    state = { tenant: { selectedTenant: { id: 'tenant-1', name: 'Tenant 1' } } }
  })

  it('links to the two most recently updated templates', async () => {
    vi.mocked(getTemplates).mockResolvedValue({
      data: [
        { id: 1, name: 'New Order Ready' },
        { id: 2, name: 'Extra Cheese Requested' },
      ],
    } as any)
    render(<NotificationTemplatesCard />)

    const link = await screen.findByRole('link', { name: 'New Order Ready' })
    expect(link).toHaveAttribute('href', '/template-edit/1')
    expect(screen.getByRole('link', { name: 'Extra Cheese Requested' })).toBeInTheDocument()
    expect(screen.queryByText('No templates yet.')).not.toBeInTheDocument()
    expect(getTemplates).toHaveBeenCalledWith(1, 2, undefined, '-updatedAt')
  })

  it('shows the empty state when the tenant has no templates', async () => {
    vi.mocked(getTemplates).mockResolvedValue({ data: [] } as any)
    render(<NotificationTemplatesCard />)

    expect(await screen.findByText('No templates yet.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('does not show the empty state before the fetch settles', () => {
    vi.mocked(getTemplates).mockReturnValue(new Promise(() => {}))
    render(<NotificationTemplatesCard />)

    expect(screen.queryByText('No templates yet.')).not.toBeInTheDocument()
  })

  it('opens the create page from the button', async () => {
    vi.mocked(getTemplates).mockResolvedValue({ data: [] } as any)
    render(<NotificationTemplatesCard />)

    screen.getByRole('button', { name: 'Create New Template' }).click()
    expect(navigateMock).toHaveBeenCalledWith({ to: '/template-create' })
    await screen.findByText('No templates yet.')
  })

  it('hides the create button from a read-only user', async () => {
    canEdit = false
    vi.mocked(getTemplates).mockResolvedValue({ data: [] } as any)
    render(<NotificationTemplatesCard />)

    await screen.findByText('No templates yet.')
    expect(screen.queryByRole('button', { name: 'Create New Template' })).not.toBeInTheDocument()
  })

  it('reports a failed fetch', async () => {
    vi.mocked(getTemplates).mockRejectedValue(new Error('Network down'))
    render(<NotificationTemplatesCard />)

    await vi.waitFor(() => expect(showErrorToast).toHaveBeenCalledWith('Network down'))
  })

  it('does not fetch when no tenant is selected', () => {
    state = { tenant: { selectedTenant: null } }
    render(<NotificationTemplatesCard />)

    expect(getTemplates).not.toHaveBeenCalled()
  })
})
