/** The Tenant tab fields, which are also the PATCH payload for the tenant settings route. */
export interface TenantSettingsValues {
  alertEmail: string | null
}

/** The SMS tab fields, which are also the PATCH payload for the SMS settings route. */
export interface SmsSettingsValues {
  smsNotificationsEnabled: boolean
  includeTenantNameInSms: boolean
  internationalSmsEnabled: boolean
}

/** The Email tab fields, which are also the PATCH payload for the email settings route. */
export interface EmailSettingsValues {
  useCustomEmailHeader?: boolean
  emailLogoId: string | null
  emailNotificationsEnabled: boolean
  replyToEmail: string | null
  emailAttachmentsEnabled: boolean
}

export interface ApprovedEmailLogo {
  displayTitle?: string | null
  isDefault: boolean
  id: string
  name: string | null
  imageUrl: string
}

/** The whole tenant_settings row, as returned by GET /api/v1/frontend/tenant-settings. */
export interface TenantSettings
  extends TenantSettingsValues, SmsSettingsValues, EmailSettingsValues {
  id: string
  tenantId: string
  /** Stored but unused: every email is sent from the service-wide sender (getSenderEmail). */
  defaultSenderEmail: string | null
  createdAt: string
  createdBy: string | null
  updatedAt: string
  updatedBy: string | null
  isDeleted: boolean
}
