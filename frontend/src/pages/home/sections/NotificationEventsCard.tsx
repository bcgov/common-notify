import { useEffect, useState } from 'react'
import type { FC } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@bcgov/design-system-react-components'
import WorkspacesOutlined from '@mui/icons-material/WorkspacesOutlined'
import { useAppSelector } from '@/redux/hooks'
import { getEvents } from '@/api/events.api'
import type { EventResponse } from '@/api/events.api'
import { useCstarRoles } from '@/hooks/useCstarRoles'
import { showErrorToast } from '@/redux/utils/toastUtils'
import ContentCard from '@/components/ContentCard'
import NoDataCard from '@/components/NoDataCard'
import { RECENT_LIMIT } from './NotificationTemplatesCard'

/** The tenant's most recently updated notification events, on the Homepage. */
export const NotificationEventsCard: FC = () => {
  const navigate = useNavigate()
  const { canEdit } = useCstarRoles()
  // null until the first fetch settles, so the empty state does not flash while loading
  const [events, setEvents] = useState<EventResponse[] | null>(null)
  const selectedTenant = useAppSelector((state) => state.tenant.selectedTenant)

  // Local state needs no reset on a tenant switch: Layout swaps the page for a spinner while
  // the new tenant's roles load, which unmounts this.
  useEffect(() => {
    if (!selectedTenant) return

    let active = true
    getEvents(1, RECENT_LIMIT, undefined, '-updatedAt')
      .then((response) => {
        if (active) setEvents(response.data)
      })
      .catch((error) => {
        if (active) {
          showErrorToast(error instanceof Error ? error.message : 'Failed to load events')
        }
      })

    return () => {
      active = false
    }
  }, [selectedTenant])

  return (
    <ContentCard
      title="Notification Events"
      description="Events group your notifications by channel and help you manage recipients, templates, and notification settings."
      action={
        canEdit && (
          <Button variant="primary" onPress={() => navigate({ to: '/events/create' })}>
            Create New Event
          </Button>
        )
      }
    >
      {events?.length === 0 && (
        <NoDataCard
          icon={<WorkspacesOutlined />}
          title="No events available."
          message="Available notification events will appear here."
        />
      )}
      {events && events.length > 0 && (
        <ul className="content-card__links">
          {events.map((event) => (
            <li key={event.id}>
              <Link to="/events/$eventId" params={{ eventId: event.id }}>
                {event.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </ContentCard>
  )
}
