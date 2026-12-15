import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, userEvent, waitFor, fireEvent, within } from '@/test-utils'
import reducer, { setAdminFilter, setAdminSearch } from '@/redux/slices/usage.slice'
import { showErrorToast, showSuccessToast } from '@/redux/utils/toastUtils'
import AdminUsage from './AdminUsage'
import { updateTenantLimits } from '@/redux/thunks/usage.thunks'
import type * as UsageThunks from '@/redux/thunks/usage.thunks'
import { getAdminUsageSummary, setTenantSending } from '@/api/usage.api'
import type * as UsageApi from '@/api/usage.api'

vi.mock('@/api/usage.api', async (importOriginal) => ({
  ...(await importOriginal<typeof UsageApi>()),
  getAdminUsageSummary: vi.fn(),
  setTenantSending: vi.fn(),
}))
vi.mock('@/redux/thunks/usage.thunks', async (importOriginal) => {
  const actual = await importOriginal<typeof UsageThunks>()
  return { ...actual, updateTenantLimits: vi.fn(actual.updateTenantLimits) }
})

const mocks = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  dispatch: vi.fn(),
  admin: true,
  save: vi.fn(),
}))
vi.mock('@/redux/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) => select(mocks.state),
  useAppDispatch: () => mocks.dispatch,
}))
vi.mock('@/service/user-service', () => ({ default: { hasRole: () => mocks.admin } }))
vi.mock('@/components/NotAuthorized', () => ({ default: () => <div>Not authorized</div> }))
vi.mock('@/redux/utils/toastUtils', () => ({ showErrorToast: vi.fn(), showSuccessToast: vi.fn() }))

const row = {
  tenantId: 'tenant',
  tenantName: 'Test Tenant',
  ministryName: null,
  description: null,
  sendingEnabled: true,
  disabledReason: null,
  disabledAt: null,
  disabledBy: null,
  smsEnabled: true,
  smsFromNumber: null,
  channel: 'SMS',
  dailyLimit: 100,
  annualLimit: 1000,
  warnThresholdPercent: 80,
  usedToday: 20,
  usedThisYear: 30,
  usedThisMinute: 0,
  rateLimitPerMinute: 10,
  lastSentAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
  averageMonthlySends: 1240,
  recipientsLast30Days: 3000,
  failedLast30Days: 12,
}
let usageState: ReturnType<typeof reducer>
let tenantOptions: Array<{ id: string; name: string }> = []
function setup(overrides = {}, roles = ['NOTIFY_OPERATIONS_ADMIN']) {
  usageState = { ...reducer(undefined, { type: 'init' }), ...overrides }
  mocks.state = {
    usage: usageState,
    adminTenants: { notifyOptions: tenantOptions, notifyOptionsRequested: true },
    tenant: { selectedTenant: { id: 'tenant' } },
    user: { current: { cstarRoles: roles } },
  }
  return render(<AdminUsage />)
}

describe('AdminUsage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.admin = true
    mocks.save.mockResolvedValue(undefined)
    mocks.dispatch.mockReturnValue({ unwrap: () => mocks.save() })
    vi.mocked(getAdminUsageSummary).mockResolvedValue({
      tenants: 42,
      sentThisFiscalYear: 30,
      disabled: 0,
    })
    tenantOptions = [
      { id: 'parks', name: 'Parks Booking' },
      { id: 'roads', name: 'Roads' },
    ]
  })

  /** Opens a tenant's ⋮ menu and picks an action from it. */
  async function chooseAction(tenantName: string, action: string) {
    await userEvent.click(screen.getByRole('button', { name: `Actions for ${tenantName}` }))
    await userEvent.click(await screen.findByRole('menuitem', { name: action }))
  }
  it('summarises how many tenants use Notify under the heading', async () => {
    setup()
    expect(
      await screen.findByText('42 tenants use Notify · 30 sent this fiscal year'),
    ).toBeInTheDocument()
    expect(getAdminUsageSummary).toHaveBeenCalledTimes(1)
  })
  it('raises a failed summary as an error toast and still shows the table', async () => {
    vi.mocked(getAdminUsageSummary).mockRejectedValue(new Error('Failed to load tenant summary'))
    setup({ adminRows: [row], adminCount: 1 })
    await waitFor(() =>
      expect(showErrorToast).toHaveBeenCalledWith('Failed to load tenant summary'),
    )
    expect(screen.getByRole('row', { name: /Test Tenant/ })).toBeInTheDocument()
  })
  it('shows the empty state', () => {
    setup()
    expect(screen.getAllByText('No tenants found.')[0]).toBeInTheDocument()
  })
  it('keeps sending actions for a channel without editable limits', async () => {
    const unset = {
      ...row,
      dailyLimit: null,
      annualLimit: null,
      warnThresholdPercent: null,
      rateLimitPerMinute: null,
      usedToday: 0,
      usedThisYear: 0,
      lastSentAt: null,
      averageMonthlySends: null,
      recipientsLast30Days: 0,
      failedLast30Days: 0,
    }
    setup({ adminRows: [unset], adminCount: 1 })
    const tenantRow = screen.getByRole('row', { name: /Test Tenant/ })
    const cells = within(tenantRow)
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
    expect(cells).toEqual(['Test Tenant', '—', '—', 'Enabled', 'SMS', ''])
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Test Tenant' }))
    expect(await screen.findByRole('menuitem', { name: 'Disable sending' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /limits/ })).not.toBeInTheDocument()
  })
  it('shows one tenant row with badges for each channel', () => {
    setup({ adminRows: [{ ...row, channel: 'EMAIL' }, row], adminCount: 1 })
    expect(screen.getAllByRole('row', { name: /Test Tenant/ })).toHaveLength(1)
    const channel = within(screen.getByRole('row', { name: /Test Tenant/ })).getAllByRole('cell')[4]
    expect(within(channel).getByText('Email')).toBeInTheDocument()
    expect(within(channel).getByText('SMS')).toBeInTheDocument()
  })
  it('renders the design column order without the old usage and SMS columns', () => {
    setup({ adminRows: [row], adminCount: 1 })
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Tenant',
      'Ministry',
      'Tenant description',
      'Tenant status',
      'Channel',
      'Action',
    ])
    expect(
      screen.queryByRole('button', { name: 'Column options for Ministry' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Column options for Tenant description' }),
    ).not.toBeInTheDocument()
  })
  it('renders API ministry and description with two-line truncation and full text titles', () => {
    const ministryName = 'Children and Family Development'
    const description =
      'Manages emergency alerts and important public safety notifications. '.repeat(10)
    setup({ adminRows: [{ ...row, ministryName, description }], adminCount: 1 })
    const tenant = within(screen.getByRole('row', { name: /Test Tenant/ }))
    const ministry = tenant.getByTitle(ministryName)
    const detail = tenant.getByTitle(description.trim())
    expect(ministry).toHaveTextContent(ministryName)
    expect(detail).toHaveTextContent(description.trim())
    for (const cell of [ministry, detail]) {
      expect(cell.style.display).toBe('-webkit-box')
      expect(cell.style.webkitLineClamp).toBe('2')
      expect(cell.style.overflow).toBe('hidden')
    }
    expect(tenant.getAllByRole('cell')[0]).toHaveTextContent('Test Tenant')
  })
  it.each([null, '', '   '])('shows an em dash for absent metadata: %j', (value) => {
    setup({ adminRows: [{ ...row, ministryName: value, description: value }], adminCount: 1 })
    const cells = within(screen.getByRole('row', { name: /Test Tenant/ })).getAllByRole('cell')
    expect(cells[1]).toHaveTextContent('—')
    expect(cells[2]).toHaveTextContent('—')
    expect(cells[1].querySelector('[title]')).toBeNull()
    expect(cells[2].querySelector('[title]')).toBeNull()
  })
  it('shows loading instead of empty content', () => {
    setup({ adminLoading: true })
    expect(screen.queryByText('No tenants found.')).not.toBeInTheDocument()
    expect(screen.getAllByText(/Loading/)[0]).toBeInTheDocument()
  })
  it('shows failed loads', () => {
    setup({ adminError: 'Service unavailable' })
    expect(screen.getByRole('alert')).toHaveTextContent('Service unavailable')
  })
  it('allows authorized users to edit and save', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await chooseAction('Test Tenant', 'Edit SMS limits')
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Daily maximum' }), {
      target: { value: '60' },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(showSuccessToast).toHaveBeenCalled())
    expect(updateTenantLimits).toHaveBeenCalledWith({
      tenantId: 'tenant',
      channel: 'SMS',
      dailyLimit: 60,
      annualLimit: 1000,
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('validates numeric input without saving', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await chooseAction('Test Tenant', 'Edit SMS limits')
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Daily maximum' }), {
      target: { value: '0' },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(showErrorToast).toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it.each(['Save unavailable', new Error('failure')])('reports save errors: %s', async (error) => {
    mocks.save.mockRejectedValue(error)
    setup({ adminRows: [row], adminCount: 1 })
    await chooseAction('Test Tenant', 'Edit SMS limits')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(showErrorToast).toHaveBeenCalledWith(
        typeof error === 'string' ? error : 'Failed to update limits',
      ),
    )
    expect(screen.getByRole('spinbutton', { name: 'Daily maximum' })).toBeInTheDocument()
  })
  it('commits a trimmed tenant search when Search is pressed', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await userEvent.type(screen.getByRole('combobox', { name: 'Search tenants' }), '  Hydro ')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(mocks.dispatch).toHaveBeenCalledWith(setAdminSearch('Hydro'))
  })
  it('suggests matching tenants as you type and searches for the one picked', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await userEvent.type(screen.getByRole('combobox', { name: 'Search tenants' }), 'park')

    const options = within(await screen.findByRole('listbox')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['Parks Booking'])
    await userEvent.click(options[0])

    expect(mocks.dispatch).toHaveBeenCalledWith(setAdminSearch('Parks Booking'))
    expect(screen.getByRole('combobox', { name: 'Search tenants' })).toHaveValue('Parks Booking')
  })
  it('searches for the typed text on Enter when no suggestion is highlighted', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await userEvent.type(screen.getByRole('combobox', { name: 'Search tenants' }), 'oad{Enter}')
    expect(mocks.dispatch).toHaveBeenCalledWith(setAdminSearch('oad'))
  })
  it('still searches typed text when there are no tenant suggestions', async () => {
    tenantOptions = []
    setup({ adminRows: [row], adminCount: 1 })
    await userEvent.type(screen.getByRole('combobox', { name: 'Search tenants' }), 'Parks')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(mocks.dispatch).toHaveBeenCalledWith(setAdminSearch('Parks'))
    expect(showErrorToast).not.toHaveBeenCalled()
  })
  it('offers to clear a search that matches no tenants', async () => {
    setup({ adminSearch: 'nothing' })
    expect(
      screen.getByRole('cell', { name: /^No results found. Try a different search./ }),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(mocks.dispatch).toHaveBeenCalledWith(setAdminSearch(''))
    expect(screen.getByRole('combobox', { name: 'Search tenants' })).toHaveValue('')
  })
  it('filters by channel from the Channel column', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'Column options for Channel' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Filter by/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'SMS' }))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(mocks.dispatch).toHaveBeenCalledWith(
      setAdminFilter({ field: 'channel', values: ['SMS'] }),
    )
  })
  it('filters to disabled tenants from the Tenant status column', async () => {
    setup({ adminRows: [row], adminCount: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'Column options for Tenant status' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Filter by/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Disabled' }))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(mocks.dispatch).toHaveBeenCalledWith(
      setAdminFilter({ field: 'status', values: ['disabled'] }),
    )
  })
  it('offers to clear a channel filter that matches no tenants', async () => {
    setup({ adminFilters: { channel: ['EMAIL'] } })
    expect(
      screen.getByRole('cell', { name: /^No data match the filters applied./ }),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(mocks.dispatch).toHaveBeenCalledWith(setAdminFilter({ field: 'channel', values: [] }))
  })
  it('denies users without the administrator role and does not fetch', () => {
    mocks.admin = false
    setup()
    expect(screen.getAllByText('Not authorized')[0]).toBeInTheDocument()
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(getAdminUsageSummary).not.toHaveBeenCalled()
  })

  describe('sending', () => {
    const emailRow = { ...row, channel: 'EMAIL' }
    const disabledRow = {
      ...row,
      sendingEnabled: false,
      disabledReason: 'Unpaid invoice',
      disabledAt: '2026-11-01T16:00:00.000Z',
      disabledBy: 'Pat Admin',
    }

    beforeEach(() => {
      vi.mocked(setTenantSending).mockResolvedValue({ sendingEnabled: false })
    })

    it('offers each channel with limits and the sending toggle in one menu', async () => {
      setup({ adminRows: [emailRow, row], adminCount: 1 })
      await userEvent.click(screen.getByRole('button', { name: 'Actions for Test Tenant' }))
      const items = await screen.findAllByRole('menuitem')
      expect(items.map((item) => item.textContent)).toEqual([
        'Edit Email limits',
        'Edit SMS limits',
        'Disable sending',
      ])
    })

    it('marks a disabled tenant, with why, who and when on separate lines', async () => {
      setup({ adminRows: [disabledRow], adminCount: 1 })
      const sending = within(screen.getByRole('row', { name: /Test Tenant/ })).getAllByRole(
        'cell',
      )[3]
      expect(within(sending).getByText('Disabled')).toBeInTheDocument()
      expect(within(sending).getByText('Unpaid invoice')).toBeInTheDocument()
      expect(within(sending).getByText('By Pat Admin')).toBeInTheDocument()
      const when = within(sending).getByText('Nov 1, 2026')
      expect(when.tagName).toBe('TIME')
      await userEvent.click(screen.getByRole('button', { name: 'Actions for Test Tenant' }))
      expect(await screen.findByRole('menuitem', { name: 'Enable sending' })).toBeInTheDocument()
    })

    it('requires a reason to disable, then saves it and refreshes the table and summary', async () => {
      setup({ adminRows: [row], adminCount: 1 })
      await chooseAction('Test Tenant', 'Disable sending')
      const dialog = screen.getByRole('dialog', { name: 'Disable sending for Test Tenant' })

      await userEvent.click(within(dialog).getByRole('button', { name: 'Disable sending' }))
      expect(within(dialog).getByText('Enter a reason for disabling sending.')).toBeInTheDocument()
      expect(setTenantSending).not.toHaveBeenCalled()

      await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), ' Unpaid ')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Disable sending' }))

      await waitFor(() => expect(setTenantSending).toHaveBeenCalledWith('tenant', false, 'Unpaid'))
      expect(showSuccessToast).toHaveBeenCalledWith('Sending disabled for Test Tenant')
      expect(getAdminUsageSummary).toHaveBeenCalledTimes(2)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('enables with a confirmation and no reason', async () => {
      vi.mocked(setTenantSending).mockResolvedValue({ sendingEnabled: true })
      setup({ adminRows: [disabledRow], adminCount: 1 })
      await chooseAction('Test Tenant', 'Enable sending')
      const dialog = screen.getByRole('dialog', { name: 'Enable sending for Test Tenant' })

      expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Enable sending' }))

      await waitFor(() => expect(setTenantSending).toHaveBeenCalledWith('tenant', true, undefined))
    })

    it('keeps the dialog open and says why when the change fails', async () => {
      vi.mocked(setTenantSending).mockRejectedValue(
        new Error('Failed to load tenant sending: down'),
      )
      setup({ adminRows: [disabledRow], adminCount: 1 })
      await chooseAction('Test Tenant', 'Enable sending')
      await userEvent.click(screen.getByRole('button', { name: 'Enable sending' }))

      await waitFor(() =>
        expect(showErrorToast).toHaveBeenCalledWith('Failed to load tenant sending: down'),
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })
})
