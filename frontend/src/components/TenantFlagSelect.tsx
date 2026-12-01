import { useEffect, useState } from 'react'
import { Button } from '@bcgov/design-system-react-components'
import { ComboBox, Input, ListBox, ListBoxItem, Popover } from 'react-aria-components'
import adminApi from '@/api/admin.api'
import type { TenantReference } from '@/api/admin.api'
import '@/scss/components/typeahead-search-field.scss'

export interface TenantSelection {
  query: string
  tenant: TenantReference | null
}

export default function TenantFlagSelect({
  value,
  onChange,
}: Readonly<{ value: TenantSelection; onChange: (value: TenantSelection) => void }>) {
  const { query, tenant } = value
  const [result, setResult] = useState<{
    query: string
    items: TenantReference[]
    status: string
  } | null>(null)

  useEffect(() => {
    // Selecting a result fills the input without starting another search.
    if (tenant) return
    let active = true
    const timer = setTimeout(() => {
      adminApi.searchTenants(query.trim()).then(
        (items) => {
          if (active) setResult({ query, items, status: items.length ? '' : 'No tenants found.' })
        },
        () => {
          if (active) setResult({ query, items: [], status: 'Could not load tenants. Try again.' })
        },
      )
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query, tenant])

  const currentResult = result?.query === query ? result : null
  const items = tenant ? [tenant] : (currentResult?.items ?? [])
  const status = currentResult?.status ?? 'Loading tenants…'

  return (
    <>
      <ComboBox
        aria-label="Tenants (optional)"
        className="typeahead-search-field"
        items={items}
        inputValue={query}
        selectedKey={tenant?.id ?? null}
        onInputChange={(text) => {
          if (text !== query) onChange({ query: text, tenant: null })
        }}
        onSelectionChange={(key) => {
          const selected = items.find((item) => item.id === key)
          if (selected) onChange({ query: selected.name, tenant: selected })
        }}
        menuTrigger="focus"
        allowsCustomValue
        allowsEmptyCollection
      >
        <div className="typeahead-search-field__control">
          <Input
            id="tenantId"
            className="typeahead-search-field__input"
            placeholder="Search tenants by name…"
          />
        </div>
        <Popover className="typeahead-search-field__popover" placement="bottom start" offset={4}>
          <ListBox
            className="typeahead-search-field__list"
            renderEmptyState={() => <span role="status">{status}</span>}
          >
            {(item: TenantReference) => (
              <ListBoxItem
                id={item.id}
                textValue={item.name}
                className="typeahead-search-field__option"
              >
                {item.name}
              </ListBoxItem>
            )}
          </ListBox>
        </Popover>
      </ComboBox>
      <div>
        <Button
          type="button"
          variant="link"
          size="small"
          onPress={() => onChange({ query: '', tenant: null })}
        >
          Global (All Tenants)
        </Button>
      </div>
    </>
  )
}
