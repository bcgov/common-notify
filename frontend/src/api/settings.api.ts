import type { AxiosError } from 'axios'
import { getApiErrorMessage } from '@/utils/apiErrorMessage'
import { get, patch, generateApiParameters, STATUS_CODES } from '@/common/api'
import type {
  ApprovedEmailLogo,
  EmailSettingsValues,
  SmsSettingsValues,
  TenantSettings,
  TenantSettingsValues,
} from '@/interfaces/tenant-settings.interface'

/**
 * Tenant Settings API
 *
 * Frontend-facing endpoints for the authenticated tenant's settings.
 *
 * One GET returns the whole row and every settings tab reads from it.
 * Writes stay per-tab so each PATCH only touches its own columns.
 */

const BASE_URL = '/api/v1/frontend/tenant-settings'

/**
 * Get every settings value for the selected tenant.
 * Returns null when no settings row exists yet; callers fall back to defaults.
 */
export async function getSettings(): Promise<TenantSettings | null> {
  try {
    const params = generateApiParameters(BASE_URL)
    return await get<TenantSettings | null>(params)
  } catch (error) {
    throw toReadableError(error, 'settings', 'load')
  }
}

/** The address every email is sent from. Not per tenant: tenants choose only the reply-to. */
export async function getSenderEmail(): Promise<string> {
  try {
    const params = generateApiParameters(`${BASE_URL}/sender`)
    return (await get<{ senderEmail: string }>(params)).senderEmail
  } catch (error) {
    throw toReadableError(error, 'sender email', 'load')
  }
}

/** Get the approved logos available for the authenticated tenant's email settings. */
export async function getApprovedEmailLogos(): Promise<ApprovedEmailLogo[]> {
  try {
    const params = generateApiParameters(`${BASE_URL}/email-logos`)
    return await get<ApprovedEmailLogo[]>(params)
  } catch (error) {
    throw toReadableError(error, 'email logos', 'load')
  }
}

/**
 * Update the Tenant tab fields. Requires NOTIFY_OPERATIONS_ADMIN.
 * Returns the refreshed row.
 */
export async function updateTenantSettings(data: TenantSettingsValues): Promise<TenantSettings> {
  try {
    const params = generateApiParameters(`${BASE_URL}/tenant`, data)
    return await patch<TenantSettings, TenantSettingsValues>(params)
  } catch (error) {
    throw toReadableError(error, 'tenant settings', 'update')
  }
}

/**
 * Update the Email tab fields. Requires NOTIFY_OPERATIONS_ADMIN.
 * Returns the refreshed row.
 */
export async function updateEmailSettings(data: EmailSettingsValues): Promise<TenantSettings> {
  try {
    const params = generateApiParameters(`${BASE_URL}/email`, data)
    return await patch<TenantSettings, EmailSettingsValues>(params)
  } catch (error) {
    throw toReadableError(error, 'email settings', 'update')
  }
}

/**
 * Update the SMS tab fields. Requires NOTIFY_OPERATIONS_ADMIN.
 * Returns the refreshed row.
 */
export async function updateSmsSettings(data: SmsSettingsValues): Promise<TenantSettings> {
  try {
    const params = generateApiParameters(`${BASE_URL}/sms`, data)
    return await patch<TenantSettings, SmsSettingsValues>(params)
  } catch (error) {
    throw toReadableError(error, 'SMS settings', 'update')
  }
}

function toReadableError(error: unknown, resource: string, verb: 'load' | 'update'): Error {
  const axiosError = error as AxiosError

  if (axiosError.response?.status === STATUS_CODES.Unauthorized) {
    return new Error(`You are not authorized to view ${resource}`)
  }
  if (axiosError.response?.status === STATUS_CODES.Forbidden) {
    return new Error(`You do not have permission to modify the ${resource}`)
  }

  return new Error(`Failed to ${verb} ${resource}: ${getApiErrorMessage(error)}`)
}
