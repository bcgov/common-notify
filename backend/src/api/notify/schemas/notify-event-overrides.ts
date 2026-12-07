import type { NotifyContent } from './notify-content'

/** Recipient lists a caller can replace or add to on an event send. */
export interface EventRecipientLists {
  to?: string[]
  cc?: string[]
  bcc?: string[]
}

/**
 * What an API caller changes about an event's email for one send. Each field supplied replaces
 * the event's own value; anything omitted comes from the event.
 */
export interface EventEmailOverride {
  /** Each list supplied replaces that list only; [] empties it. */
  recipients?: EventRecipientLists
  /** Replaces the event's template as a whole: a templateId, or inline content. */
  content?: NotifyContent
  delayedSend?: string
  /** Merged over the send's top-level params. */
  params?: Record<string, unknown>
}

/**
 * Per-send changes to an event's settings. Overrides replace, augments add. Email only: events
 * do not send on any other channel yet.
 */
export interface EventSendAdjustments {
  overrides?: { email?: EventEmailOverride }
  augments?: { email?: { recipients?: EventRecipientLists } }
}
