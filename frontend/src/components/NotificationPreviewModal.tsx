import type { FC, ReactNode } from 'react'
import {
  Button,
  Dialog,
  Modal,
  NumberField,
  ProgressCircle,
  SvgChevronLeftIcon,
  SvgChevronRightIcon,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from '@bcgov/design-system-react-components'
import { EMPTY_LIST_VALUE } from '@/utils/templatePreviewValues'
import '@/scss/components/notification-preview.scss'

export type PreviewVariableType = 'text' | 'boolean' | 'list'

export interface PreviewVariable {
  name: string
  value: string
  type: PreviewVariableType
  /** A text field that may be left blank. */
  isOptional?: boolean
  /** Offers a List switch beside the label, turning the field into a list of items. */
  canBeList?: boolean
  /** The List switch is on. */
  isList?: boolean
  /** Marks the field invalid; only meaningful when the list is editable. */
  isInvalid?: boolean
  errorMessage?: string
}

export interface PreviewStepper {
  /** e.g. "Email notification 1 of 63" */
  label: string
  onPrevious: () => void
  onNext: () => void
  hasPrevious: boolean
  hasNext: boolean
}

interface NotificationPreviewModalProps {
  isOpen: boolean
  onClose: () => void
  title: string

  /** Left pane: the values the body is rendered from. */
  variables: PreviewVariable[]
  variablesIntro: string
  /** Heading over the value list, where "Preview data" is not what they are. */
  variablesHeading?: string
  /** When false the values are shown as read-only - they came from somewhere else, e.g. a CSV row. */
  isEditable?: boolean
  onVariableChange?: (name: string, value: string) => void
  /** A field's List switch changed. Only fields with `canBeList` have one. */
  onListModeChange?: (name: string, isList: boolean) => void
  /** Control under the variable list, such as "Apply to Preview". */
  variablesFooter?: ReactNode
  stepper?: PreviewStepper

  /** Right pane: the message as it will be delivered. */
  from?: string
  to?: string
  /** Only the event email settings carry these; the other previews send to a single recipient. */
  cc?: string
  bcc?: string
  subject?: string
  /** Rendered HTML body. When absent, `bodyText` is shown as plain text instead. */
  bodyHtml?: string
  bodyText?: string
  /** Replaces the rendered output entirely, e.g. a raw-template tab or an "unavailable" notice. */
  bodyOverride?: ReactNode
  /** Control above the output, such as a Rendered/Raw toggle. */
  outputHeader?: ReactNode
  /** Rendered SMS body with counts, shown only after a successful preview. */
  smsPreview?: ReactNode
  isLoading?: boolean
  /** Announced independently of the selected output tab. */
  statusMessage?: string
  error?: string | null

  /** Primary action in the modal footer, such as "Send notification (63)". */
  footer?: ReactNode
  /** Banner across the top of the panes, such as where the values come from. */
  notice?: ReactNode
  outputFooter?: ReactNode
  closeButton?: ReactNode
  className?: string
}

/**
 * Shared preview shell: the values on the left, the message as it will be delivered on the right.
 *
 * Used by both the template editor and the bulk send screen, which differ only in where the values
 * come from (typed in, or read off a spreadsheet row) and what the footer does.
 */
/** The rendered output, in the order the modal prefers it. */
const RenderedOutput: FC<{
  bodyOverride?: ReactNode
  error?: string | null
  isLoading?: boolean
  smsPreview?: ReactNode
  bodyHtml?: string
  bodyText?: string
}> = ({ bodyOverride, error, isLoading, smsPreview, bodyHtml, bodyText }) => {
  if (bodyOverride) return <>{bodyOverride}</>
  if (error) {
    return (
      <p className="notification-preview__error" role="alert">
        {error}
      </p>
    )
  }
  if (isLoading) {
    // Indeterminate: a render is a single request with no measurable progress, so a
    // percentage would be invented.
    return (
      <div className="notification-preview__loading">
        <ProgressCircle isIndeterminate aria-label="Rendering preview" size="medium" />
        <p className="notification-preview__placeholder">Rendering preview...</p>
      </div>
    )
  }
  if (smsPreview) return <>{smsPreview}</>
  if (bodyHtml !== undefined) {
    // A sandboxed iframe with no allow-* tokens: the template is tenant-authored, so its markup
    // runs with no script, no forms and no access to this document, and its styles cannot leak
    // into the app.
    return (
      <iframe
        className="notification-preview__frame"
        title="Rendered email"
        sandbox=""
        srcDoc={bodyHtml}
      />
    )
  }
  return <pre className="notification-preview__text">{bodyText}</pre>
}

/** A field's name, styled as the design system labels its own fields. */
const FieldName: FC<{ name: string; isRequired?: boolean }> = ({ name, isRequired }) => (
  <span className="notification-preview__field-label">
    {name}
    {isRequired && <span className="notification-preview__field-required">(required)</span>}
  </span>
)

/** A list's items, one per line of its value. A blank value is a single blank item. */
function listItems(value: string): string[] {
  return value.split('\n')
}

/** The most inputs the count can ask for, so a typed 999 does not build 999 inputs. */
const MAX_LIST_ITEMS = 50

/**
 * A list: a count stepper, then one numbered input per item, each with a Delete. The value stays
 * one item per line, so saved preview data is still a string; a blank input is kept as a blank
 * line, which is dropped when the list is sent.
 */
const ListInput: FC<{
  variable: PreviewVariable
  /** Labels the count with the name; absent when the name is already shown beside a List switch. */
  showName?: boolean
  isEditable?: boolean
  onVariableChange?: (name: string, value: string) => void
}> = ({ variable, showName, isEditable, onVariableChange }) => {
  const items = listItems(variable.value)
  const change = (next: string[]) => onVariableChange?.(variable.name, next.join('\n'))
  // A larger count adds blank items and a smaller one drops items from the end.
  const resize = (count: number) => {
    if (Number.isNaN(count)) return
    const size = Math.min(MAX_LIST_ITEMS, Math.max(1, Math.floor(count)))
    change(Array.from({ length: size }, (_, i) => items[i] ?? ''))
  }

  return (
    <fieldset className="notification-preview__list" aria-label={variable.name}>
      <div className="notification-preview__list-count">
        <NumberField
          size="small"
          label={showName ? variable.name : undefined}
          aria-label={showName ? undefined : `${variable.name} item count`}
          isRequired={showName && isEditable}
          value={items.length}
          minValue={1}
          maxValue={MAX_LIST_ITEMS}
          isReadOnly={!isEditable}
          onChange={resize}
        />
      </div>
      <ol className="notification-preview__list-items">
        {items.map((item, index) => (
          // Items have no identity of their own; the inputs are controlled, so keying by position
          // still shows the right values after a middle item is deleted.
          <li key={index} className="notification-preview__list-item">
            <span className="notification-preview__list-number" aria-hidden="true">
              {index + 1})
            </span>
            <div className="notification-preview__field-text">
              <TextField
                aria-label={`${variable.name} item ${index + 1}`}
                value={item}
                onChange={(value) => change(items.map((old, i) => (i === index ? value : old)))}
                isReadOnly={!isEditable}
                isInvalid={variable.isInvalid}
              />
            </div>
            {isEditable && (
              <span className="notification-preview__list-delete">
                <Button
                  type="button"
                  variant="link"
                  size="small"
                  danger
                  aria-label={`Delete ${variable.name} item ${index + 1}`}
                  // One input is always shown, matching the count's minimum.
                  isDisabled={items.length <= 1}
                  onPress={() => change(items.filter((_, i) => i !== index))}
                >
                  Delete
                </Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {variable.isInvalid && variable.errorMessage && (
        <p className="notification-preview__field-error">{variable.errorMessage}</p>
      )}
    </fieldset>
  )
}

/** One preview value: a list of items, a True/False pair, or a text field. */
const VariableInput: FC<{
  variable: PreviewVariable
  /** Visible label; absent when the name is already shown beside a List switch. */
  label?: string
  isEditable?: boolean
  onVariableChange?: (name: string, value: string) => void
}> = ({ variable, label, isEditable, onVariableChange }) => {
  if (variable.type === 'list' || variable.isList) {
    return (
      <ListInput
        variable={variable}
        showName={!!label}
        isEditable={isEditable}
        onVariableChange={onVariableChange}
      />
    )
  }

  if (variable.type === 'boolean') {
    // A True/False pair rather than a switch: the value is one of two named states the template
    // branches on, and it reads the same whether the field is editable here or fixed by a
    // spreadsheet row.
    return (
      <div className="notification-preview__field-toggle">
        <ToggleButtonGroup
          label={label}
          aria-label={variable.name}
          size="small"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[variable.value === 'true' ? 'true' : 'false']}
          isDisabled={!isEditable}
          onSelectionChange={(keys) => {
            const [selected] = keys
            if (selected != null) {
              onVariableChange?.(variable.name, String(selected))
            }
          }}
        >
          <ToggleButton id="true" size="small">
            True
          </ToggleButton>
          <ToggleButton id="false" size="small">
            False
          </ToggleButton>
        </ToggleButtonGroup>
      </div>
    )
  }

  // Wrap rather than pass `className`: the design system spreads props over its own class, so a
  // className here would strip it and break the invalid state.
  return (
    <div className="notification-preview__field-text">
      <TextField
        label={label}
        aria-label={label ? undefined : variable.name}
        value={variable.value}
        onChange={(value) => onVariableChange?.(variable.name, value)}
        isReadOnly={!isEditable}
        isRequired={isEditable && !variable.isOptional}
        isInvalid={variable.isInvalid}
        errorMessage={variable.errorMessage}
      />
    </div>
  )
}

/**
 * A preview value, with a List switch beside its name when it can also be a list. The switch
 * decides the type; nothing is inferred from what is typed.
 */
const VariableField: FC<{
  variable: PreviewVariable
  isEditable?: boolean
  onVariableChange?: (name: string, value: string) => void
  onListModeChange?: (name: string, isList: boolean) => void
}> = ({ variable, isEditable, onVariableChange, onListModeChange }) => {
  if (!variable.canBeList) {
    return (
      <VariableInput
        variable={variable}
        label={variable.name}
        isEditable={isEditable}
        onVariableChange={onVariableChange}
      />
    )
  }

  const isList = !!variable.isList
  return (
    <div className="notification-preview__field">
      <div className="notification-preview__field-mode">
        <FieldName
          name={variable.name}
          isRequired={isEditable && (isList || (variable.type === 'text' && !variable.isOptional))}
        />
        <Switch
          aria-label={`${variable.name} is a list`}
          isSelected={isList}
          isDisabled={!isEditable}
          onChange={(selected) => {
            onListModeChange?.(variable.name, selected)
            // A True/False value means nothing as a list item, nor list items as a toggle, so the
            // field starts over. Text carries across: a single line is a one-item list.
            if (variable.type === 'boolean') {
              onVariableChange?.(variable.name, selected ? EMPTY_LIST_VALUE : 'true')
            }
          }}
        >
          List
        </Switch>
      </div>
      <VariableInput
        variable={variable}
        isEditable={isEditable}
        onVariableChange={onVariableChange}
      />
    </div>
  )
}

const NotificationPreviewModal: FC<NotificationPreviewModalProps> = ({
  isOpen,
  onClose,
  title,
  variables,
  variablesIntro,
  variablesHeading = 'Preview data',
  isEditable = false,
  onVariableChange,
  onListModeChange,
  variablesFooter,
  stepper,
  from,
  to,
  cc,
  bcc,
  subject,
  bodyHtml,
  bodyText,
  bodyOverride,
  outputHeader,
  smsPreview,
  isLoading = false,
  statusMessage,
  error = null,
  footer,
  notice,
  outputFooter,
  closeButton,
  className,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog aria-labelledby="notification-preview-title">
        <div className={['notification-preview', className].filter(Boolean).join(' ')}>
          <div className="notification-preview__header">
            <h5 className="notification-preview__title" id="notification-preview-title">
              {title}
            </h5>
            {closeButton}
          </div>

          {notice && <div className="notification-preview__notice">{notice}</div>}

          <div role="status" aria-live="polite" aria-atomic="true">
            {statusMessage ?? (isLoading ? 'Rendering preview...' : '')}
          </div>

          <div className="notification-preview__body">
            <div className="notification-preview__data">
              {stepper && (
                <div className="notification-preview__stepper">
                  <span className="notification-preview__position" aria-live="polite">
                    {stepper.label}
                  </span>
                  <button
                    type="button"
                    className="notification-preview__nav"
                    onClick={stepper.onPrevious}
                    disabled={!stepper.hasPrevious}
                    aria-label="Previous"
                  >
                    <SvgChevronLeftIcon />
                  </button>
                  <button
                    type="button"
                    className="notification-preview__nav"
                    onClick={stepper.onNext}
                    disabled={!stepper.hasNext}
                    aria-label="Next"
                  >
                    <SvgChevronRightIcon />
                  </button>
                </div>
              )}

              <h6 className="notification-preview__heading">{variablesHeading}</h6>
              <p className="notification-preview__intro">{variablesIntro}</p>

              {variables.length === 0 ? (
                <p className="notification-preview__intro">No variables found.</p>
              ) : (
                <div className="notification-preview__fields">
                  {variables.map((variable) => (
                    <VariableField
                      key={variable.name}
                      variable={variable}
                      isEditable={isEditable}
                      onVariableChange={onVariableChange}
                      onListModeChange={onListModeChange}
                    />
                  ))}
                </div>
              )}

              {variablesFooter && (
                <div className="notification-preview__data-footer">{variablesFooter}</div>
              )}
            </div>

            <div className="notification-preview__output-pane" aria-busy={isLoading}>
              {(from || to || cc || bcc || subject) && (
                <dl className="notification-preview__envelope">
                  {from && (
                    <div className="notification-preview__envelope-row">
                      <dt>From:</dt>
                      <dd>{from}</dd>
                    </div>
                  )}
                  {to && (
                    <div className="notification-preview__envelope-row">
                      <dt>To:</dt>
                      <dd>{to}</dd>
                    </div>
                  )}
                  {cc && (
                    <div className="notification-preview__envelope-row">
                      <dt>Cc:</dt>
                      <dd>{cc}</dd>
                    </div>
                  )}
                  {bcc && (
                    <div className="notification-preview__envelope-row">
                      <dt>Bcc:</dt>
                      <dd>{bcc}</dd>
                    </div>
                  )}
                  {subject && (
                    <div className="notification-preview__envelope-row notification-preview__envelope-row--subject">
                      <dt>Subject line:</dt>
                      <dd>{subject}</dd>
                    </div>
                  )}
                </dl>
              )}

              {outputHeader}

              <RenderedOutput
                bodyOverride={bodyOverride}
                error={error}
                isLoading={isLoading}
                smsPreview={smsPreview}
                bodyHtml={bodyHtml}
                bodyText={bodyText}
              />
              {!error && !isLoading && outputFooter}
            </div>
          </div>

          {footer && <div className="notification-preview__footer">{footer}</div>}
        </div>
      </Dialog>
    </Modal>
  )
}

export default NotificationPreviewModal
