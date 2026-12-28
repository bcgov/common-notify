import { useEffect, useMemo, useState } from 'react'
import { Button, InlineAlert, SvgCloseIcon } from '@bcgov/design-system-react-components'
import NotificationPreviewModal from '@/components/NotificationPreviewModal'
import { previewTemplate } from '@/api/templates.api'
import type { TemplateResponse } from '@/api/templates.api'
import { detectVariables } from '@/utils/templateVariables'
import type { DetectedVariable } from '@/utils/templateVariables'
import {
  initializePreviewValues,
  isMissingPreviewValue,
  previewRenderParams,
  withListFields,
  withListMode,
} from '@/utils/templatePreviewValues'
import EventsSmsEstimate from './EventsSmsEstimate'

interface Props {
  template: TemplateResponse
  to: string[]
  senderPhoneNumber?: string | null
  initialValues: Record<string, string>
  onClose: () => void
  onSaveValues: (values: Record<string, string>) => void
}

export default function EventsSmsPreviewModal({
  template,
  to,
  initialValues,
  senderPhoneNumber,
  onClose,
  onSaveValues,
}: Readonly<Props>) {
  const variables = useMemo(
    () => detectVariables(template.body, template.engineCode),
    [template.body, template.engineCode],
  )
  const [values, setValues] = useState<Record<string, string>>(() =>
    initializePreviewValues(variables, initialValues),
  )
  // Fields switched to List. Not saved: every visit starts each field on its own type.
  const [listNames, setListNames] = useState<ReadonlySet<string>>(new Set())
  const [result, setResult] = useState<{ body: string; error: string | null; loading: boolean }>({
    body: '',
    error: null,
    loading: true,
  })
  const [noticeVisible, setNoticeVisible] = useState(true)
  const [attempted, setAttempted] = useState(false)

  useEffect(() => {
    let current = true
    const timer = window.setTimeout(() => {
      previewTemplate(template.id, previewRenderParams(variables, values, listNames))
        .then((response) => {
          if (current) setResult({ body: response.body, error: null, loading: false })
        })
        .catch((error) => {
          if (current)
            setResult({
              body: '',
              error:
                error instanceof Error ? error.message : 'Unable to render preview. Try again.',
              loading: false,
            })
        })
    }, 250)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [template.id, variables, values, listNames])

  const missing = (variable: DetectedVariable) => isMissingPreviewValue(variable, values, listNames)
  return (
    <NotificationPreviewModal
      isOpen
      onClose={onClose}
      title="SMS Notification Preview"
      className="notification-preview--sms-event"
      variablesHeading="Notification values"
      variablesIntro="Provide values for all variables in your template. The preview updates automatically as you make changes."
      notice={
        noticeVisible && (
          <div className="events__sms-preview-notice">
            <InlineAlert
              variant="info"
              isCloseable
              onClose={() => setNoticeVisible(false)}
              description="Preview your notification using sample values and your event settings. Nothing is sent from this preview."
            />
          </div>
        )
      }
      closeButton={
        <Button
          type="button"
          variant="tertiary"
          isIconButton
          size="small"
          onPress={onClose}
          aria-label="Close SMS preview"
        >
          <SvgCloseIcon />
        </Button>
      }
      variables={withListFields(variables, listNames).map((variable) => ({
        name: variable.name,
        type: variable.type,
        isOptional: variable.isOptional,
        canBeList: variable.canBeList,
        isList: listNames.has(variable.name),
        itemFields: variable.itemFields,
        value: values[variable.name] ?? '',
        isInvalid: attempted && missing(variable),
        errorMessage: 'Enter a value.',
      }))}
      isEditable
      onVariableChange={(name, value) => {
        setResult((previous) => ({ ...previous, loading: true, error: null }))
        setValues((previous) => ({ ...previous, [name]: value }))
      }}
      onListModeChange={(name, isList) => {
        setResult((previous) => ({ ...previous, loading: true, error: null }))
        setListNames((previous) => withListMode(previous, name, isList))
      }}
      from={senderPhoneNumber ?? 'Not assigned'}
      to={to.join(', ')}
      bodyText={result.body}
      isLoading={result.loading}
      error={result.error}
      outputFooter={<EventsSmsEstimate body={result.body} />}
      footer={
        <>
          <p className="events__help">
            Notification values are kept for this editing session only.
          </p>
          <Button
            type="button"
            variant="primary"
            onPress={() => {
              setAttempted(true)
              if (withListFields(variables, listNames).some(missing)) return
              onSaveValues(values)
            }}
          >
            Save notification values
          </Button>
        </>
      }
    />
  )
}
