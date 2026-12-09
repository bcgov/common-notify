import { useEffect, useState } from 'react'
import type { FC, ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Accordion,
  AccordionGroup,
  Button,
  InlineAlert,
  Separator,
} from '@bcgov/design-system-react-components'
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined'
import PageHeading from '@/components/PageHeading'
import PageSubHeading from '@/components/PageSubHeading'
import { useAppSelector } from '@/redux/hooks'
import { useCstarRoles } from '@/hooks/useCstarRoles'
import { completeTutorialSteps } from '@/api/tutorial.api'
import '@/scss/components/get-started.scss'

// Notify's technical documentation on the BC Gov developer portal
const TECH_DOCS_URL = 'https://developer.gov.bc.ca/docs/default/component/notify/README_REPO/'
// The Notify-howto channel in Microsoft Teams
const SUPPORT_CHANNEL_URL =
  'https://teams.microsoft.com/l/channel/19%3Ac04a6ff6332749559905a5e12e9d28f6%40thread.tacv2/Notify-howto?groupId=a80418da-c27b-406e-89ab-7695b61924d8&tenantId=6fdb5200-3d0d-4a8a-b036-d3685e359adc'

const TROUBLESHOOTING = [
  {
    id: 'cannot-edit-event',
    label: "I can't create or edit an event",
    body: (
      <p>
        Confirm that you have permission to manage notification events for the selected tenant. If
        the available actions are limited or disabled, contact your tenant administrator to request
        the appropriate role.
      </p>
    ),
  },
  {
    id: 'notification-failed',
    label: 'My notification failed',
    body: (
      <>
        <p>
          Open the notification in Notification Status and review the failure details. The error may
          identify an invalid recipient, missing template data, unavailable delivery channel, or
          configuration issue.
        </p>
        <p>Correct the problem before sending another test or triggering the event again.</p>
      </>
    ),
  },
  {
    id: 'preview-missing-info',
    label: 'My notification preview contains missing information',
    body: (
      <p>
        Confirm that the sample data uses the same variable names required by the template. Variable
        names must match exactly. Also check that the selected header, footer, and channel-specific
        content are complete.
      </p>
    ),
  },
]

const SUPPORT_DETAILS = [
  'The tenant name',
  'The event or template name',
  'The approximate time the problem occurred',
  'The notification status or error message',
  'The steps you completed before the problem occurred',
  'A screenshot, if available',
]

/** The design system lays panel content out in a row; this stacks it. */
const PanelBody: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="get-started__panel">{children}</div>
)

const GetStarted: FC = () => {
  const tenantId = useAppSelector((state) => state.tenant.selectedTenant?.id)
  const { canEdit } = useCstarRoles()
  const [showDocsAlert, setShowDocsAlert] = useState(true)

  // Visiting completes the Homepage checklist's "Review the Get Started page" step. Viewers are
  // not shown the checklist. A failure is ignored: the step can still be ticked by hand.
  useEffect(() => {
    if (!tenantId || !canEdit) return
    completeTutorialSteps({ getStartedVisited: true }).catch(() => {})
  }, [tenantId, canEdit])

  return (
    <div className="page get-started">
      <div className="get-started__intro">
        <PageHeading title="Get Started" />
        <p>Learn how to use Notify and choose the right way to send notifications.</p>
      </div>

      {showDocsAlert && (
        <InlineAlert
          variant="info"
          title="Need step-by-step instructions?"
          description="For detailed instructions, configuration steps, and technical reference material, review the Notify technical documentation."
          isCloseable
          onClose={() => setShowDocsAlert(false)}
          buttons={
            <Button
              variant="secondary"
              size="small"
              // A features string such as 'noopener' would open a popup window, not a tab
              onPress={() => {
                const tab = window.open(TECH_DOCS_URL, '_blank')
                if (tab) tab.opener = null
              }}
            >
              Open tech doc
            </Button>
          }
        />
      )}

      <Separator />

      <section className="page__section" aria-labelledby="get-started-send">
        <div className="get-started__section-intro">
          <PageSubHeading id="get-started-send" title="Choose how to send" />
          <p>Notify offers two ways to send notifications.</p>
        </div>

        <Accordion label="1. Send using the API" defaultExpanded>
          <PanelBody>
            <p>Automatically trigger notifications from your application using the Notify API.</p>
            <h3>Notification Events</h3>
            <p>
              Configure notification events, including channels, recipients, templates and other
              settings.
            </p>
          </PanelBody>
        </Accordion>

        <Accordion label="2. Send using the Notify interface" defaultExpanded>
          <PanelBody>
            <p>Send notifications directly through the Notify interface.</p>
            <h3>Send Test</h3>
            <p>
              Use &ldquo;Send Test&rdquo; to send a test notification to check your template content
              and delivery before sending it to your intended recipients. This feature can be found
              within <Link to="/events">Event Notification</Link>, after an event has been
              configured.
            </p>
            <h3>Send Batch Notification</h3>
            <p>
              Use &ldquo;Send Batch&rdquo; for a one-time notification that needs to be sent to a
              selected group of recipients.
            </p>
          </PanelBody>
        </Accordion>
      </section>

      <Separator />

      <section className="page__section" aria-labelledby="get-started-troubleshoot">
        <div className="get-started__section-intro">
          <PageSubHeading id="get-started-troubleshoot" title="Troubleshoot and Support" />
          <p>
            If something isn&rsquo;t working as expected, review the common issues below before
            contacting support.
          </p>
        </div>

        <AccordionGroup
          allowsMultipleExpanded
          defaultExpandedKeys={TROUBLESHOOTING.map((item) => item.id)}
        >
          {TROUBLESHOOTING.map((item) => (
            <Accordion key={item.id} id={item.id} label={item.label}>
              <PanelBody>{item.body}</PanelBody>
            </Accordion>
          ))}
        </AccordionGroup>
      </section>

      <section className="page__section" aria-labelledby="get-started-contact">
        <div className="get-started__section-intro">
          <PageSubHeading id="get-started-contact" title="Contact Support" />
          <p>If the issue continues, contact your Notify support team. Include:</p>
          <ul>
            {SUPPORT_DETAILS.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        </div>

        <div className="get-started__contact">
          <h3>Notify Team</h3>
          <a href={SUPPORT_CHANNEL_URL} target="_blank" rel="noopener noreferrer">
            <ForumOutlinedIcon aria-hidden="true" fontSize="small" />
            Notify Team&rsquo;s Channel Forum
          </a>
        </div>
      </section>
    </div>
  )
}

export default GetStarted
