import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationEventsCard } from './NotificationEventsCard'
import { getEvents } from '@/api/events.api'
import { showErrorToast } from '@/redux/utils/toastUtils'

let state: any
let canEdit = true
const navigateMock = vi.fn()

vi.mock('@/hooks/useCstarRoles', () => ({
  useCstarRoles: () => ({ canEdit }),
}))

vi.mock('@/redux/hooks', () => ({
  useAppSelector: (selector: (value: unknown) => unknown) => selector(state),
}))

vi.mock('@/api/events.api', () => ({
  getEvents: vi.fn(),
}))

vi.mock('@/redux/utils/toastUtils', () => ({
  showErrorToast: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, params }: any) => <a href={`/events/${params.eventId}`}>{children}</a>,
  useNavigate: () => navigateMock,
}))

describe('NotificationEventsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    canEdit = true
    state = { tenant: { selectedTenant: { id: 'tenant-1', name: 'Tenant 1' } } }
  })

  it('links to the two most recently updated events', async () => {
    vi.mocked(getEvents).mockResolvedValue({
      data: [{ id: 'evt-1', name: 'Order Placed' }],
    } as any)
    render(<NotificationEventsCard />)

    const link = await screen.findByRole('link', { name: 'Order Placed' })
    expect(link).toHaveAttribute('href', '/events/evt-1')
    expect(getEvents).toHaveBeenCalledWith(1, 2, undefined, '-updatedAt')
  })

  it('shows the empty state when the tenant has no events', async () => {
    vi.mocked(getEvents).mockResolvedValue({ data: [] } as any)
    render(<NotificationEventsCard />)

    expect(await screen.findByText('No events available.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('opens the create page from the button', async () => {
    vi.mocked(getEvents).mockResolvedValue({ data: [] } as any)
    render(<NotificationEventsCard />)

    screen.getByRole('button', { name: 'Create New Event' }).click()
    expect(navigateMock).toHaveBeenCalledWith({ to: '/events/create' })
    await screen.findByText('No events available.')
  })

  it('hides the create button from a read-only user', async () => {
    canEdit = false
    vi.mocked(getEvents).mockResolvedValue({ data: [] } as any)
    render(<NotificationEventsCard />)

    await screen.findByText('No events available.')
    expect(screen.queryByRole('button', { name: 'Create New Event' })).not.toBeInTheDocument()
  })

  it('reports a failed fetch', async () => {
    vi.mocked(getEvents).mockRejectedValue(new Error('Network down'))
    render(<NotificationEventsCard />)

    await vi.waitFor(() => expect(showErrorToast).toHaveBeenCalledWith('Network down'))
  })

  it('does not fetch when no tenant is selected', () => {
    state = { tenant: { selectedTenant: null } }
    render(<NotificationEventsCard />)

    expect(getEvents).not.toHaveBeenCalled()
  })
})
