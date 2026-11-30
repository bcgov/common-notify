import { useEffect, useState } from 'react'
import { ComboBox, Input, ListBox, ListBoxItem, Popover } from 'react-aria-components'
import adminApi from '@/api/admin.api'
import type { TenantReference } from '@/api/admin.api'
import '@/scss/components/typeahead-search-field.scss'

export default function TenantFlagSelect({
  value,
  onChange,
  onValidityChange,
}: Readonly<{
  value: string
  onChange: (id: string) => void
  onValidityChange: (valid: boolean) => void
}>) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<TenantReference | null>(null)
  const [options, setOptions] = useState<TenantReference[]>([])
  const [status, setStatus] = useState('Loading tenants…')

  function changeQuery(text: string) {
    setQuery(text)
    setOptions([])
    setStatus('Loading tenants…')
  }

  useEffect(() => {
    onValidityChange(!query.trim() || !!value)
  }, [query, value, onValidityChange])

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      adminApi.searchTenants(query.trim()).then(
        (tenants) => {
          if (!active) return
          setOptions(tenants)
          setStatus(
            tenants.length ? 'Showing up to 20 tenants. Type to refine.' : 'No tenants found.',
          )
        },
        () => {
          if (active) setStatus('Could not load tenants. Try searching again.')
        },
      )
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query])

  const items =
    selected && !options.some((tenant) => tenant.id === selected.id)
      ? [selected, ...options]
      : options

  return (
    <>
      <ComboBox
        aria-label="Tenants (optional)"
        className="typeahead-search-field"
        items={items}
        inputValue={query}
        selectedKey={value || null}
        onInputChange={(text) => {
          changeQuery(text)
          if (selected && text !== selected.name) {
            setSelected(null)
            onChange('')
          }
        }}
        onSelectionChange={(key) => {
          if (key === null) {
            setSelected(null)
            onChange('')
            return
          }
          const tenant = items.find((item) => item.id === key)
          setSelected(tenant ?? null)
          onChange(tenant?.id ?? '')
          changeQuery(tenant?.name ?? '')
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
          <ListBox className="typeahead-search-field__list" renderEmptyState={() => status}>
            {(tenant: TenantReference) => (
              <ListBoxItem
                id={tenant.id}
                textValue={tenant.name}
                className="typeahead-search-field__option"
              >
                {tenant.name}
              </ListBoxItem>
            )}
          </ListBox>
        </Popover>
      </ComboBox>
      <small role="status" className="form-text text-muted">
        {status}
      </small>
      <div>
        <button
          type="button"
          className="btn btn-link p-0"
          onClick={() => {
            setSelected(null)
            changeQuery('')
            onChange('')
          }}
        >
          Global (All Tenants)
        </button>
      </div>
    </>
  )
}
