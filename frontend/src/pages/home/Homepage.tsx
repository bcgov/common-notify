import type { FC } from 'react'
import { useAppSelector } from '@/redux/hooks'
import PageHeading from '@/components/PageHeading'
import { useFeatureFlag } from '@/config/featureFlags/useFeatureFlag'
import { SetupTutorialCard } from './sections/SetupTutorialCard'
import { NotificationTemplatesCard } from './sections/NotificationTemplatesCard'
import { NotificationEventsCard } from './sections/NotificationEventsCard'
import { NotificationStatusSection } from '../dashboard/sections/NotificationStatusSection'

const Homepage: FC = () => {
  const selectedTenant = useAppSelector((state) => state.tenant.selectedTenant)
  // Same flag that hides the Events nav item, so the card never links to a hidden page
  const eventsEnabled = useFeatureFlag('events', selectedTenant?.id)

  return (
    <div className="page">
      <PageHeading title={selectedTenant ? selectedTenant.name : 'Homepage'} />

      <SetupTutorialCard />

      <div className="content-card-grid">
        <NotificationTemplatesCard />
        {eventsEnabled && <NotificationEventsCard />}
      </div>

      <NotificationStatusSection />
    </div>
  )
}

export default Homepage
