import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type * as Router from '@tanstack/react-router'
import { render, screen, userEvent, waitFor, within } from '@/test-utils'
import { getAllTenantsUsage, updateTenantLimits } from '@/api/usage.api'
import type { AdminTenantUsageRow } from '@/api/usage.api'
import { showErrorToast, showSuccessToast } from '@/redux/utils/toastUtils'
import MonitorTenantUsage from './MonitorTenantUsage'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))

vi.mock('@/api/usage.api', () => ({
  getAllTenantsUsage: vi.fn(),
  updateTenantLimits: vi.fn(),
}))
const access = vi.hoisted(() => ({ admin: true }))
vi.mock('@/service/user-service', () => ({ default: { hasRole: () => access.admin } }))
vi.mock('@/hooks/useNotifyTenantNames', () => ({ useNotifyTenantNames: () => ['Parks', 'Roads'] }))
vi.mock('@/components/NotAuthorized', () => ({ default: () => <div>Not authorized</div> }))
vi.mock('@/redux/utils/toastUtils', () => ({ showErrorToast: vi.fn(), showSuccessToast: vi.fn() }))

const row: AdminTenantUsageRow = {
  tenantId: 'parks',
  tenantName: 'Parks',
  ministryName: 'Environment',
  description: 'Park closure notifications',
  channel: 'EMAIL',
  rateLimitPerMinute: 1000,
  dailyLimit: 100,
  annualLimit: 1000,
  warnThresholdPercent: 80,
  usedThisMinute: 0,
  usedToday: 20,
  usedThisYear: 30,
  sendingEnabled: true,
  disabledReason: null,
  disabledAt: null,
  disabledBy: null,
  smsEnabled: true,
  smsFromNumber: null,
  lastSentAt: '2026-01-01T12:00:00Z',
  averageMonthlySends: 1240,
  recipientsLast30Days: 3000,
  failedLast30Days: 12,
}
const response = (data = [row], count = 1) => ({
  data,
  count,
  page: 1,
  limit: 15,
  totalPages: Math.ceil(count / 15),
})
const loaded = () => screen.findByRole('button', { name: 'Edit Email limits for Parks' })

describe('MonitorTenantUsage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    access.admin = true
    vi.mocked(getAllTenantsUsage).mockResolvedValue(response())
    vi.mocked(updateTenantLimits).mockResolvedValue([row])
  })

  it('renders the design columns and a separate row for each tenant/channel', async () => {
    vi.mocked(getAllTenantsUsage).mockResolvedValue(response([row, { ...row, channel: 'SMS' }]))
    render(<MonitorTenantUsage />)
    await loaded()
    expect(screen.getByRole('heading', { name: 'Monitor tenant usage' })).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Tenant',
      'Ministry',
      'Tenant description',
      'Channel',
      'Last sent date',
      'Monthly avg.',
      'Failed',
      'Daily usage',
      'Annual usage (fiscal year)',
      'Action',
    ])
    expect(screen.getAllByRole('row', { name: /Parks/ })).toHaveLength(2)
    const cells = within(screen.getAllByRole('row', { name: /Parks/ })[0]).getAllByRole('cell')
    expect(cells[1]).toHaveTextContent('Environment')
    expect(cells[2]).toHaveTextContent('Park closure notifications')
    expect(cells[5]).toHaveTextContent('1,240')
    expect(cells[6]).toHaveTextContent('12 (0.4%)')
    expect(cells[7]).toHaveTextContent('20 / 100 (20%)')
    expect(cells[8]).toHaveTextContent('30 / 1,000 (3%)')
  })

  it('starts with its own query and searches without changing Manage tenants state', async () => {
    render(<MonitorTenantUsage />)
    await loaded()
    expect(getAllTenantsUsage).toHaveBeenCalledWith(1, 15, undefined, undefined, undefined)
    await userEvent.type(screen.getByRole('combobox', { name: 'Search tenants' }), '  Roads ')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() =>
      expect(getAllTenantsUsage).toHaveBeenLastCalledWith(1, 15, 'Roads', undefined, undefined),
    )
  })

  it('forwards channel filtering and numeric sorting to the API', async () => {
    render(<MonitorTenantUsage />)
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'Column options for Channel' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Filter by/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'SMS' }))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() =>
      expect(getAllTenantsUsage).toHaveBeenLastCalledWith(
        1,
        15,
        undefined,
        ['channel:in:SMS'],
        undefined,
      ),
    )
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'Column options for Daily usage' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /High to Low/ }))
    await waitFor(() =>
      expect(getAllTenantsUsage).toHaveBeenLastCalledWith(
        1,
        15,
        undefined,
        ['channel:in:SMS'],
        '-usedToday',
      ),
    )
  })

  it.each([
    ['Tenant', 'tenantName'],
    ['Ministry', 'ministryName'],
    ['Tenant description', 'description'],
  ])('sorts %s across pages and clears the selected order', async (label, field) => {
    render(<MonitorTenantUsage />)
    await loaded()
    for (const [option, sort] of [
      ['A to Z', field],
      ['Z to A', `-${field}`],
      ['Z to A', undefined],
    ]) {
      await userEvent.click(screen.getByRole('button', { name: `Column options for ${label}` }))
      await userEvent.click(screen.getByRole('menuitem', { name: option! }))
      await waitFor(() =>
        expect(getAllTenantsUsage).toHaveBeenLastCalledWith(1, 15, undefined, undefined, sort),
      )
    }
  })

  it('paginates by tenant and resets to page one when the page size changes', async () => {
    vi.mocked(getAllTenantsUsage).mockResolvedValue(response([row], 40))
    render(<MonitorTenantUsage />)
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(getAllTenantsUsage).toHaveBeenLastCalledWith(2, 15, undefined, undefined, undefined),
    )
    await loaded()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Items per page' }), '30')
    await waitFor(() =>
      expect(getAllTenantsUsage).toHaveBeenLastCalledWith(1, 30, undefined, undefined, undefined),
    )
  })

  it('edits only the selected channel and refreshes usage after saving', async () => {
    vi.mocked(getAllTenantsUsage).mockResolvedValue(
      response([row, { ...row, channel: 'SMS', dailyLimit: 50 }]),
    )
    render(<MonitorTenantUsage />)
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'Edit SMS limits for Parks' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit SMS Limits' })
    expect(within(dialog).getByText('Parks')).toBeInTheDocument()
    const daily = within(dialog).getByLabelText('Daily maximum', { selector: 'input' })
    expect(daily).toHaveValue('50')
    await userEvent.clear(daily)
    await userEvent.type(daily, '60')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(updateTenantLimits).toHaveBeenCalledWith({
        tenantId: 'parks',
        channel: 'SMS',
        dailyLimit: 60,
        annualLimit: 1000,
      }),
    )
    expect(showSuccessToast).toHaveBeenCalledWith('SMS limits updated for Parks')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(getAllTenantsUsage).toHaveBeenCalledTimes(2)
  })

  it('keeps the limit dialog open and reports a failed save', async () => {
    vi.mocked(updateTenantLimits).mockRejectedValue(new Error('Save unavailable'))
    render(<MonitorTenantUsage />)
    await userEvent.click(await loaded())
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(showErrorToast).toHaveBeenCalledWith('Save unavailable'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('renders missing metadata and unset usage without offering to edit missing limits', async () => {
    vi.mocked(getAllTenantsUsage).mockResolvedValue(
      response([
        {
          ...row,
          ministryName: null,
          description: '',
          lastSentAt: null,
          averageMonthlySends: null,
          dailyLimit: null,
          annualLimit: null,
          warnThresholdPercent: null,
        },
      ]),
    )
    render(<MonitorTenantUsage />)
    const tenant = within(await screen.findByRole('row', { name: /Parks/ }))
    const cells = tenant.getAllByRole('cell')
    expect(cells[1]).toHaveTextContent('—')
    expect(cells[2]).toHaveTextContent('—')
    expect(cells[4]).toHaveTextContent('Never')
    expect(cells[5]).toHaveTextContent('—')
    expect(cells[7]).toHaveTextContent('Not set')
    expect(tenant.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument()
  })

  it('shows loading, empty and failed responses', async () => {
    vi.mocked(getAllTenantsUsage).mockResolvedValue(response([]))
    render(<MonitorTenantUsage />)
    expect(screen.getAllByText(/Loading/).length).toBeGreaterThan(0)
    expect((await screen.findAllByText('No tenants found.')).length).toBeGreaterThan(0)
    vi.mocked(getAllTenantsUsage).mockRejectedValue(new Error('Usage unavailable'))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Usage unavailable')
  })

  it('ignores an old response arriving after a newer search', async () => {
    let resolveFirst!: (value: ReturnType<typeof response>) => void
    vi.mocked(getAllTenantsUsage).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve
      }),
    )
    vi.mocked(getAllTenantsUsage).mockResolvedValue(response([{ ...row, tenantName: 'Roads' }]))
    render(<MonitorTenantUsage />)
    await userEvent.type(screen.getByRole('combobox', { name: 'Search tenants' }), 'Roads')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(await screen.findByRole('row', { name: /Roads/ })).toBeInTheDocument()
    resolveFirst(response([row]))
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Parks/ })).not.toBeInTheDocument(),
    )
  })

  it('does not fetch for users without admin access', () => {
    access.admin = false
    render(<MonitorTenantUsage />)
    expect(screen.getByText('Not authorized')).toBeInTheDocument()
    expect(getAllTenantsUsage).not.toHaveBeenCalled()
  })
})
