import { useState } from 'react'
import type { FC, SubmitEvent } from 'react'
import { Button, TextArea, TextField } from '@bcgov/design-system-react-components'
import PageSubHeading from '@/components/PageSubHeading'
import StickyBar from '@/components/StickyBar'

export type EventSettingsValues = {
  eventShortName: string
  name: string
  description: string
}

type EventsTabProps = {
  values: EventSettingsValues
  /** The page shows save toasts; rejected short-name conflicts are also shown beside the field. */
  onSave: (values: EventSettingsValues) => Promise<void>
  isDisabled?: boolean
  isCreating?: boolean
}

const suggestShortName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
    .replace(/-$/, '')

const EventsTab: FC<EventsTabProps> = ({
  values,
  onSave,
  isDisabled = false,
  isCreating = false,
}) => {
  // Seeded once at mount. The page passes the saved event back in via `values`, which is
  // what the change check below compares against, so there is no effect keeping these in sync.
  const [name, setName] = useState(values.name)
  const [eventShortName, setEventShortName] = useState(values.eventShortName)
  const [shortNameEdited, setShortNameEdited] = useState(false)
  const [shortNameError, setShortNameError] = useState<string>()
  const [description, setDescription] = useState(values.description)
  const [saving, setSaving] = useState(false)
  const [copiedShortName, setCopiedShortName] = useState<string>()
  const [copyError, setCopyError] = useState(false)

  async function copyShortName() {
    setCopyError(false)
    setCopiedShortName(undefined)
    try {
      await navigator.clipboard.writeText(values.eventShortName)
      setCopiedShortName(values.eventShortName)
    } catch {
      setCopyError(true)
    }
  }

  const trimmedName = name.trim()
  const normalizedShortName = eventShortName.trim().toLowerCase()
  const shortNameInvalid =
    !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(normalizedShortName) || normalizedShortName.length > 64
  const trimmedDescription = description.trim()
  // Simple check for whether or not a value has changed from the existing value
  const settingsChanged =
    trimmedName !== values.name ||
    trimmedDescription !== values.description ||
    normalizedShortName !== values.eventShortName
  const isSaveDisabled =
    isDisabled ||
    saving ||
    !trimmedName ||
    !trimmedDescription ||
    shortNameInvalid ||
    !!shortNameError ||
    !settingsChanged

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    if (isSaveDisabled) {
      return
    }

    setSaving(true)
    try {
      await onSave({
        name: trimmedName,
        eventShortName: normalizedShortName,
        description: trimmedDescription,
      })
      setEventShortName(normalizedShortName)
    } catch (error) {
      if (
        error instanceof Error &&
        (error as Error & { field?: string }).field === 'eventShortName'
      ) {
        setShortNameError(error.message)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="events__form" onSubmit={handleSubmit}>
      <PageSubHeading title="Event Settings" />

      <TextField
        label="Event name"
        value={name}
        onChange={(value) => {
          setName(value)
          if (isCreating && !shortNameEdited) {
            setEventShortName(suggestShortName(value))
            setShortNameError(undefined)
          }
        }}
        maxLength={200}
        size="small"
        isDisabled={saving || isDisabled}
        isRequired
      />

      <TextField
        label="Short name"
        value={eventShortName}
        onChange={(value) => {
          setEventShortName(value)
          setShortNameEdited(true)
          setShortNameError(undefined)
        }}
        description={`Use 1–64 letters or digits separated by single hyphens, for example permit-approved. Saved in lowercase.${isCreating ? '' : ' Changing this name requires callers to update their integrations.'}`}
        maxLength={64}
        size="small"
        isDisabled={saving || isDisabled}
        isRequired
        isInvalid={!!shortNameError || (shortNameEdited && shortNameInvalid)}
        errorMessage={shortNameError || 'Enter 1–64 letters or digits separated by single hyphens.'}
      />

      {!isCreating && values.eventShortName && (
        <div>
          <p>
            API short name: <code>{values.eventShortName}</code>
          </p>
          <Button type="button" variant="secondary" onClick={copyShortName}>
            Copy short name to clipboard
          </Button>
          <span role="status">
            {copiedShortName === values.eventShortName ? 'Short name copied' : ''}
          </span>
          {copyError && (
            <p role="alert">Could not copy short name. Select and copy the value above.</p>
          )}
        </div>
      )}

      <TextArea
        label="Event description"
        value={description}
        onChange={setDescription}
        maxLength={1000}
        isDisabled={saving || isDisabled}
        isRequired
      />

      <StickyBar>
        <Button type="submit" variant="primary" isDisabled={isSaveDisabled}>
          {saving ? 'Saving…' : 'Save Event Settings'}
        </Button>
      </StickyBar>
    </form>
  )
}

export default EventsTab
