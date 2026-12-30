import type { FC } from 'react'
import {
  Button,
  SvgInfoIcon,
  TextField,
  Tooltip,
  TooltipTrigger,
} from '@bcgov/design-system-react-components'

const SENDER_EMAIL_TOOLTIP =
  'Every notification is sent from this address, which is not monitored. Replies go to the reply-to address set on the Email tab of your tenant settings.'

type EventsEmailSenderFieldProps = {
  /** The service-wide sender; empty while settings load. */
  value: string
}

/** The address the event's email is sent from: shown, never edited, since it is the same for all. */
const EventsEmailSenderField: FC<EventsEmailSenderFieldProps> = ({ value }) => (
  <TextField
    label={
      (
        <>
          Sender email address{' '}
          <TooltipTrigger>
            <Button
              aria-label="About the sender email address"
              className="events__tooltip-trigger"
              isIconButton
              size="xsmall"
              type="button"
              variant="tertiary"
            >
              <SvgInfoIcon />
            </Button>

            <Tooltip placement="right">{SENDER_EMAIL_TOOLTIP}</Tooltip>
          </TooltipTrigger>
        </>
      ) as unknown as string
    }
    value={value}
    description="Set by BC Notify for all tenants. It cannot be changed."
    size="small"
    isReadOnly
  />
)

export default EventsEmailSenderField
