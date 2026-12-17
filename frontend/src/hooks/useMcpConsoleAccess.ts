import { useEffect, useState } from 'react'
import UserService from '@/service/user-service'
import { SsoRole } from '@/enum/sso-role.enum'
import { getMcpConsoleStatus } from '@/api/mcpConsole.api'

export function useMcpConsoleAccess() {
  const isAdmin = UserService.hasRole(SsoRole.NOTIFY_ADMIN)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => {
    if (!isAdmin) return
    let active = true
    getMcpConsoleStatus()
      .then(({ enabled }) => {
        if (active) setEnabled(enabled)
      })
      .catch(() => {
        if (active) setEnabled(false)
      })
    return () => {
      active = false
    }
  }, [isAdmin])
  return { isResolved: !isAdmin || enabled !== null, canAccess: isAdmin && enabled === true }
}
