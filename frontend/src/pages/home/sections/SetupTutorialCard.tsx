import { useEffect, useState } from 'react'
import type { FC } from 'react'
import { Link } from '@tanstack/react-router'
import type { LinkProps } from '@tanstack/react-router'
import { Button, Checkbox } from '@bcgov/design-system-react-components'
import { useAppSelector } from '@/redux/hooks'
import { useCstarRoles } from '@/hooks/useCstarRoles'
import { CstarRole } from '@/enum/cstar-role.enum'
import { useFeatureFlag } from '@/config/featureFlags/useFeatureFlag'
import { completeTutorialSteps, getTutorial } from '@/api/tutorial.api'
import type { TenantTutorial, TutorialFlag } from '@/api/tutorial.api'
import { showErrorToast } from '@/redux/utils/toastUtils'
import '@/scss/components/tutorial-card.scss'

interface TutorialStep {
  flag: Exclude<TutorialFlag, 'dismissed'>
  title: string
  description: string
  linkLabel: string
  to: LinkProps['to']
  /** Roles shown the step: those that can act on it. The backend enforces the same split. */
  roles: CstarRole[]
}

const EDITOR_ROLES = [CstarRole.NOTIFY_TEMPLATE_EDITOR, CstarRole.NOTIFY_OPERATIONS_ADMIN]

const STEPS: TutorialStep[] = [
  {
    flag: 'getStartedVisited',
    title: 'Review the Get Started page',
    description: 'Learn how Notify works and what you need before sending notifications.',
    linkLabel: 'Go to Get Started page',
    to: '/get-started',
    roles: [
      CstarRole.NOTIFY_VIEWER,
      CstarRole.NOTIFY_TEMPLATE_EDITOR,
      CstarRole.NOTIFY_OPERATIONS_ADMIN,
    ],
  },
  {
    flag: 'tenantSettingsVisited',
    title: 'Set up your tenant',
    description:
      'Complete your tenant settings configurations, such as default reply-to email addresses, default email logo, etc.',
    linkLabel: 'Go to Settings page',
    to: '/settings',
    roles: [CstarRole.NOTIFY_OPERATIONS_ADMIN],
  },
  {
    flag: 'templateCreated',
    title: 'Create a template',
    description: 'Create the template that will be used for your notifications.',
    linkLabel: 'Create notification template',
    to: '/template-create',
    roles: EDITOR_ROLES,
  },
  {
    flag: 'eventCreated',
    title: 'Create an event',
    description:
      'Create a notification event and configure your channels, recipients details and other settings to begin sending your notifications.',
    linkLabel: 'Create notification event',
    to: '/events/create',
    roles: EDITOR_ROLES,
  },
]

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Failed to update the setup checklist'

/**
 * The tenant's "Set up your notifications" checklist, on the Homepage. Progress is shared by
 * everyone in the tenant. Each user is shown only the steps their role can act on.
 */
export const SetupTutorialCard: FC = () => {
  // null until the first fetch settles, so a dismissed checklist never flashes up
  const [tutorial, setTutorial] = useState<TenantTutorial | null>(null)
  const selectedTenant = useAppSelector((state) => state.tenant.selectedTenant)
  const { roles, hasTenantRole } = useCstarRoles()
  const eventsEnabled = useFeatureFlag('events', selectedTenant?.id)

  // Local state needs no reset on a tenant switch: Layout swaps the page for a spinner while
  // the new tenant's roles load, which unmounts this.
  useEffect(() => {
    if (!selectedTenant || !hasTenantRole) return

    let active = true
    getTutorial()
      .then((response) => {
        if (active) setTutorial(response)
      })
      .catch((error) => {
        if (active) showErrorToast(errorMessage(error))
      })

    return () => {
      active = false
    }
  }, [selectedTenant, hasTenantRole])

  if (!hasTenantRole || !tutorial || tutorial.dismissed) return null

  // Only the user's steps still to do are listed; with none left there is nothing to show.
  const steps = STEPS.filter(
    (step) =>
      !tutorial[step.flag] &&
      step.roles.some((role) => roles.includes(role)) &&
      (step.flag !== 'eventCreated' || eventsEnabled),
  )
  if (steps.length === 0) return null

  // Removed straight away; put back if the save fails.
  const complete = (flag: TutorialStep['flag']) => {
    setTutorial((current) => current && { ...current, [flag]: true })
    completeTutorialSteps({ [flag]: true }).catch((error) => {
      setTutorial((current) => current && { ...current, [flag]: false })
      showErrorToast(errorMessage(error))
    })
  }

  const dismiss = () => {
    completeTutorialSteps({ dismissed: true })
      .then(() => setTutorial((current) => current && { ...current, dismissed: true }))
      .catch((error) => showErrorToast(errorMessage(error)))
  }

  return (
    <section className="tutorial-card" aria-labelledby="tutorial-card-title">
      <div className="tutorial-card__header">
        <div>
          <h2 className="tutorial-card__title" id="tutorial-card-title">
            Set up your notifications
          </h2>
          <p className="tutorial-card__intro">
            Follow these recommended steps to configure your notifications.
          </p>
        </div>
        <Button variant="link" size="small" onPress={dismiss}>
          Dismiss
        </Button>
      </div>
      <ul className="tutorial-card__steps">
        {steps.map((step) => (
          <li key={step.flag} className="tutorial-card__step">
            <Checkbox isSelected={false} onChange={() => complete(step.flag)}>
              <span className="tutorial-card__step-title">{step.title}</span>
            </Checkbox>
            <div className="tutorial-card__step-body">
              <p>{step.description}</p>
              <Link to={step.to}>{step.linkLabel}</Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
