import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import userReducer from '@/redux/slices/user.slice'
import tenantReducer from '@/redux/slices/tenant.slice'
import featureFlagsReducer from '@/redux/slices/featureFlags.slice'
import loadingReducer from '@/redux/slices/loading.slice'
import { CstarRole } from '@/enum/cstar-role.enum'
import { Route } from './dashboard'

// `createFileRoute` returns the options object so the component can be rendered on its own,
// the same shape `__root.spec.tsx` uses.
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => options,
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))

vi.mock('@/pages/dashboard/Dashboard', () => ({
  default: () => <div>Dashboard page</div>,
}))

const getMock = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => new Promise(() => {}))
vi.mock('@/common/api', () => ({
  get: (...args: unknown[]) => getMock(...args),
}))

const TENANT_ID = 'tenant-1'

function renderRoute({
  roles = [CstarRole.NOTIFY_TEMPLATE_EDITOR],
  dashboardEnabled = true,
  rolesTenantId = TENANT_ID as string | null,
  // `null` stands for "no flags loaded for a tenant yet"; an explicit `undefined` would
  // fall back to the default above.
  flagsTenantId = TENANT_ID as string | null,
  flagsSynced = true,
} = {}) {
  const store = configureStore({
    reducer: {
      user: userReducer,
      tenant: tenantReducer,
      featureFlags: featureFlagsReducer,
      loading: loadingReducer,
    },
    preloadedState: {
      user: {
        current: null,
        cstarRoles: roles,
        isLoading: false,
        rolesLoading: false,
        rolesTenantId,
        error: null,
        rolesError: null,
      },
      tenant: {
        selectedTenant: { id: TENANT_ID, name: 'Test Tenant' } as never,
        showTenantModal: false,
      },
      featureFlags: {
        byCode: { dashboard: dashboardEnabled },
        flagsList: [],
        loading: false,
        synced: flagsSynced,
        tenantId: flagsTenantId ?? undefined,
      },
    },
  })

  const RouteComponent = (Route as unknown as { component: () => ReactNode }).component

  return render(
    <Provider store={store}>
      <RouteComponent />
    </Provider>,
  )
}

describe('/dashboard route', () => {
  it('renders the page for a user with a tenant role while the flag is on', () => {
    renderRoute()

    expect(screen.getByText('Dashboard page')).toBeInTheDocument()
  })

  it('renders 404 when the feature flag is off', () => {
    renderRoute({ dashboardEnabled: false })

    expect(screen.getByText('404')).toBeInTheDocument()
    expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument()
  })

  it('renders 404 when the user holds no role in the selected tenant', () => {
    renderRoute({ roles: [] })

    expect(screen.getByText('404')).toBeInTheDocument()
    expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument()
  })

  it('waits rather than flashing 404 while the tenant roles are still in flight', () => {
    renderRoute({ rolesTenantId: null })

    expect(screen.queryByText('404')).not.toBeInTheDocument()
    expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Loading...' })).toBeInTheDocument()
  })

  it('waits rather than flashing 404 while the tenant flags are still in flight', () => {
    renderRoute({ flagsTenantId: null })

    expect(screen.getByRole('progressbar', { name: 'Loading...' })).toBeInTheDocument()
  })

  it('does not render a flag value loaded for a different tenant', () => {
    renderRoute({ flagsTenantId: 'previous-tenant', dashboardEnabled: true })

    expect(screen.getByRole('progressbar', { name: 'Loading...' })).toBeInTheDocument()
    expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument()
  })

  it('denies access when a refresh fails after an enabled flag was cached', async () => {
    getMock.mockRejectedValueOnce(new Error('flag service down'))
    renderRoute({ flagsSynced: false, dashboardEnabled: true })

    expect(await screen.findByText('404')).toBeInTheDocument()
    expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument()
  })

  it('falls back to 404 when the flag lookup fails, instead of waiting forever', async () => {
    getMock.mockRejectedValueOnce(new Error('flag service down'))
    // Nothing loaded yet, so the hook fetches and the rejection above is what settles it.
    renderRoute({ flagsTenantId: null, flagsSynced: false, dashboardEnabled: false })

    expect(await screen.findByText('404')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('progressbar', { name: 'Loading...' })).not.toBeInTheDocument(),
    )
  })
})
