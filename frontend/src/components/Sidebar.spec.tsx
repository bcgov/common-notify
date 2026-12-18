import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import authReducer from '@/redux/slices/auth.slice'
import cstarReducer from '@/redux/slices/cstar.slice'
import userReducer from '@/redux/slices/user.slice'
import tenantReducer from '@/redux/slices/tenant.slice'
import featureFlagsReducer from '@/redux/slices/featureFlags.slice'
import UserService from '@/service/user-service'
import Sidebar from './Sidebar'
import { useMcpConsoleAccess } from '@/hooks/useMcpConsoleAccess'
vi.mock('@/hooks/useMcpConsoleAccess', () => ({
  useMcpConsoleAccess: vi.fn(() => ({ isResolved: true, canAccess: true })),
}))

const location = vi.hoisted(() => ({ pathname: '/' }))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    className,
    activeProps: _activeProps,
    activeOptions: _activeOptions,
    ...rest
  }: any) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
  useLocation: () => location,
}))

vi.mock('@/service/user-service', () => ({
  default: {
    hasRole: vi.fn(() => false),
    doLogout: vi.fn(),
  },
}))

const mockUser = {
  id: 'user-1',
  email: 'test@example.com',
  username: 'testuser',
  displayName: 'Test User',
}

function makeStore(
  user: typeof mockUser | null = null,
  cstarRoles: string[] = [],
  featureFlags: Record<string, boolean> = {},
) {
  return configureStore({
    reducer: {
      auth: authReducer,
      cstar: cstarReducer,
      user: userReducer,
      tenant: tenantReducer,
      featureFlags: featureFlagsReducer,
    },
    preloadedState: {
      auth: {
        user,
        isAuthenticated: !!user,
        isInitializing: false,
        error: null,
      },
      cstar: {
        tenants: [],
        isLoading: false,
        hasLoaded: true,
        error: null,
      },
      user: {
        current: cstarRoles.length > 0 ? ({ cstarRoles } as any) : null,
        isLoading: false,
        rolesLoading: false,
        rolesTenantId: 'tenant-1',
        error: null,
        rolesError: null,
      },
      tenant: {
        selectedTenant: { id: 'tenant-1', name: 'Test Tenant' } as any,
        showTenantModal: false,
      },
      featureFlags: {
        byCode: featureFlags,
        flagsList: [],
        loading: false,
        // Synced for this tenant, so the flag hook does not fire a fetch during the test.
        synced: true,
        tenantId: 'tenant-1',
      },
    },
  })
}

function renderSidebar(
  user: typeof mockUser | null = null,
  cstarRoles: string[] = [],
  featureFlags: Record<string, boolean> = {},
) {
  return render(
    <Provider store={makeStore(user, cstarRoles, featureFlags)}>
      <Sidebar />
    </Provider>,
  )
}

describe('Sidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useMcpConsoleAccess).mockReturnValue({ isResolved: true, canAccess: true })
    vi.mocked(UserService.hasRole).mockReturnValue(false)
    location.pathname = '/'
  })

  it('renders primary nav items when user has CSTAR roles', () => {
    renderSidebar(null, ['NOTIFY_VIEWER'], { dashboard: true })

    expect(screen.getByRole('link', { name: /dashboard/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /templates/i })).toBeInTheDocument()
  })

  it('hides Dashboard when the dashboard feature flag is disabled', () => {
    renderSidebar(null, ['NOTIFY_VIEWER'], { dashboard: false })

    expect(screen.queryByRole('link', { name: /dashboard/i })).not.toBeInTheDocument()
  })

  it('hides Events when the events feature flag is disabled', () => {
    renderSidebar(null, ['NOTIFY_VIEWER'])

    expect(screen.queryByRole('link', { name: /events/i })).not.toBeInTheDocument()
  })

  it('shows Events when the events feature flag is enabled', () => {
    renderSidebar(null, ['NOTIFY_VIEWER'], { events: true })

    expect(screen.getByRole('link', { name: /events/i })).toBeInTheDocument()
  })

  it('hides tenant pages when user has no CSTAR roles', () => {
    renderSidebar()

    expect(screen.queryByRole('link', { name: /dashboard/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /templates/i })).not.toBeInTheDocument()
  })

  it('shows the Settings link for users with a CSTAR role', () => {
    renderSidebar(null, ['NOTIFY_OPERATIONS_ADMIN'])

    expect(screen.getByRole('link', { name: /settings/i })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('link', { name: /usage & limits/i })).not.toBeInTheDocument()
  })

  it('hides the Settings link for users with no CSTAR role', () => {
    renderSidebar()

    expect(screen.queryByRole('link', { name: /settings/i })).not.toBeInTheDocument()
  })

  it('shows the Get Started link for users with a CSTAR role', () => {
    renderSidebar(null, ['NOTIFY_VIEWER'])

    expect(screen.getByRole('link', { name: /get started/i })).toHaveAttribute(
      'href',
      '/get-started',
    )
  })

  it('hides the Get Started link for users with no CSTAR role', () => {
    renderSidebar()

    expect(screen.queryByRole('link', { name: /get started/i })).not.toBeInTheDocument()
  })

  it('shows the batch send link when the bulk notifications flag is on', () => {
    renderSidebar(null, ['NOTIFY_OPERATIONS_ADMIN'], { bulk_notifications: true })

    expect(screen.getByRole('link', { name: /send batch notification/i })).toHaveAttribute(
      'href',
      '/bulk-notifications',
    )
  })

  it('hides the batch send link when the bulk notifications flag is off', () => {
    renderSidebar(null, ['NOTIFY_OPERATIONS_ADMIN'])

    expect(screen.queryByRole('link', { name: /batch send/i })).not.toBeInTheDocument()
  })

  it('hides the batch send link from users with no CSTAR role', () => {
    renderSidebar(null, [], { bulk_notifications: true })

    expect(screen.queryByRole('link', { name: /batch send/i })).not.toBeInTheDocument()
  })

  it('does not render admin link when user is not an admin', () => {
    renderSidebar()

    expect(screen.queryByRole('link', { name: /admin/i })).not.toBeInTheDocument()
  })

  it('renders admin link when user has the NOTIFY_ADMIN role', async () => {
    const user = userEvent.setup()
    const UserService = (await import('@/service/user-service')).default
    vi.mocked(UserService.hasRole).mockReturnValue(true)

    renderSidebar()

    // Admin is a toggle button to expand/collapse the submenu
    const adminButton = screen.getByRole('button', { name: /admin/i })
    expect(adminButton).toBeInTheDocument()

    // Click to expand the admin submenu
    await user.click(adminButton)

    // Now the current admin subitem links should be present
    expect(screen.getByRole('link', { name: /feature flags/i })).toBeInTheDocument()
  })

  it('shows the System link to NOTIFY_ADMIN users', async () => {
    const user = userEvent.setup()
    const UserService = (await import('@/service/user-service')).default
    vi.mocked(UserService.hasRole).mockReturnValue(true)

    renderSidebar()
    await user.click(screen.getByRole('button', { name: /admin/i }))

    expect(screen.getByRole('link', { name: 'System' })).toHaveAttribute(
      'href',
      '/admin/monitoring',
    )
  })

  it('does not show the System link without the NOTIFY_ADMIN role', async () => {
    const UserService = (await import('@/service/user-service')).default
    vi.mocked(UserService.hasRole).mockReturnValue(false)

    renderSidebar()

    expect(screen.queryByRole('link', { name: 'System' })).not.toBeInTheDocument()
  })

  describe('admin menu', () => {
    beforeEach(() => vi.mocked(UserService.hasRole).mockReturnValue(true))

    it('groups the admin pages under Monitor and Manage', async () => {
      const user = userEvent.setup()
      renderSidebar(mockUser, ['NOTIFY_VIEWER'])
      await user.click(screen.getByRole('button', { name: 'Admin' }))

      const linksIn = (group: string) =>
        within(screen.getByRole('list', { name: group }))
          .getAllByRole('link')
          .map((link) => [link.textContent, link.getAttribute('href')])

      expect(linksIn('Monitor')).toEqual([
        ['Overview', '/admin'],
        ['System', '/admin/monitoring'],
        ['Notifications', '/admin/notifications'],
        ['Tenant usage', '/admin/usage'],
      ])
      expect(linksIn('Manage')).toEqual([
        ['Tenants', '/admin/tenants'],
        ['Tenant Requests', '/admin/tenant-requests'],
        ['SMS Numbers', '/admin/sms-numbers'],
        ['Feature Flags', '/admin/feature-flags'],
        ['MCP Servers', '/admin/mcp-servers'],
      ])
      expect(screen.queryByRole('list', { name: 'Report' })).not.toBeInTheDocument()
    })

    it('hides MCP administration when the console is disabled', async () => {
      vi.mocked(useMcpConsoleAccess).mockReturnValue({ isResolved: true, canAccess: false })
      renderSidebar(mockUser, ['NOTIFY_VIEWER'])
      await userEvent.click(screen.getByRole('button', { name: 'Admin' }))
      expect(screen.queryByRole('link', { name: 'MCP Servers' })).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Feature Flags' })).toBeInTheDocument()
    })

    it('starts closed away from the admin pages, and reports its state', async () => {
      const user = userEvent.setup()
      renderSidebar()
      const toggle = screen.getByRole('button', { name: 'Admin' })

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('list', { name: 'Monitor' })).not.toBeInTheDocument()

      await user.click(toggle)

      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      const menuId = toggle.getAttribute('aria-controls')
      expect(menuId).toBeTruthy()
      expect(document.getElementById(menuId!)).toContainElement(
        screen.getByRole('link', { name: 'System' }),
      )
    })

    it.each(['/admin', '/admin/tenants', '/admin/usage'])('opens on its own on %s', (pathname) => {
      location.pathname = pathname
      renderSidebar()

      expect(screen.getByRole('button', { name: 'Admin' })).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('link', { name: 'Tenants' })).toBeInTheDocument()
    })

    it('stays closed on an admin page once the user closes it', async () => {
      const user = userEvent.setup()
      location.pathname = '/admin/tenants'
      renderSidebar()

      await user.click(screen.getByRole('button', { name: 'Admin' }))

      expect(screen.getByRole('button', { name: 'Admin' })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      expect(screen.queryByRole('link', { name: 'Tenants' })).not.toBeInTheDocument()
    })

    it('does not open for a page that only starts with the word admin', () => {
      location.pathname = '/administration'
      renderSidebar()

      expect(screen.getByRole('button', { name: 'Admin' })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    })
  })

  it('renders the logged-in user display name', () => {
    renderSidebar(mockUser)

    expect(screen.getByText('Test User')).toBeInTheDocument()
  })

  describe('roles', () => {
    it('shows a single role under a "Role" heading with the Notify label', () => {
      renderSidebar(mockUser, ['NOTIFY_VIEWER'])

      expect(screen.getByText('Role')).toBeInTheDocument()
      expect(screen.getByText('Notify Viewer')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'About the Notify Viewer role' })).toBeVisible()
    })

    it('shows every role on its own line, highest privilege first, under "Roles"', () => {
      renderSidebar(mockUser, [
        'NOTIFY_VIEWER',
        'NOTIFY_OPERATIONS_ADMIN',
        'NOTIFY_TEMPLATE_EDITOR',
      ])

      expect(screen.getByText('Roles')).toBeInTheDocument()
      expect(
        screen
          .getAllByRole('button', { name: /^About the .* role$/ })
          .map((b) => b.getAttribute('aria-label')),
      ).toEqual([
        'About the Notify Operations Admin role',
        'About the Notify Template Editor role',
        'About the Notify Viewer role',
      ])
    })

    it('ignores role names it does not recognise', () => {
      renderSidebar(mockUser, ['NOTIFY_VIEWER', 'SOMETHING_ELSE'])

      expect(screen.getByText('Role')).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /^About the .* role$/ })).toHaveLength(1)
    })

    it('shows no role section when the user has no roles', () => {
      renderSidebar(mockUser)

      expect(screen.queryByText('Role')).not.toBeInTheDocument()
      expect(screen.queryByText('Roles')).not.toBeInTheDocument()
    })

    it('hides the roles when the sidebar is collapsed', async () => {
      renderSidebar(mockUser, ['NOTIFY_VIEWER'])

      await userEvent.click(screen.getByRole('button', { name: /collapse sidebar/i }))

      expect(screen.queryByText('Notify Viewer')).not.toBeInTheDocument()
    })
  })

  it('does not render user section when no user is logged in', () => {
    renderSidebar(null)

    expect(screen.queryByText('Test User')).not.toBeInTheDocument()
  })

  it('renders collapse toggle button', () => {
    renderSidebar()

    expect(screen.getByRole('button', { name: /collapse sidebar/i })).toBeInTheDocument()
  })
})
