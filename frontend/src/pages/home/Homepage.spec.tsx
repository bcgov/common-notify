import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Homepage from './Homepage'
import { useFeatureFlag } from '@/config/featureFlags/useFeatureFlag'

let state: any

vi.mock('@/redux/hooks', () => ({
  useAppSelector: (selector: (value: unknown) => unknown) => selector(state),
}))

vi.mock('@/config/featureFlags/useFeatureFlag', () => ({
  useFeatureFlag: vi.fn(),
}))

vi.mock('./sections/SetupTutorialCard', () => ({
  SetupTutorialCard: () => <div>Setup tutorial</div>,
}))

vi.mock('./sections/NotificationTemplatesCard', () => ({
  NotificationTemplatesCard: () => <div>Templates card</div>,
}))

vi.mock('./sections/NotificationEventsCard', () => ({
  NotificationEventsCard: () => <div>Events card</div>,
}))

vi.mock('../dashboard/sections/NotificationStatusSection', () => ({
  NotificationStatusSection: () => <div>Status section</div>,
}))

describe('Homepage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state = { tenant: { selectedTenant: { id: 'tenant-1', name: 'Air Quality Alert' } } }
  })

  it('titles the page with the tenant and shows the overview sections', () => {
    vi.mocked(useFeatureFlag).mockReturnValue(true)
    render(<Homepage />)

    expect(screen.getByRole('heading', { name: 'Air Quality Alert' })).toBeInTheDocument()
    expect(screen.getByText('Setup tutorial')).toBeInTheDocument()
    expect(screen.getByText('Templates card')).toBeInTheDocument()
    expect(screen.getByText('Events card')).toBeInTheDocument()
    expect(screen.getByText('Status section')).toBeInTheDocument()
    expect(useFeatureFlag).toHaveBeenCalledWith('events', 'tenant-1')
  })

  it('hides the events card when the events feature is off', () => {
    vi.mocked(useFeatureFlag).mockReturnValue(false)
    render(<Homepage />)

    expect(screen.getByText('Templates card')).toBeInTheDocument()
    expect(screen.queryByText('Events card')).not.toBeInTheDocument()
  })
})
