import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FC } from 'react'
import { Button, InlineAlert } from '@bcgov/design-system-react-components'
import EmailBodyFrame from '@/components/EmailBodyFrame'
import EmailHeader from '@/components/EmailHeader'
import NotificationPreviewModal from '@/components/NotificationPreviewModal'
import { previewTemplate } from '@/api/templates.api'
import type { TemplateResponse } from '@/api/templates.api'
import type { EventEmailSettings } from '@/api/events.api'
import { detectVariables } from '@/utils/templateVariables'
import type { DetectedVariable } from '@/utils/templateVariables'
import {
  initializePreviewValues,
  isMissingPreviewValue,
  previewRenderParams,
  withListFields,
  withListMode,
} from '@/utils/templatePreviewValues'
import type { RenderedNotification } from './EventsEmailPreview'

export interface AppliedNotification {
  /** What the fields hold, so reopening the modal shows them as they were left. */
  values: Record<string, string>
  /** What the template is rendered with. Send these, not `values`, so the email matches. */
  params: Record<string, unknown>
  rendered: RenderedNotification
}

interface EventsTestSendPreviewModalProps {
  isOpen: boolean
  onClose: () => void
  template: TemplateResponse
  /** The event's header settings, shown above the body as the email will carry it. */
  emailSettings: EventEmailSettings
  from: string
  to: string
  values: Record<string, string>
  onApply: (applied: AppliedNotification) => void
}

const EventsTestSendPreviewModal: FC<EventsTestSendPreviewModalProps> = ({
  isOpen,
  onClose,
  template,
  emailSettings,
  from,
  to,
  values,
  onApply,
}) => {
  // The subject can use variables too, and the preview fails without a value for every one.
  const variables = useMemo(
    () => detectVariables(`${template.subject ?? ''}\n${template.body}`, template.engineCode),
    [template.subject, template.body, template.engineCode],
  )

  const [draft, setDraft] = useState<Record<string, string>>({})
  // Fields switched to List. Not saved: every visit starts each field on its own type.
  const [listNames, setListNames] = useState<ReadonlySet<string>>(new Set())
  const [subject, setSubject] = useState('')
  const [bodyHtml, setBodyHtml] = useState<string | undefined>()
  const [bodyText, setBodyText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dismissedNotice, setDismissedNotice] = useState<'info' | 'warning' | null>(null)
  // The draft and list modes the preview was last rendered from, so a change back to the opening
  // values still re-renders. Identity is enough: every edit makes a new object.
  const rendered = useRef<{ draft: Record<string, string>; lists: ReadonlySet<string> } | null>(
    null,
  )

  const isEmptyField = (variable: DetectedVariable) =>
    isMissingPreviewValue(variable, draft, listNames)

  // Dismissed per message, so closing the note about values doesn't hide a later warning.
  const notice = withListFields(variables, listNames).some(isEmptyField)
    ? ({ variant: 'warning', description: 'Some fields are empty.' } as const)
    : ({
        variant: 'info',
        description:
          'Notification values are generated from your API payload and notification event settings.',
      } as const)

  const runPreview = useCallback(
    async (params: Record<string, unknown>): Promise<RenderedNotification | null> => {
      setLoading(true)
      setError(null)
      try {
        const response = await previewTemplate(template.id, params)
        const result: RenderedNotification = {
          subject: response.subject ?? '',
          bodyHtml: response.html,
          bodyText: response.body,
        }
        setSubject(result.subject)
        setBodyHtml(result.bodyHtml)
        setBodyText(result.bodyText)
        return result
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to render preview')
        setBodyHtml(undefined)
        setBodyText('')
        return null
      } finally {
        setLoading(false)
      }
    },
    [template.id],
  )

  // Load and display existing variables in the first render
  useEffect(() => {
    if (!isOpen) return

    const initial = initializePreviewValues(variables, values)
    const lists: ReadonlySet<string> = new Set()
    setDraft(initial)
    setListNames(lists)
    setDismissedNotice(null)
    rendered.current = { draft: initial, lists }
    void runPreview(previewRenderParams(variables, initial, lists))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, variables, runPreview])

  // Listen to the preview fields and re-render 500ms after the user stops typing
  useEffect(() => {
    if (!isOpen || (draft === rendered.current?.draft && listNames === rendered.current.lists)) {
      return
    }

    const timer = setTimeout(() => {
      rendered.current = { draft, lists: listNames }
      void runPreview(previewRenderParams(variables, draft, listNames))
    }, 500)
    return () => clearTimeout(timer)
  }, [isOpen, draft, listNames, variables, runPreview])

  const handleApply = async () => {
    // A debounced render may still be pending, so this renders the draft as it stands rather
    // than handing the page whatever the last render happened to produce.
    const params = previewRenderParams(variables, draft, listNames)
    const result = await runPreview(params)
    if (result) onApply({ values: draft, params, rendered: result })
  }

  return (
    <NotificationPreviewModal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Notification Values"
      className="notification-preview--test-send"
      notice={
        dismissedNotice === notice.variant ? undefined : (
          <InlineAlert
            key={notice.variant}
            variant={notice.variant}
            description={notice.description}
            isCloseable
            onClose={() => setDismissedNotice(notice.variant)}
          />
        )
      }
      variables={withListFields(variables, listNames).map((variable) => ({
        name: variable.name,
        value: draft[variable.name] ?? '',
        type: variable.type,
        isOptional: variable.isOptional,
        canBeList: variable.canBeList,
        isList: listNames.has(variable.name),
        itemFields: variable.itemFields,
        isInvalid: isEmptyField(variable),
        errorMessage: 'This field is empty.',
      }))}
      variablesHeading="Preview data"
      variablesIntro="Provide values for all variables in your template. The preview updates automatically as you make changes."
      isEditable
      onVariableChange={(name, value) => setDraft((prev) => ({ ...prev, [name]: value }))}
      onListModeChange={(name, isList) => setListNames((prev) => withListMode(prev, name, isList))}
      from={from || undefined}
      to={to || undefined}
      subject={subject}
      outputHeader={<EmailHeader emailSettings={emailSettings} />}
      // The same frame as the preview on the page. Only once a render has succeeded, so the
      // modal's own loading and error states still show.
      bodyOverride={
        !loading && !error && bodyHtml !== undefined ? (
          <EmailBodyFrame html={bodyHtml} />
        ) : undefined
      }
      bodyHtml={bodyHtml}
      bodyText={bodyText}
      isLoading={loading}
      error={error}
      footer={
        <Button
          type="button"
          variant="primary"
          onPress={() => void handleApply()}
          isDisabled={loading}
        >
          {loading ? 'Applying...' : 'Apply to test notification'}
        </Button>
      }
    />
  )
}

export default EventsTestSendPreviewModal
