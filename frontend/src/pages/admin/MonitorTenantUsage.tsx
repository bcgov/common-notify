import { useEffect, useState } from 'react'
import { Button, NumberField } from '@bcgov/design-system-react-components'
import { getAllTenantsUsage, updateTenantLimits } from '@/api/usage.api'
import type { AdminTenantUsageRow } from '@/api/usage.api'
import DataTable from '@/components/DataTable/DataTable'
import type { TableColumn } from '@/components/DataTable/DataTable'
import { ChannelBadge } from '@/components/ChannelBadge'
import EditModal from '@/components/EditModal'
import NotAuthorized from '@/components/NotAuthorized'
import PageHeading from '@/components/PageHeading'
import TypeaheadSearchField from '@/components/TypeaheadSearchField'
import UsageCell from '@/components/UsageCell'
import { useNotifyTenantNames } from '@/hooks/useNotifyTenantNames'
import { toFilterParams, toSortParam } from '@/redux/utils/listFilters'
import { showErrorToast, showSuccessToast } from '@/redux/utils/toastUtils'
import UserService from '@/service/user-service'
import { channelFilterOptions, formatChannel } from '@/utils/channels'
import { formatFailures, formatLastSent } from '@/utils/usage'
import '@/scss/components/monitor-tenant-usage.scss'

interface UsageQuery {
  page: number
  limit: number
  search: string
  filters: Record<string, string[]>
  sortBy: string | null
  sortOrder: 'asc' | 'desc' | null
}

/** Usage is one row per tenant/channel; its query is independent of Manage tenants. */
export default function MonitorTenantUsage() {
  const isAdmin = UserService.hasRole('NOTIFY_ADMIN')
  const tenantNames = useNotifyTenantNames(isAdmin)
  const [query, setQuery] = useState<UsageQuery>({
    page: 1,
    limit: 15,
    search: '',
    filters: {},
    sortBy: null,
    sortOrder: null,
  })
  const [searchInput, setSearchInput] = useState('')
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{
    query: UsageQuery
    revision: number
    rows: AdminTenantUsageRow[]
    count: number
    error: string | null
  } | null>(null)
  const loading = result?.query !== query || result?.revision !== revision
  const rows = loading ? [] : (result?.rows ?? [])
  const count = result?.count ?? 0
  const error = loading ? null : result?.error
  const [editingRow, setEditingRow] = useState<AdminTenantUsageRow | null>(null)
  const [dailyLimit, setDailyLimit] = useState(0)
  const [annualLimit, setAnnualLimit] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isAdmin) return
    let current = true
    getAllTenantsUsage(
      query.page,
      query.limit,
      query.search || undefined,
      toFilterParams(query.filters),
      toSortParam(query.sortBy, query.sortOrder),
    )
      .then((result) => {
        if (!current) return
        setResult({ query, revision, rows: result.data, count: result.count, error: null })
      })
      .catch((reason: unknown) => {
        if (current)
          setResult({
            query,
            revision,
            rows: [],
            count: 0,
            error: reason instanceof Error ? reason.message : 'Failed to load tenant usage',
          })
      })
    return () => {
      current = false
    }
  }, [isAdmin, query, revision])

  function search(term: string) {
    setQuery((previous) => ({ ...previous, page: 1, search: term.trim() }))
  }

  function openEdit(row: AdminTenantUsageRow) {
    setEditingRow(row)
    setDailyLimit(row.dailyLimit ?? 0)
    setAnnualLimit(row.annualLimit ?? 0)
  }

  async function saveLimits() {
    if (!editingRow || saving) return
    if (
      !Number.isInteger(dailyLimit) ||
      dailyLimit < 1 ||
      !Number.isInteger(annualLimit) ||
      annualLimit < 1
    ) {
      showErrorToast('Daily and annual limits must be whole numbers of at least 1')
      return
    }
    setSaving(true)
    try {
      await updateTenantLimits({
        tenantId: editingRow.tenantId,
        channel: editingRow.channel,
        dailyLimit,
        annualLimit,
      })
      showSuccessToast(
        `${formatChannel(editingRow.channel)} limits updated for ${editingRow.tenantName}`,
      )
      setEditingRow(null)
      setRevision((previous) => previous + 1)
    } catch (reason) {
      showErrorToast(reason instanceof Error ? reason.message : 'Failed to update limits')
    } finally {
      setSaving(false)
    }
  }

  const columns: TableColumn<AdminTenantUsageRow>[] = [
    {
      key: 'tenantName',
      label: 'Tenant',
      sortable: true,
      sortType: 'text',
      render: (_, row) => (
        <strong className="monitor-tenant-usage__tenant" title={row.tenantName}>
          {row.tenantName}
        </strong>
      ),
    },
    {
      key: 'ministryName',
      label: 'Ministry',
      sortable: true,
      sortType: 'text',
      render: (_, row) => (
        <span className="monitor-tenant-usage__clamp" title={row.ministryName?.trim() || undefined}>
          {row.ministryName?.trim() || '—'}
        </span>
      ),
    },
    {
      key: 'description',
      label: 'Tenant description',
      sortable: true,
      sortType: 'text',
      render: (_, row) => (
        <span className="monitor-tenant-usage__clamp" title={row.description?.trim() || undefined}>
          {row.description?.trim() || '—'}
        </span>
      ),
    },
    {
      key: 'channel',
      label: 'Channel',
      filterOptions: channelFilterOptions(['EMAIL', 'SMS']),
      render: (_, row) => <ChannelBadge channels={[row.channel]} />,
    },
    {
      key: 'lastSentAt',
      label: 'Last sent date',
      render: (_, row) =>
        row.lastSentAt === null ? (
          <span className="text-muted">Never</span>
        ) : (
          <time
            className="monitor-tenant-usage__tenant"
            dateTime={row.lastSentAt}
            title={new Date(row.lastSentAt).toLocaleString()}
          >
            {formatLastSent(row.lastSentAt, Date.now())}
          </time>
        ),
    },
    {
      key: 'averageMonthlySends',
      label: 'Monthly avg.',
      render: (_, row) =>
        row.averageMonthlySends === null ? (
          <span title="No full month of sending yet">—</span>
        ) : (
          row.averageMonthlySends.toLocaleString()
        ),
    },
    {
      key: 'failedLast30Days',
      label: 'Failed',
      sortable: true,
      sortType: 'numeric',
      render: (_, row) => (
        <span
          className={row.failedLast30Days > 0 ? 'text-danger fw-semibold' : undefined}
          title="Failed recipients in the last 30 days"
        >
          {formatFailures(row.failedLast30Days, row.recipientsLast30Days)}
        </span>
      ),
    },
    {
      key: 'usedToday',
      label: 'Daily usage',
      sortable: true,
      sortType: 'numeric',
      render: (_, row) => (
        <UsageCell
          used={row.usedToday}
          limit={row.dailyLimit}
          thresholdPercent={row.warnThresholdPercent}
        />
      ),
    },
    {
      key: 'usedThisYear',
      label: 'Annual usage (fiscal year)',
      sortable: true,
      sortType: 'numeric',
      render: (_, row) => (
        <UsageCell
          used={row.usedThisYear}
          limit={row.annualLimit}
          thresholdPercent={row.warnThresholdPercent}
        />
      ),
    },
    {
      key: 'tenantId',
      label: 'Action',
      className: 'monitor-tenant-usage__actions',
      render: (_, row) =>
        row.dailyLimit === null || row.annualLimit === null ? (
          <span className="text-muted">Not set</span>
        ) : (
          <Button
            variant="link"
            size="small"
            aria-label={`Edit ${formatChannel(row.channel)} limits for ${row.tenantName}`}
            onPress={() => openEdit(row)}
          >
            Edit limits
          </Button>
        ),
    },
  ]

  if (!isAdmin) return <NotAuthorized />

  return (
    <div className="page monitor-tenant-usage">
      <PageHeading
        title="Monitor tenant usage"
        breadcrumbs={[
          { label: 'Admin', to: '/admin' },
          { label: 'Monitor' },
          { label: 'Monitor tenant usage' },
        ]}
      />
      {error && <div role="alert">{error}</div>}
      <div className="page__toolbar">
        <TypeaheadSearchField
          value={searchInput}
          onChange={setSearchInput}
          onSearch={search}
          suggestions={tenantNames}
          placeholder="Search tenants..."
          ariaLabel="Search tenants"
        />
      </div>
      <DataTable
        columns={columns}
        data={rows}
        keyExtractor={(row) => `${row.tenantId}-${row.channel}`}
        multiline
        isLoading={loading}
        emptyMessage="No tenants found."
        search={query.search}
        onClearSearch={() => {
          setSearchInput('')
          search('')
        }}
        activeFilters={query.filters}
        onFilter={(field, values) =>
          setQuery((previous) => {
            const filters = { ...previous.filters }
            if (values.length) filters[field] = values
            else delete filters[field]
            return { ...previous, page: 1, filters }
          })
        }
        sortBy={query.sortBy ?? undefined}
        sortOrder={query.sortOrder}
        onSort={(sortBy, sortOrder) =>
          setQuery((previous) => ({
            ...previous,
            page: 1,
            sortBy: sortOrder ? sortBy : null,
            sortOrder,
          }))
        }
        currentPage={query.page}
        pageSize={query.limit}
        totalCount={count}
        onPageChange={(page) => setQuery((previous) => ({ ...previous, page }))}
        onPageSizeChange={(limit) => setQuery((previous) => ({ ...previous, page: 1, limit }))}
        pageSizeOptions={[15, 30]}
        label="Tenant usage"
      />
      {editingRow && (
        <EditModal
          isOpen={editingRow !== null}
          title={editingRow ? `Edit ${formatChannel(editingRow.channel)} Limits` : ''}
          isSaving={saving}
          onClose={() => {
            if (!saving) setEditingRow(null)
          }}
          onSave={saveLimits}
        >
          <p>{editingRow?.tenantName}</p>
          <div className="monitor-tenant-usage__limits">
            <NumberField
              size="medium"
              label="Daily maximum"
              value={dailyLimit}
              minValue={1}
              isDisabled={saving}
              onChange={setDailyLimit}
            />
            <NumberField
              size="medium"
              label="Annual maximum"
              value={annualLimit}
              minValue={1}
              isDisabled={saving}
              onChange={setAnnualLimit}
            />
          </div>
        </EditModal>
      )}
    </div>
  )
}
