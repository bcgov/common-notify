import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GetStarted from './GetStarted'
import { completeTutorialSteps } from '@/api/tutorial.api'

let hasTenantRole = false
let state: any

vi.mock('@/redux/hooks', () => ({
  useAppSelector: (selector: (value: unknown) => unknown) => selector(state),
}))

vi.mock('@/hooks/useCstarRoles', () => ({
  useCstarRoles: () => ({ hasTenantRole }),
}))

vi.mock('@/api/tutorial.api', () => ({
  completeTutorialSteps: vi.fn(() => Promise.resolve()),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: any) => <a href={to}>{children}</a>,
}))

describe('GetStarted page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hasTenantRole = false
    state = { tenant: { selectedTenant: { id: 'tenant-1', name: 'Tenant One' } } }
  })

  it('shows the page heading', () => {
    render(<GetStarted />)

    expect(screen.getByRole('heading', { name: 'Get Started', level: 1 })).toBeInTheDocument()
  })

  it('shows the send options and troubleshooting topics, expanded', () => {
    render(<GetStarted />)

    for (const label of [
      '1. Send using the API',
      '2. Send using the Notify interface',
      "I can't create or edit an event",
      'My notification failed',
      'My notification preview contains missing information',
    ]) {
      expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-expanded', 'true')
    }
    expect(screen.getByRole('link', { name: 'Event Notification' })).toHaveAttribute(
      'href',
      '/events',
    )
  })

  it('links to the tech docs in a new tab, without opener access', () => {
    render(<GetStarted />)

    const link = screen.getByRole('link', { name: 'Open tech doc' })
    expect(link).toHaveAttribute(
      'href',
      'https://developer.gov.bc.ca/docs/default/component/notify/README_REPO/',
    )
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('closes the tech docs alert', async () => {
    render(<GetStarted />)

    expect(screen.getByText('Need step-by-step instructions?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /close/i }))

    expect(screen.queryByText('Need step-by-step instructions?')).not.toBeInTheDocument()
  })

  it("completes the Homepage checklist's Get Started step for anyone in the tenant", () => {
    hasTenantRole = true
    render(<GetStarted />)

    expect(completeTutorialSteps).toHaveBeenCalledWith({ getStartedVisited: true })
  })

  it('leaves the checklist alone for a user with no role in the tenant', () => {
    render(<GetStarted />)

    expect(completeTutorialSteps).not.toHaveBeenCalled()
  })
})
