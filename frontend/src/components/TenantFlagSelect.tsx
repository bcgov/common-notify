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
  const [tenants, setTenants] = useState<TenantReference[]>([])
  const [status, setStatus] = useState('Loading tenants...')

  useEffect(() => {
    let active = true
    adminApi.getTenantOptions().then(
      (items) => {
        if (!active) return
        setTenants(
          [...items].sort(
            (a, b) =>
              a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
              a.id.localeCompare(b.id),
          ),
        )
        setStatus('')
      },
      () => {
        if (active) setStatus('Could not load tenants. Close and reopen the form to try again.')
      },
    )
    return () => {
      active = false
    }
  }, [])

  const term = query.trim().toLocaleLowerCase()
  const items = tenants.filter((item) => item.name.toLocaleLowerCase().includes(term))
  const emptyMessage = status || 'No tenants found.'

  return (
    <>
      <ComboBox
        aria-label="Tenants (optional)"
        className="typeahead-search-field"
        items={items}
        inputValue={query}
        selectedKey={tenant?.id ?? null}
        onInputChange={(text) => {
          if (text !== query) {
            onChange({ query: text, tenant: null })
          }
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
            maxLength={200}
          />
        </div>
        <Popover className="typeahead-search-field__popover" placement="bottom start" offset={4}>
          <ListBox
            className="typeahead-search-field__list"
            renderEmptyState={() => <span role="status">{emptyMessage}</span>}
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
