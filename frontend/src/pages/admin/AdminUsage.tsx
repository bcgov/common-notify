import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FC } from 'react'
import { getAdminUsageSummary } from '@/api/usage.api'
import { useNotifyTenantNames } from '@/hooks/useNotifyTenantNames'
import type { AdminUsageSummary } from '@/api/usage.api'
import { useAppSelector, useAppDispatch } from '@/redux/hooks'
import { fetchAllTenantsUsage } from '@/redux/thunks/usage.thunks'
import {
  setAdminPage,
  setAdminLimit,
  setAdminSearch,
  setAdminFilter,
  setAdminSort,
} from '@/redux/slices/usage.slice'
import UserService from '@/service/user-service'
import PageHeading from '@/components/PageHeading'
import { channelFilterOptions } from '@/utils/channels'
import TypeaheadSearchField from '@/components/TypeaheadSearchField'
import { ChannelBadge } from '@/components/ChannelBadge'
import RowActionsMenu from '@/components/RowActionsMenu'
import DataTable from '@/components/DataTable/DataTable'
import type { TableColumn } from '@/components/DataTable/DataTable'
import NotAuthorized from '@/components/NotAuthorized'
import { showErrorToast } from '@/redux/utils/toastUtils'
import TenantSendingCell from './TenantSendingCell'
import TenantSendingDialog from './TenantSendingDialog'
import { adoptionSummaryText, groupUsageByTenant } from '@/utils/usage'
import type { AdminTenantUsage } from '@/utils/usage'

const SENDING_ACTION = 'sending'

/** Manage tenants controls sending; limit editing lives on Monitor tenant usage. */
function tenantActionGroups(tenant: AdminTenantUsage) {
  return [
    {
      id: SENDING_ACTION,
      actions: [
        {
          id: SENDING_ACTION,
          label: tenant.sendingEnabled ? 'Disable sending' : 'Enable sending',
        },
      ],
    },
  ]
}

const AdminUsage: FC = () => {
  const dispatch = useAppDispatch()
  const {
    adminRows,
    adminLoading,
    adminPage,
    adminLimit,
    adminCount,
    adminSearch,
    adminFilters,
    adminSortBy,
    adminSortOrder,
    adminError,
  } = useAppSelector((state) => state.usage)
  const isAdmin = UserService.hasRole('NOTIFY_ADMIN')
  const [searchInput, setSearchInput] = useState(adminSearch)
  const [summary, setSummary] = useState<AdminUsageSummary | null>(null)
  const [sendingTarget, setSendingTarget] = useState<AdminTenantUsage | null>(null)

  // Totals across every tenant, so they don't change with the table's search or filters: fetched
  // on arrival and after a change that moves them. Only this screen reads them, so no slice.
  const loadSummary = useCallback(() => {
    getAdminUsageSummary()
      .then(setSummary)
      .catch((error: Error) => showErrorToast(error.message))
  }, [])

  useEffect(() => {
    if (isAdmin) loadSummary()
  }, [isAdmin, loadSummary])

  const tenantNames = useNotifyTenantNames(isAdmin)

  // The API returns a row per tenant and channel; the table shows a row per tenant.
  const tenants = useMemo(() => groupUsageByTenant(adminRows), [adminRows])

  // Server-side: refetch whenever the page, page size, committed search or filters change.
  useEffect(() => {
    if (isAdmin) {
      dispatch(fetchAllTenantsUsage())
    }
  }, [
    isAdmin,
    adminPage,
    adminLimit,
    adminSearch,
    adminFilters,
    adminSortBy,
    adminSortOrder,
    dispatch,
  ])

  if (!isAdmin) {
    return <NotAuthorized />
  }

  function handleLimitChange(newLimit: number) {
    dispatch(setAdminLimit(newLimit))
  }

  function handleSearch(term: string) {
    dispatch(setAdminSearch(term.trim()))
  }

  function clearSearch() {
    setSearchInput('')
    dispatch(setAdminSearch(''))
  }

  function handleFilter(key: string, values: string[]) {
    dispatch(setAdminFilter({ field: key, values }))
  }

  function handleTenantAction(tenant: AdminTenantUsage, actionId: string) {
    if (actionId === SENDING_ACTION) setSendingTarget(tenant)
  }

  const columns: TableColumn<AdminTenantUsage>[] = [
    {
      key: 'tenantName',
      label: 'Tenant',
      sortable: true,
      sortType: 'text',
      render: (_, tenant) => <span className="fw-semibold">{tenant.tenantName}</span>,
    },
    {
      key: 'ministryName',
      label: 'Ministry',
      sortable: true,
      sortType: 'text',
      width: '18.5%',
      render: (_, tenant) => (
        <span
          title={tenant.ministryName?.trim() || undefined}
          style={{
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 2,
            overflow: 'hidden',
            overflowWrap: 'anywhere',
          }}
        >
          {tenant.ministryName?.trim() || '—'}
        </span>
      ),
    },
    {
      key: 'description',
      label: 'Tenant description',
      sortable: true,
      sortType: 'text',
      width: '31.2%',
      render: (_, tenant) => (
        <span
          title={tenant.description?.trim() || undefined}
          style={{
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 2,
            overflow: 'hidden',
            overflowWrap: 'anywhere',
          }}
        >
          {tenant.description?.trim() || '—'}
        </span>
      ),
    },
    {
      key: 'sendingEnabled',
      label: 'Tenant status',
      filterKey: 'status',
      filterOptions: [
        { label: 'Enabled', value: 'active' },
        { label: 'Disabled', value: 'disabled' },
      ],
      render: (_, tenant) => <TenantSendingCell {...tenant} />,
    },
    {
      key: 'channels',
      label: 'Channel',
      filterKey: 'channel',
      filterOptions: channelFilterOptions(['EMAIL', 'SMS']),
      render: (_, tenant) => <ChannelBadge channels={tenant.channels.map((row) => row.channel)} />,
    },
    {
      key: 'tenantId',
      label: 'Action',
      render: (_, tenant) => (
        <RowActionsMenu
          label={`Actions for ${tenant.tenantName}`}
          groups={tenantActionGroups(tenant)}
          onAction={(actionId) => handleTenantAction(tenant, actionId)}
        />
      ),
    },
  ]

  return (
    <div className="page">
      <PageHeading
        title="Manage Tenants"
        meta={summary ? adoptionSummaryText(summary) : undefined}
      />
      {adminError && <div role="alert">{adminError}</div>}

      <div className="page__toolbar">
        <TypeaheadSearchField
          value={searchInput}
          onChange={setSearchInput}
          onSearch={handleSearch}
          suggestions={tenantNames}
          placeholder="Search tenants..."
          ariaLabel="Search tenants"
        />
      </div>

      <DataTable
        columns={columns}
        data={tenants}
        keyExtractor={(tenant) => tenant.tenantId}
        multiline
        isLoading={adminLoading}
        emptyMessage="No tenants found."
        search={adminSearch}
        onClearSearch={clearSearch}
        activeFilters={adminFilters}
        sortBy={adminSortBy ?? undefined}
        sortOrder={adminSortOrder}
        onSort={(sortBy, sortOrder) =>
          dispatch(setAdminSort({ sortBy: sortOrder ? sortBy : null, sortOrder }))
        }
        onFilter={handleFilter}
        currentPage={adminPage}
        pageSize={adminLimit}
        totalCount={adminCount}
        onPageChange={(nextPage) => dispatch(setAdminPage(nextPage))}
        onPageSizeChange={handleLimitChange}
        pageSizeOptions={[15, 30]}
        label="Tenants"
      />

      {sendingTarget && (
        <TenantSendingDialog
          key={sendingTarget.tenantId}
          tenant={sendingTarget}
          onClose={() => setSendingTarget(null)}
          onChanged={() => {
            dispatch(fetchAllTenantsUsage())
            loadSummary()
          }}
        />
      )}
    </div>
  )
}

export default AdminUsage
