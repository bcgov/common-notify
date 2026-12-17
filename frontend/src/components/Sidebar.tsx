// Sidebar.tsx
import { useId, useState } from 'react'
import type { FC, ReactNode } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import '@/scss/components/sidebar.scss'
import { useAppSelector } from '@/redux/hooks'
import UserService from '@/service/user-service'
import { useCstarRoles, ROLE_PRIORITY } from '@/hooks/useCstarRoles'
import { useDashboardAccess } from '@/hooks/useDashboardAccess'
import { useMcpConsoleAccess } from '@/hooks/useMcpConsoleAccess'
import { useBulkNotificationsAccess } from '@/hooks/useBulkNotificationsAccess'
import { useFeatureFlag } from '@/config/featureFlags/useFeatureFlag'
import { SsoRole } from '@/enum/sso-role.enum'

// Icons
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined'
import WorkspacesOutlinedIcon from '@mui/icons-material/WorkspacesOutlined'
import SpaceDashboardOutlinedIcon from '@mui/icons-material/SpaceDashboardOutlined'
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import SendOutlinedIcon from '@mui/icons-material/SendOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined'
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined'
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined'
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined'
// import HelpOutlineOutlinedIcon from '@mui/icons-material/HelpOutlineOutlined'
import ExpandMoreOutlinedIcon from '@mui/icons-material/ExpandMoreOutlined'
import { CSTAR_ROLE_DISPLAY } from '@/enum/cstar-role.enum'
import type { CstarRole } from '@/enum/cstar-role.enum'
import { Button, Tooltip, SvgInfoIcon } from '@bcgov/design-system-react-components'
import TooltipTrigger from '@/components/TooltipTrigger'
import SidebarNavGroup from '@/components/SidebarNavGroup'
import type { SidebarNavGroupProps } from '@/components/SidebarNavGroup'

const navItems = [
  {
    label: 'Home',
    to: '/',
    icon: <HomeOutlinedIcon />,
  },
  {
    label: 'Get Started',
    to: '/get-started',
    icon: <WorkspacesOutlinedIcon />,
  },
  {
    label: 'Dashboard',
    to: '/dashboard',
    icon: <SpaceDashboardOutlinedIcon />,
  },
  {
    label: 'Notification Templates',
    to: '/templates',
    icon: <InsertDriveFileOutlinedIcon />,
  },
  {
    label: 'Notification Events',
    to: '/events',
    icon: <FolderOutlinedIcon />,
  },
  {
    label: 'Send Batch Notifications',
    to: '/bulk-notifications',
    icon: <SendOutlinedIcon />,
  },
  {
    label: 'Settings',
    to: '/settings',
    icon: <SettingsOutlinedIcon />,
  },
]

// Grouped by what an admin is there to do. These links need no role check of their own: the
// whole menu is NOTIFY_ADMIN only, and routes/admin/route.tsx guards every /admin/* path.
const adminItems = {
  label: 'Admin',
  icon: <AdminPanelSettingsOutlinedIcon />,
  groups: [
    {
      label: 'Monitor',
      links: [
        { label: 'Overview', to: '/admin', exact: true },
        { label: 'System', to: '/admin/monitoring' },
        { label: 'Notifications', to: '/admin/notifications' },
        { label: 'Tenant usage', to: '/admin/usage' },
      ],
    },
    {
      label: 'Manage',
      links: [
        { label: 'Tenants', to: '/admin/tenants' },
        { label: 'Tenant Requests', to: '/admin/tenant-requests' },
        { label: 'SMS Numbers', to: '/admin/sms-numbers' },
        { label: 'Feature Flags', to: '/admin/feature-flags' },
        { label: 'MCP Servers', to: '/admin/mcp-servers' },
      ],
    },
  ],
} as const satisfies {
  label: string
  icon: ReactNode
  groups: readonly SidebarNavGroupProps[]
}

/** Every Notify role the user holds, one per line, highest privilege first. */
const SidebarRoles: FC<{ roles: CstarRole[] }> = ({ roles }) => {
  const displayRoles = ROLE_PRIORITY.filter((role) => roles.includes(role))
  if (displayRoles.length === 0) {
    return null
  }

  const plural = displayRoles.length > 1
  const labels = displayRoles.map((role) => CSTAR_ROLE_DISPLAY[role].label).join(', ')

  return (
    <div className="sidebar__role" aria-label={`User ${plural ? 'roles' : 'role'} ${labels}`}>
      <span className="sidebar__role-heading">{plural ? 'Roles' : 'Role'}</span>
      {displayRoles.map((role) => (
        <span key={role} className="sidebar__role-value">
          <span className="sidebar__label">{CSTAR_ROLE_DISPLAY[role].label}</span>
          <TooltipTrigger>
            <Button
              aria-label={`About the ${CSTAR_ROLE_DISPLAY[role].label} role`}
              isIconButton
              size="xsmall"
              type="button"
              variant="tertiary"
            >
              <SvgInfoIcon />
            </Button>
            <Tooltip placement="right">{CSTAR_ROLE_DISPLAY[role].description}</Tooltip>
          </TooltipTrigger>
        </span>
      ))}
    </div>
  )
}

const Sidebar: FC = () => {
  const [collapsed, setCollapsed] = useState(false)
  const adminMenuId = useId()
  const { pathname } = useLocation()
  const onAdminPage = pathname === '/admin' || pathname.startsWith('/admin/')
  // Open on arrival at an admin page so the current page's link is visible, but leave it to
  // the user after that: closing it on an admin page keeps it closed until they leave and
  // come back. Adjusted during render rather than in an effect, so there is no closed flash.
  const [adminExpanded, setAdminExpanded] = useState(onAdminPage)
  const [wasOnAdminPage, setWasOnAdminPage] = useState(onAdminPage)
  if (onAdminPage !== wasOnAdminPage) {
    setWasOnAdminPage(onAdminPage)
    if (onAdminPage) setAdminExpanded(true)
  }
  // Get user from Redux store (populated from JWT token)
  const user = useAppSelector((state) => state.auth.user)
  const selectedTenant = useAppSelector((state) => state.tenant.selectedTenant)
  const { roles, hasTenantRole } = useCstarRoles()
  const isAdmin = UserService.hasRole(SsoRole.NOTIFY_ADMIN)
  // Same check the /bulk-notifications route makes, so a hidden link and a typed URL agree.
  const { canAccess: canBulkNotify } = useBulkNotificationsAccess()
  const { canAccess: canDashboard } = useDashboardAccess()
  // Events are behind a feature flag; hide the nav item until it is enabled for the tenant
  const eventsEnabled = useFeatureFlag('events', selectedTenant?.id)
  const { canAccess: mcpEnabled } = useMcpConsoleAccess()

  const handleLogout = () => {
    UserService.doLogout()
  }

  const handleLogin = () => {
    UserService.doLogin()
  }

  return (
    <aside
      className={`sidebar ${collapsed ? 'sidebar--collapsed' : ''}`}
      aria-label="Main navigation"
    >
      {/* Toggle */}
      <button
        className="sidebar__toggle"
        onClick={() => setCollapsed(!collapsed)}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        <svg
          className="sidebar__toggle-icon"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 9 17"
          fill="none"
          aria-hidden="true"
          style={{ transform: collapsed ? 'rotate(180deg)' : undefined }}
        >
          <path d="M7.38247 16.7L0.271976 9.18823C0.0776981 8.95227 -5.72673e-07 8.7163 -5.81268e-07 8.51966C-5.91583e-07 8.28369 0.0776981 8.04771 0.233126 7.85109L7.38247 0.300072C7.73216 -0.0932103 8.35384 -0.0932103 8.70354 0.260743C9.09209 0.614697 9.09209 1.24395 8.74239 1.5979L2.21473 8.51966L8.74239 15.4021C9.09209 15.756 9.09209 16.3853 8.70354 16.7392C8.35384 17.0932 7.73216 17.0932 7.38247 16.7Z" />
        </svg>
      </button>

      {/* Top nav */}
      <nav className="sidebar__nav" aria-label="Primary">
        {navItems.map((item) => {
          // Keyed on the route, not the label: a label is copy and gets reworded, and keying
          // visibility on it means a rename silently hides the link.
          const shouldShow =
            (item.to === '/' && hasTenantRole) ||
            (item.to === '/get-started' && hasTenantRole) ||
            (item.to === '/dashboard' && canDashboard) ||
            (item.to === '/events' && hasTenantRole && eventsEnabled) ||
            (item.to === '/templates' && hasTenantRole) ||
            (item.to === '/bulk-notifications' && canBulkNotify) ||
            (item.to === '/settings' && hasTenantRole)

          return shouldShow ? (
            <Link
              key={item.to}
              to={item.to}
              className="sidebar__item"
              activeProps={{ className: 'active' }}
              title={collapsed ? item.label : ''}
            >
              <span className="sidebar__icon" aria-hidden="true">
                {item.icon}
              </span>
              <span className="sidebar__label">{item.label}</span>
            </Link>
          ) : null
        })}
        {isAdmin && (
          <div className="sidebar__menu-group">
            {/* sidebar__item styles these rows end to end so a button matches the Links
                beside it. Passing className replaces the design system's own classes, so
                there is deliberately no variant here — it would have no effect. */}
            <Button
              className={`sidebar__item${onAdminPage ? ' active' : ''}`}
              aria-label={collapsed ? adminItems.label : undefined}
              aria-expanded={!collapsed && adminExpanded}
              aria-controls={adminExpanded && !collapsed ? adminMenuId : undefined}
              onPress={() => {
                if (collapsed) {
                  setCollapsed(false)
                  setAdminExpanded(true)
                } else {
                  setAdminExpanded(!adminExpanded)
                }
              }}
            >
              <span className="sidebar__icon" aria-hidden="true">
                {adminItems.icon}
              </span>
              <span className="sidebar__label">{adminItems.label}</span>
              {!collapsed && (
                <span
                  className={`sidebar__menu-arrow ${adminExpanded ? 'expanded' : ''}`}
                  aria-hidden="true"
                >
                  <ExpandMoreOutlinedIcon style={{ fontSize: 18 }} />
                </span>
              )}
            </Button>
            {adminExpanded && !collapsed && (
              <div id={adminMenuId} className="sidebar__submenu">
                {adminItems.groups.map((group) => (
                  <SidebarNavGroup
                    key={group.label}
                    label={group.label}
                    links={group.links.filter(
                      (link) => link.to !== '/admin/mcp-servers' || mcpEnabled,
                    )}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Footer */}
      <div className="sidebar__footer">
        {/* Help */}
        {/* TODO add a link to Help page when it is created */}
        {/*
          <Button className="sidebar__item">
            <span className="sidebar__icon" aria-hidden="true">
              <HelpOutlineOutlinedIcon />
            </span>
            <span className="sidebar__label">Help</span>
          </Button>
        */}

        {/* Bottom section */}
        <div className="sidebar__bottom">
          {/* User */}
          {user && (
            <>
              <div
                className="sidebar__item sidebar__user"
                title={collapsed ? user.displayName : ''}
                aria-label={`Signed in as ${user.displayName}`}
              >
                <span className="sidebar__icon" aria-hidden="true">
                  <PersonOutlinedIcon />
                </span>
                <span className="sidebar__label">{user.displayName}</span>
              </div>
              {!collapsed && <SidebarRoles roles={roles} />}
            </>
          )}

          {/* Logout / Login */}
          {user ? (
            <Button
              className="sidebar__item"
              onPress={handleLogout}
              aria-label={collapsed ? 'Logout' : undefined}
            >
              <span className="sidebar__icon" aria-hidden="true">
                <LogoutOutlinedIcon />
              </span>
              <span className="sidebar__label">Logout</span>
            </Button>
          ) : (
            <Button className="sidebar__item" onPress={handleLogin}>
              <span className="sidebar__icon" aria-hidden="true">
                <LoginOutlinedIcon />
              </span>
              <span className="sidebar__label">Login</span>
            </Button>
          )}
        </div>
      </div>
    </aside>
  )
}

export default Sidebar
