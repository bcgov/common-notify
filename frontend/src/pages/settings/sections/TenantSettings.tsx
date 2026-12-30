import { useState } from 'react'
import type { FC, SubmitEvent } from 'react'
import {
  Button,
  Link,
  SvgInfoIcon,
  SvgUpRightFromSquareIcon,
  TextField,
  Tooltip,
} from '@bcgov/design-system-react-components'
import StickyBar from '@/components/StickyBar'
import TooltipTrigger from '@/components/TooltipTrigger'
import ApiKeyField from './ApiKeyField'
import { useAppDispatch, useAppSelector } from '@/redux/hooks'
import { updateTenantSettings } from '@/redux/thunks/settings.thunks'
import { showErrorToast, showSuccessToast } from '@/redux/utils/toastUtils'
import { useCstarRoles } from '@/hooks/useCstarRoles'
import { CstarRole } from '@/enum/cstar-role.enum'
import { isValidEmail } from '@/utils/email'

const normalizeEmail = (value: string): string | null => value.trim() || null

function formatRateLimit(limit: number | null | undefined): string {
  if (limit === undefined) return 'Loading…'
  if (limit === null) return 'No limit configured'
  return `${limit.toLocaleString()} calls/minute`
}

const TenantSettings: FC = () => {
  const dispatch = useAppDispatch()
  const { alertEmail, senderEmail, rateLimitPerMinute, saving, error } = useAppSelector(
    (state) => state.tenantSettings,
  )
  const { hasRole } = useCstarRoles()
  const canEdit = hasRole(CstarRole.NOTIFY_OPERATIONS_ADMIN)
  // Seeded once at mount. Settings.tsx remounts this section whenever new data lands,
  // so there is no effect keeping these in sync.
  const [emailInput, setEmailInput] = useState(alertEmail ?? '')
  const [shouldShowValidation, setShouldShowValidation] = useState(false)

  const normalizedEmail = normalizeEmail(emailInput)
  const validationError =
    normalizedEmail && !isValidEmail(normalizedEmail) ? 'Enter a valid alert email address' : ''
  const emailError = shouldShowValidation ? validationError : ''
  const settingsChanged = normalizedEmail !== alertEmail
  const isSaveDisabled = !canEdit || !settingsChanged || saving || Boolean(emailError)

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    if (validationError) {
      setShouldShowValidation(true)
      return
    }

    if (!settingsChanged || saving) {
      return
    }

    try {
      const updatedSettings = await dispatch(
        updateTenantSettings({ alertEmail: normalizedEmail }),
      ).unwrap()
      // Re-sync the inputs to exactly what was persisted; the slice moves the baseline.
      setEmailInput(updatedSettings.alertEmail ?? '')
      setShouldShowValidation(false)
      showSuccessToast('Tenant settings updated successfully')
    } catch (updateError) {
      showErrorToast(
        typeof updateError === 'string' ? updateError : 'Failed to update tenant settings',
      )
    }
  }

  return (
    <form className="settings__form" onSubmit={handleSubmit}>
      <h2 className="settings__section-heading">Tenant Settings</h2>

      {error && <div className="alert alert-danger">{error}</div>}

      <div className="settings__field settings__field--email">
        <span className="settings__label">
          <span id="sending-email-label">Sending email address</span>
          <TooltipTrigger>
            <Button
              aria-label="About the sending email address"
              isIconButton
              size="xsmall"
              type="button"
              variant="tertiary"
            >
              <SvgInfoIcon />
            </Button>
            <Tooltip className="bcds-react-aria-Tooltip settings__tooltip" placement="right">
              Every notification is sent from this address. To have replies go to your own inbox,
              set a reply-to address on the Email tab.
            </Tooltip>
          </TooltipTrigger>
        </span>
        <TextField
          aria-labelledby="sending-email-label"
          aria-describedby="sending-email-help"
          value={senderEmail ?? ''}
          isReadOnly
        />
        <p id="sending-email-help" className="settings__help">
          Set by BC Notify for all tenants. It cannot be changed.
        </p>
      </div>

      <div className="settings__field">
        <span className="settings__label">
          API rate limit
          <TooltipTrigger>
            <Button
              aria-label="About the API rate limit"
              isIconButton
              size="xsmall"
              type="button"
              variant="tertiary"
            >
              <SvgInfoIcon />
            </Button>
            <Tooltip className="bcds-react-aria-Tooltip settings__tooltip--wide" placement="right">
              These are the maximum API calls per minute for each channel in your tenant. Managed by
              the system.
            </Tooltip>
          </TooltipTrigger>
        </span>
        {(['EMAIL', 'SMS'] as const).map((channel) => (
          <p className="settings__rate-limit-value" key={channel}>
            {channel === 'EMAIL' ? 'Email' : 'SMS'}:{' '}
            {formatRateLimit(rateLimitPerMinute?.[channel])}
          </p>
        ))}
        <Link className="settings__external-link" href="#">
          Request increase limit
          <SvgUpRightFromSquareIcon />
        </Link>
      </div>

      {/* Grouped with the rate limit because both are gateway concerns. Owns its own
          fetch and its own dialogs; it contributes nothing to this form's submit. */}
      <ApiKeyField />

      <div className="settings__field">
        <span className="settings__label" id="alert-email-label">
          Alert email
        </span>
        <TextField
          type="email"
          aria-labelledby="alert-email-label"
          aria-describedby="alert-email-help"
          value={emailInput}
          isDisabled={saving || !canEdit}
          onChange={setEmailInput}
          onBlur={() => {
            if (validationError) {
              setShouldShowValidation(true)
            }
          }}
          isInvalid={Boolean(emailError)}
          errorMessage={emailError || undefined}
          maxLength={320}
        />
        <p id="alert-email-help" className="settings__help">
          System and limit alerts for this tenant will be sent to this address. Leave blank to clear
          it.
        </p>
      </div>

      <StickyBar>
        <Button type="submit" variant="primary" isDisabled={isSaveDisabled}>
          {saving ? 'Saving…' : 'Save tenant settings'}
        </Button>
      </StickyBar>
    </form>
  )
}

export default TenantSettings
