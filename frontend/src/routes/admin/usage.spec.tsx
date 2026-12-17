import { describe, it, expect } from 'vitest'
import MonitorTenantUsage from '@/pages/admin/MonitorTenantUsage'
import { Route } from './usage'

describe('/admin/usage', () => {
  it('renders monitoring rather than redirecting to Manage tenants', () => {
    expect(Route.options.component).toBe(MonitorTenantUsage)
    expect(Route.options.beforeLoad).toBeUndefined()
  })
})
