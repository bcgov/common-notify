import { useState } from 'react'
import type { FC, ReactNode } from 'react'
import {
  Button,
  TextField,
  RadioGroup,
  Radio,
  Tooltip,
  SvgInfoIcon,
} from '@bcgov/design-system-react-components'
import TooltipTrigger from '@/components/TooltipTrigger'
import { NotificationChannel, TemplateEngine } from '@/api/templates.api'
import { showErrorToast } from '@/redux/utils/toastUtils'
import TemplatePreviewModal from './TemplatePreviewModal'
import TemplateFormActions from './TemplateFormActions'
import SmsSegmentEstimate, { SMS_TEMPLATE_CHARACTER_LIMIT } from './SmsSegmentEstimate'
import { segmentSms } from '@/utils/smsSegments'
import useAutoGrowingTextArea from '@/hooks/useAutoGrowingTextArea'
import '@/scss/components/templates.scss'

const REQUIRED_FIELD_ERROR = 'Please fill out this field to continue.'
const TEMPLATE_BODY_MAX_LENGTH = 10_000
const DEFAULT_TEMPLATE_BODY_PLACEHOLDER = 'Type the template body here'
const SYNTAX_TYPE_BODY_PLACEHOLDERS: Record<TemplateEngine, string> = {
  [TemplateEngine.MJML]: `<mjml>
  <mj-body>
    <mj-section>
      <mj-column>
        <mj-text>
          Hello {{firstName}},
        </mj-text>

        <mj-text>
          Your request for {{eventName}} has been approved.
        </mj-text>

        <mj-text>
          Thank you,<br />
          Notify Team
        </mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`,
  [TemplateEngine.LEGACY_GC_NOTIFY]: `Hello ((name)),
Your -reference, file, other type of number: ((number))
Remember your appointment on ((date_en))
About: -Add description-
When: ((date_en))
What time: ((time_en)) -time zone in full, not acronym-
Where: ((address_en)) or -Add a link for a virtual appointment-`,
  [TemplateEngine.MUSTACHE]: `Hello {{firstName}},

Your notification for {{eventName}} has been successfully created.

Thank you,
Notify Team`,
  [TemplateEngine.HANDLEBARS]: `Hello {{firstName}},

{{#if isApproved}}
Your request for {{eventName}} has been approved.
{{else}}
Your request for {{eventName}} is still under review.
{{/if}}

Thank you,
Notify Team`,
}
const SYNTAX_TOOLTIPS = [
  {
    value: TemplateEngine.HANDLEBARS,
    label: 'Handlebars',
    tooltipLabel: 'About Handlebars syntax',
    tooltipText:
      'A templating language that uses placeholders (e.g., {{firstName}}) and supports helpers, conditions, and loops for creating dynamic content.',
  },
  {
    value: TemplateEngine.MUSTACHE,
    label: 'Mustache',
    tooltipLabel: 'About Mustache syntax',
    tooltipText:
      'A logic-less templating language that uses placeholders (e.g., {{firstName}}) to insert dynamic values into templates.',
  },
  {
    value: TemplateEngine.LEGACY_GC_NOTIFY,
    label: 'GC Notify (legacy)',
    tooltipLabel: 'About GC Notify legacy syntax',
    tooltipText:
      'Legacy syntax used by GC Notify templates. Select this when importing or editing templates created with GC Notify.',
  },
  {
    value: TemplateEngine.MJML,
    label: 'MJML',
    tooltipLabel: 'About MJML syntax',
    tooltipText:
      'A markup language for building responsive HTML emails that render consistently across email clients.',
  },
] as const

const RequiredLabel = ({ text }: { text: string }) => (
  <span className="template-form__required-label">
    <span className="template-form__required-label-text">{text}</span>
    <span className="template-form__required-label-indicator">(required)</span>
  </span>
)

export interface TemplateFormData {
  name: string
  channelCode: string
  engineCode: string
  subject: string
  body: string
  previewParams?: Record<string, string>
}

interface TemplateFormCommonProps {
  templateId?: string
  isReadOnly?: boolean
  onSave: (values: TemplateFormData) => Promise<void>
  onCancel: () => void
  children?: ReactNode
}

interface TemplateCreateFormProps extends TemplateFormCommonProps {
  mode: 'create'
  initialValues?: never
}

interface TemplateEditFormProps extends TemplateFormCommonProps {
  mode: 'edit'
  initialValues: TemplateFormData
}

type TemplateFormProps = TemplateCreateFormProps | TemplateEditFormProps

const TemplateForm: FC<TemplateFormProps> = ({
  mode,
  initialValues,
  isReadOnly = false,
  onSave,
  onCancel,
  children,
  templateId,
}) => {
  const [saving, setSaving] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewParams, setPreviewParams] = useState<Record<string, string>>({})
  const [formData, setFormData] = useState<TemplateFormData>(
    initialValues ?? { name: '', channelCode: '', engineCode: '', subject: '', body: '' },
  )
  const [formErrors, setFormErrors] = useState({
    name: '',
    channelCode: '',
    engineCode: '',
    subject: '',
    body: '',
  })

  const smsCharacterCount = segmentSms(formData.body).characters
  const smsLengthWarning =
    formData.channelCode === NotificationChannel.SMS &&
    smsCharacterCount > SMS_TEMPLATE_CHARACTER_LIMIT
      ? `${smsCharacterCount.toLocaleString('en-CA')}/${SMS_TEMPLATE_CHARACTER_LIMIT.toLocaleString('en-CA')} (excluding variable values) Exceeds and might not be sent.`
      : ''

  const isSaveDisabled = saving || (mode === 'create' && !formData.name.trim())
  const templateBodyPlaceholder =
    (mode === 'create' && SYNTAX_TYPE_BODY_PLACEHOLDERS[formData.engineCode as TemplateEngine]) ||
    DEFAULT_TEMPLATE_BODY_PLACEHOLDER
  const bodyTextareaRef = useAutoGrowingTextArea(formData.body, {
    measurementText: mode === 'create' && formData.engineCode ? templateBodyPlaceholder : undefined,
  })

  const handleFieldChange = (field: keyof TemplateFormData) => (value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
    setFormErrors((prev) => ({ ...prev, [field]: '' }))
  }

  const handleBodyChange = (value: string) => {
    handleFieldChange('body')(value.slice(0, TEMPLATE_BODY_MAX_LENGTH))
  }

  const validate = (): boolean => {
    const errors = {
      name: '',
      channelCode: '',
      engineCode: '',
      subject: '',
      body: '',
    }
    if (!formData.name.trim()) {
      errors.name = REQUIRED_FIELD_ERROR
    }
    if (mode === 'create' && !formData.channelCode) {
      errors.channelCode = 'Please select an option to continue.'
    }
    if (!formData.engineCode) {
      errors.engineCode = 'Please select an option to continue.'
    }
    if (formData.channelCode === NotificationChannel.EMAIL && !formData.subject.trim()) {
      errors.subject = REQUIRED_FIELD_ERROR
    }
    if (!formData.body.trim()) {
      errors.body = REQUIRED_FIELD_ERROR
    }
    setFormErrors(errors)
    return !Object.values(errors).some(Boolean)
  }

  const handleSave = async (e: React.SyntheticEvent) => {
    e.preventDefault()
    if (isReadOnly || saving || !validate()) return
    setSaving(true)
    try {
      await onSave(mode === 'create' ? { ...formData, previewParams } : formData)
    } catch (error) {
      if ((error as { status?: number } | null)?.status === 409) {
        setFormErrors((prev) => ({
          ...prev,
          name: error instanceof Error ? error.message : 'Template name already exists',
        }))
      } else {
        const fallbackMessage =
          mode === 'create' ? 'Failed to create template' : 'Failed to save template'
        showErrorToast(error instanceof Error ? error.message : fallbackMessage)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <form className="template-form" noValidate onSubmit={handleSave}>
        <div className="template-form__questions">
          {children}
          <div className="template-form__section template-form__section--title">
            <TextField
              label="Template title"
              description="This will be the name of your template. Use a name that will help you easily find it later."
              value={formData.name}
              onChange={handleFieldChange('name')}
              maxLength={255}
              {...({ placeholder: 'Type a template title' } as any)}
              className="bcds-react-aria-TextField template-form__field"
              size="small"
              isRequired
              isDisabled={isReadOnly}
              isInvalid={!!formErrors.name}
              errorMessage={formErrors.name}
            />
          </div>

          <div className="template-form__section template-form__section--template-type">
            <RadioGroup
              className="template-form__radio-group"
              label={(<RequiredLabel text="Template type" />) as unknown as string}
              value={formData.channelCode}
              onChange={handleFieldChange('channelCode')}
              aria-required="true"
              isDisabled={mode === 'edit' || isReadOnly}
              isInvalid={!!formErrors.channelCode}
              errorMessage={formErrors.channelCode}
            >
              <Radio key="email" value={NotificationChannel.EMAIL}>
                Email
              </Radio>
              <Radio key="sms" value={NotificationChannel.SMS}>
                SMS
              </Radio>
            </RadioGroup>
          </div>

          {formData.channelCode === NotificationChannel.EMAIL && (
            <div className="template-form__section template-form__section--subject">
              <TextField
                label="Subject line of the email"
                description="Use a subject line that clearly describes the email content."
                value={formData.subject}
                onChange={handleFieldChange('subject')}
                maxLength={500}
                className="bcds-react-aria-TextField template-form__field template-form__field--full"
                size="small"
                isRequired
                isDisabled={isReadOnly}
                isInvalid={!!formErrors.subject}
                errorMessage={formErrors.subject}
              />
            </div>
          )}

          <div className="template-form__section template-form__section--syntax-type error-after-label">
            <RadioGroup
              className="template-form__radio-group"
              label={(<RequiredLabel text="Syntax type" />) as unknown as string}
              description="Choose the syntax used for dynamic variables and placeholders in this template."
              value={formData.engineCode}
              onChange={handleFieldChange('engineCode')}
              aria-required="true"
              isDisabled={isReadOnly}
              isInvalid={!!formErrors.engineCode}
              errorMessage={formErrors.engineCode}
            >
              {SYNTAX_TOOLTIPS.map((option) => (
                <div className="template-form__syntax-option" key={option.value}>
                  <Radio value={option.value}>{option.label}</Radio>
                  <TooltipTrigger>
                    <Button
                      aria-label={option.tooltipLabel}
                      isIconButton
                      size="xsmall"
                      type="button"
                      variant="tertiary"
                    >
                      <SvgInfoIcon />
                    </Button>
                    <Tooltip placement="left">{option.tooltipText}</Tooltip>
                  </TooltipTrigger>
                </div>
              ))}
            </RadioGroup>
          </div>

          <div className="template-form__section template-form__section--body">
            <label
              htmlFor="body"
              className="bcds-react-aria-TextField--Label template-form__body-label"
            >
              <RequiredLabel text="Template body" />
            </label>
            {formData.channelCode === NotificationChannel.SMS && (
              <p className="template-form__sms-estimate-note">
                Tip: Include opt-out instructions such as “Reply STOP to unsubscribe.”
              </p>
            )}
            <textarea
              ref={bodyTextareaRef}
              aria-label="Template body (required)"
              id="body"
              aria-invalid={!!(formErrors.body || smsLengthWarning)}
              aria-describedby={formErrors.body || smsLengthWarning ? 'body-error' : undefined}
              placeholder={templateBodyPlaceholder}
              className={`form-control template-form__textarea${formErrors.body || smsLengthWarning ? ' is-invalid' : ''}`}
              value={formData.body}
              readOnly={isReadOnly}
              onChange={(e) => handleBodyChange(e.target.value)}
            />
            {(formErrors.body || smsLengthWarning) && (
              <span id="body-error" className="bcds-react-aria-TextField--Error" aria-live="polite">
                {formErrors.body || smsLengthWarning}
              </span>
            )}
            {formData.channelCode === NotificationChannel.SMS && (
              <SmsSegmentEstimate body={formData.body} />
            )}
          </div>
        </div>

        <TemplateFormActions
          onCancel={onCancel}
          onPreview={() => setPreviewOpen(true)}
          isPreviewDisabled={!formData.body.trim() || !formData.channelCode || !formData.engineCode}
        >
          {!isReadOnly && (
            <Button type="submit" isDisabled={isSaveDisabled}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          )}
        </TemplateFormActions>
      </form>

      <TemplatePreviewModal
        isOpen={previewOpen}
        onClose={() => setPreviewOpen(false)}
        body={formData.body}
        subject={formData.subject}
        channelCode={formData.channelCode as NotificationChannel}
        engineCode={formData.engineCode as TemplateEngine}
        templateId={mode === 'edit' ? templateId : undefined}
        canSave={!isReadOnly}
        draftValues={mode === 'create' ? previewParams : undefined}
        onDraftValuesChange={mode === 'create' ? setPreviewParams : undefined}
      />
    </>
  )
}

export default TemplateForm
