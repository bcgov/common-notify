import { describe, expect, it } from 'vitest'
import emailSettingsReducer from './emailSettings.slice'
import {
  fetchApprovedEmailLogos,
  fetchSettings,
  updateEmailSettings,
} from '../thunks/settings.thunks'
import type { TenantSettings } from '@/interfaces/tenant-settings.interface'

describe('emailSettingsSlice', () => {
  // Mirrors the tenant_settings column defaults.
  const initialState = {
    emailLogoId: null,
    useCustomEmailHeader: false,
    emailNotificationsEnabled: true,
    replyToEmail: null,
    emailAttachmentsEnabled: true,
    approvedLogos: [],
    approvedLogosLoading: false,
    saving: false,
  }

  const loadedState = {
    emailLogoId: 'logo-1',
    useCustomEmailHeader: true,
    emailNotificationsEnabled: false,
    replyToEmail: 'noreply',
    emailAttachmentsEnabled: false,
    approvedLogos: [],
    approvedLogosLoading: false,
    saving: false,
  }

  const tenantSettings: TenantSettings = {
    useCustomEmailHeader: true,
    id: 'settings-1',
    tenantId: 'tenant-1',
    alertEmail: 'alerts@example.com',
    defaultSenderEmail: 'noreply',
    emailLogoId: 'logo-1',
    emailNotificationsEnabled: false,
    replyToEmail: 'noreply',
    emailAttachmentsEnabled: false,
    smsNotificationsEnabled: false,
    includeTenantNameInSms: false,
    internationalSmsEnabled: true,
    createdAt: '2026-07-21T00:00:00.000Z',
    createdBy: 'user-1',
    updatedAt: '2026-07-21T00:00:00.000Z',
    updatedBy: 'user-1',
    isDeleted: false,
  }

  it('should have initial state', () => {
    const state = emailSettingsReducer(undefined, { type: 'unknown' })

    expect(state).toEqual(initialState)
  })

  describe('fetchSettings thunk (shared across settings slices)', () => {
    it('should reset to defaults while a load is in flight', () => {
      const state = emailSettingsReducer(
        { ...loadedState, error: 'a stale save error' },
        fetchSettings.pending('', undefined, {}),
      )

      expect(state.emailNotificationsEnabled).toBe(true)
      expect(state.emailLogoId).toBeNull()
      expect(state.useCustomEmailHeader).toBe(false)
      expect(state.replyToEmail).toBeNull()
      expect(state.emailAttachmentsEnabled).toBe(true)
      expect(state.error).toBeUndefined()
    })

    it('should take its own fields from the shared payload', () => {
      const state = emailSettingsReducer(
        initialState,
        fetchSettings.fulfilled(
          {
            ...tenantSettings,
            rateLimitPerMinute: { EMAIL: 750, SMS: 1000 },
            senderEmail: 'notify_noreply@notify.gov.bc.ca',
          },
          '',
          undefined,
        ),
      )

      expect(state.emailNotificationsEnabled).toBe(false)
      expect(state.emailLogoId).toBe('logo-1')
      expect(state.useCustomEmailHeader).toBe(true)
      expect(state.replyToEmail).toBe('noreply')
      expect(state.emailAttachmentsEnabled).toBe(false)
    })

    it('should fall back to the column defaults when no settings row exists yet', () => {
      const state = emailSettingsReducer(loadedState, fetchSettings.fulfilled(null, '', undefined))

      expect(state.emailNotificationsEnabled).toBe(true)
      expect(state.emailLogoId).toBeNull()
      expect(state.replyToEmail).toBeNull()
      expect(state.emailAttachmentsEnabled).toBe(true)
    })

    // Load errors are surfaced by Settings.tsx, which owns the page-level gate.
    it('should leave values and saving untouched when the shared fetch rejects', () => {
      const state = emailSettingsReducer(
        loadedState,
        fetchSettings.rejected(new Error(), '', undefined, 'Failed to load settings'),
      )

      expect(state).toEqual(loadedState)
    })
  })

  describe('updateEmailSettings thunk', () => {
    const payload = {
      emailLogoId: 'logo-1',
      emailNotificationsEnabled: false,
      replyToEmail: 'noreply',
      emailAttachmentsEnabled: false,
    }

    it('should handle pending state', () => {
      const state = emailSettingsReducer(initialState, updateEmailSettings.pending('', payload, {}))

      expect(state.saving).toBe(true)
      expect(state.error).toBeUndefined()
    })

    it('should handle fulfilled state', () => {
      const state = emailSettingsReducer(
        { ...initialState, saving: true },
        updateEmailSettings.fulfilled(tenantSettings, '', payload),
      )

      expect(state.emailNotificationsEnabled).toBe(false)
      expect(state.emailLogoId).toBe('logo-1')
      expect(state.replyToEmail).toBe('noreply')
      expect(state.emailAttachmentsEnabled).toBe(false)
      expect(state.saving).toBe(false)
    })

    it('should handle rejected state', () => {
      const error = 'Failed to update email settings'
      const state = emailSettingsReducer(
        { ...initialState, saving: true },
        updateEmailSettings.rejected(new Error(), '', payload, error),
      )

      expect(state.saving).toBe(false)
      expect(state.error).toBe(error)
    })
  })

  describe('fetchApprovedEmailLogos thunk', () => {
    const logos = [
      {
        id: 'logo-1',
        name: 'Primary',
        isDefault: false,
        imageUrl: 'https://gateway.example.test/logos/logo-1/image',
      },
    ]

    it('tracks loading and stores the approved logos', () => {
      const loadingState = emailSettingsReducer(
        initialState,
        fetchApprovedEmailLogos.pending('', undefined, {}),
      )
      const loadedLogosState = emailSettingsReducer(
        loadingState,
        fetchApprovedEmailLogos.fulfilled(logos, '', undefined),
      )

      expect(loadingState.approvedLogosLoading).toBe(true)
      expect(loadedLogosState.approvedLogosLoading).toBe(false)
      expect(loadedLogosState.approvedLogos).toEqual(logos)
    })

    it('clears the list and exposes a readable load error', () => {
      const state = emailSettingsReducer(
        { ...initialState, approvedLogos: logos, approvedLogosLoading: true },
        fetchApprovedEmailLogos.rejected(new Error(), '', undefined, 'Logo service unavailable'),
      )

      expect(state.approvedLogos).toEqual([])
      expect(state.approvedLogosLoading).toBe(false)
      expect(state.approvedLogosError).toBe('Logo service unavailable')
    })
  })
})
