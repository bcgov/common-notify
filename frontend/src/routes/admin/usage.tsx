import { createFileRoute } from '@tanstack/react-router'
import MonitorTenantUsage from '@/pages/admin/MonitorTenantUsage'

export const Route = createFileRoute('/admin/usage')({
  component: MonitorTenantUsage,
})
