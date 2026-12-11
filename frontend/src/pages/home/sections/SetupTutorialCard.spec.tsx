import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SetupTutorialCard } from './SetupTutorialCard'
import { completeTutorialSteps, getTutorial } from '@/api/tutorial.api'
import type { TenantTutorial } from '@/api/tutorial.api'
import { showErrorToast } from '@/redux/utils/toastUtils'
import { CstarRole } from '@/enum/cstar-role.enum'

let state: any
let roles: CstarRole[] = [CstarRole.NOTIFY_OPERATIONS_ADMIN]
let eventsEnabled = true

vi.mock('@/redux/hooks', () => ({
  useAppSelector: (selector: (value: unknown) => unknown) => selector(state),
}))

vi.mock('@/api/tutorial.api', () => ({
  getTutorial: vi.fn(),
  completeTutorialSteps: vi.fn(),
}))

vi.mock('@/redux/utils/toastUtils', () => ({
  showErrorToast: vi.fn(),
}))

vi.mock('@/hooks/useCstarRoles', () => ({
  useCstarRoles: () => ({ roles, hasTenantRole: roles.length > 0 }),
}))

vi.mock('@/config/featureFlags/useFeatureFlag', () => ({
  useFeatureFlag: () => eventsEnabled,
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: any) => <a href={to}>{children}</a>,
}))

const nothingDone: TenantTutorial = {
  getStartedVisited: false,
  tenantSettingsVisited: false,
  templateCreated: false,
  eventCreated: false,
  dismissed: false,
}

describe('SetupTutorialCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    roles = [CstarRole.NOTIFY_OPERATIONS_ADMIN]
    eventsEnabled = true
    state = { tenant: { selectedTenant: { id: 'tenant-1', name: 'Tenant 1' } } }
    vi.mocked(getTutorial).mockResolvedValue(nothingDone)
    vi.mocked(completeTutorialSteps).mockResolvedValue(nothingDone)
  })

  it('lists each step with a link to where it is done', async () => {
    render(<SetupTutorialCard />)

    expect(
      await screen.findByRole('heading', { name: 'Set up your notifications' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Get Started page' })).toHaveAttribute(
      'href',
      '/get-started',
    )
    expect(screen.getByRole('checkbox', { name: 'Set up your tenant' })).not.toBeChecked()
    expect(screen.getByRole('link', { name: 'Go to Settings page' })).toHaveAttribute(
      'href',
      '/settings',
    )
    expect(screen.getByRole('link', { name: 'Create notification template' })).toHaveAttribute(
      'href',
      '/template-create',
    )
    expect(screen.getByRole('link', { name: 'Create notification event' })).toHaveAttribute(
      'href',
      '/events/create',
    )
  })

  it('leaves out completed steps', async () => {
    vi.mocked(getTutorial).mockResolvedValue({ ...nothingDone, templateCreated: true })
    render(<SetupTutorialCard />)

    await screen.findByRole('checkbox', { name: 'Create an event' })
    expect(screen.queryByRole('checkbox', { name: 'Create a template' })).not.toBeInTheDocument()
  })

  it('removes a step when it is ticked', async () => {
    render(<SetupTutorialCard />)

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Create an event' }))

    expect(completeTutorialSteps).toHaveBeenCalledWith({ eventCreated: true })
    expect(screen.queryByRole('checkbox', { name: 'Create an event' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Create a template' })).toBeInTheDocument()
  })

  it('puts the step back and reports it when saving fails', async () => {
    vi.mocked(completeTutorialSteps).mockRejectedValue(new Error('Network down'))
    render(<SetupTutorialCard />)

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Create an event' }))

    await waitFor(() => expect(showErrorToast).toHaveBeenCalledWith('Network down'))
    expect(screen.getByRole('checkbox', { name: 'Create an event' })).not.toBeChecked()
  })

  it('hides the checklist once every step is done', async () => {
    vi.mocked(getTutorial).mockResolvedValue({
      ...nothingDone,
      getStartedVisited: true,
      tenantSettingsVisited: true,
      templateCreated: true,
    })
    const { container } = render(<SetupTutorialCard />)

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Create an event' }))

    expect(container).toBeEmptyDOMElement()
  })

  it('hides the checklist once dismissed', async () => {
    render(<SetupTutorialCard />)

    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))

    expect(completeTutorialSteps).toHaveBeenCalledWith({ dismissed: true })
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Set up your notifications' }),
      ).not.toBeInTheDocument(),
    )
  })

  it('keeps the checklist and reports it when dismissing fails', async () => {
    vi.mocked(completeTutorialSteps).mockRejectedValue(new Error('Network down'))
    render(<SetupTutorialCard />)

    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))

    await waitFor(() => expect(showErrorToast).toHaveBeenCalledWith('Network down'))
    expect(screen.getByRole('heading', { name: 'Set up your notifications' })).toBeInTheDocument()
  })

  it('stays hidden for a tenant that dismissed it', async () => {
    vi.mocked(getTutorial).mockResolvedValue({ ...nothingDone, dismissed: true })
    const { container } = render(<SetupTutorialCard />)

    await waitFor(() => expect(getTutorial).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('shows nothing before the fetch settles', () => {
    vi.mocked(getTutorial).mockReturnValue(new Promise(() => {}))
    const { container } = render(<SetupTutorialCard />)

    expect(container).toBeEmptyDOMElement()
  })

  const stepNames = () =>
    Array.from(document.querySelectorAll('.tutorial-card__step-title'), (el) => el.textContent)

  it('shows an operations admin all four steps', async () => {
    render(<SetupTutorialCard />)

    await screen.findByRole('checkbox', { name: 'Create an event' })
    expect(stepNames()).toEqual([
      'Review the Get Started page',
      'Set up your tenant',
      'Create a template',
      'Create an event',
    ])
  })

  it('shows a template editor every step but tenant setup', async () => {
    roles = [CstarRole.NOTIFY_TEMPLATE_EDITOR]
    render(<SetupTutorialCard />)

    await screen.findByRole('checkbox', { name: 'Create an event' })
    expect(stepNames()).toEqual([
      'Review the Get Started page',
      'Create a template',
      'Create an event',
    ])
  })

  it('shows a viewer only the Get Started step, and lets them dismiss', async () => {
    roles = [CstarRole.NOTIFY_VIEWER]
    render(<SetupTutorialCard />)

    await screen.findByRole('checkbox', { name: 'Review the Get Started page' })
    expect(stepNames()).toEqual(['Review the Get Started page'])
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
  })

  it("hides the checklist from a viewer once they've reviewed Get Started", async () => {
    roles = [CstarRole.NOTIFY_VIEWER]
    vi.mocked(getTutorial).mockResolvedValue({ ...nothingDone, getStartedVisited: true })
    const { container } = render(<SetupTutorialCard />)

    await waitFor(() => expect(getTutorial).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('is not shown or fetched for a user with no role in the tenant', () => {
    roles = []
    const { container } = render(<SetupTutorialCard />)

    expect(container).toBeEmptyDOMElement()
    expect(getTutorial).not.toHaveBeenCalled()
  })

  it('leaves out the event step when events are turned off', async () => {
    eventsEnabled = false
    render(<SetupTutorialCard />)

    await screen.findByRole('checkbox', { name: 'Create a template' })
    expect(screen.queryByRole('checkbox', { name: 'Create an event' })).not.toBeInTheDocument()
  })
})
