import { Test, TestingModule } from '@nestjs/testing'
import { ConfigService } from '@nestjs/config'
import { BadRequestException } from '@nestjs/common'
import { getRepositoryToken } from '@nestjs/typeorm'
import { vi } from 'vitest'
import { TenantSettingsService } from './tenant-settings.service'
import { TenantSettings } from './entities/tenant-settings.entity'
import { EmailLogoService } from '../email-logo/email-logo.service'

describe('TenantSettingsService', () => {
  let service: TenantSettingsService

  const mockTenantSettings: TenantSettings = {
    id: 'settings-uuid-1',
    tenantId: 'tenant-uuid-1',
    alertEmail: 'alerts@example.com',
    emailLogoId: null,
    defaultSenderEmail: 'noreply',
    emailNotificationsEnabled: true,
    replyToEmail: null,
    useCustomEmailHeader: false,
    customEmailHeaderTitle: null,
    emailAttachmentsEnabled: true,
    smsNotificationsEnabled: true,
    includeTenantNameInSms: true,
    internationalSmsEnabled: false,
    createdAt: new Date(),
    createdBy: 'creator-guid',
    updatedAt: new Date(),
    updatedBy: 'previous-updater-guid',
    isDeleted: false,
  }

  const mockRepository = {
    query: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
  }
  const mockEmailLogoService = {
    getDefault: vi.fn().mockResolvedValue({ id: 'default-logo' }),
    findByIdIfApproved: vi.fn().mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
    }),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantSettingsService,
        {
          provide: getRepositoryToken(TenantSettings),
          useValue: mockRepository,
        },
        {
          provide: EmailLogoService,
          useValue: mockEmailLogoService,
        },
        {
          // Supplies the domain appended to the stored local part of a sender address.
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              ({
                'events.senderEmailDomain': 'gov.bc.ca',
                'defaults.email.from': 'notify_noreply@notify.gov.bc.ca',
              })[key],
          },
        },
      ],
    }).compile()

    service = module.get<TenantSettingsService>(TenantSettingsService)
    vi.clearAllMocks()
  })

  describe('findByTenantId', () => {
    it('should return tenant settings when they exist', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenantSettings)

      const result = await service.findByTenantId('tenant-uuid-1')

      expect(result).toEqual(mockTenantSettings)
      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { tenantId: 'tenant-uuid-1' },
      })
    })

    it('should return null when tenant settings do not exist', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      const result = await service.findByTenantId('tenant-uuid-1')

      expect(result).toBeNull()
    })
  })

  describe('getReplyToAddress', () => {
    it('appends the domain to the stored local part', async () => {
      mockRepository.findOne.mockResolvedValue({ ...mockTenantSettings, replyToEmail: 'permits' })

      await expect(service.getReplyToAddress('tenant-uuid-1')).resolves.toBe('permits@gov.bc.ca')
    })

    it('ignores the tenant sender, which no longer sets anything', async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockTenantSettings,
        defaultSenderEmail: 'permits',
        replyToEmail: null,
      })

      await expect(service.getReplyToAddress('tenant-uuid-1')).resolves.toBeNull()
    })

    it('returns null when the stored value is blank', async () => {
      mockRepository.findOne.mockResolvedValue({ ...mockTenantSettings, replyToEmail: '  ' })

      await expect(service.getReplyToAddress('tenant-uuid-1')).resolves.toBeNull()
    })

    it('returns null when the tenant has no settings row at all', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      await expect(service.getReplyToAddress('tenant-uuid-1')).resolves.toBeNull()
    })
  })

  describe('getSmsSenderName', () => {
    it.each([
      ['the setting is on', [{ name: 'Parks Booking', include: true }], 'Parks Booking'],
      ['the setting is off', [{ name: 'Parks Booking', include: false }], null],
      ['the tenant does not exist', [], null],
      ['the name is blank', [{ name: '  ', include: true }], null],
    ])('when %s', async (_, rows, expected) => {
      mockRepository.query.mockResolvedValue(rows)

      await expect(service.getSmsSenderName('tenant-uuid-1')).resolves.toBe(expected)
      expect(mockRepository.query).toHaveBeenCalledWith(
        expect.stringContaining('COALESCE(ts.include_tenant_name_in_sms, TRUE)'),
        ['tenant-uuid-1'],
      )
    })
  })

  describe('getSenderAddress', () => {
    it('is the service-wide address, whatever the tenant has stored', () => {
      expect(service.getSenderAddress()).toBe('notify_noreply@notify.gov.bc.ca')
      expect(mockRepository.findOne).not.toHaveBeenCalled()
    })
  })

  describe('upsert', () => {
    it('should create tenant settings with createdBy when none exist', async () => {
      const createdSettings = {
        ...mockTenantSettings,
        alertEmail: 'new-alerts@example.com',
        createdBy: 'updater-guid',
      }
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(createdSettings)
      mockRepository.save.mockResolvedValue(createdSettings)

      const result = await service.upsert(
        'tenant-uuid-1',
        { alertEmail: 'new-alerts@example.com', defaultSenderEmail: 'noreply' },
        'updater-guid',
      )

      expect(mockRepository.create).toHaveBeenCalledWith({
        tenantId: 'tenant-uuid-1',
        alertEmail: 'new-alerts@example.com',
        defaultSenderEmail: 'noreply',
        createdBy: 'updater-guid',
      })
      expect(mockRepository.save).toHaveBeenCalledWith(createdSettings)
      expect(result).toEqual(createdSettings)
    })

    it('should update alertEmail and updatedBy when settings exist', async () => {
      const existingSettings = { ...mockTenantSettings }
      const savedSettings = {
        ...existingSettings,
        alertEmail: 'updated-alerts@example.com',
        updatedBy: 'updater-guid',
      }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(savedSettings)

      const result = await service.upsert(
        'tenant-uuid-1',
        { alertEmail: 'updated-alerts@example.com', defaultSenderEmail: 'noreply' },
        'updater-guid',
      )

      expect(existingSettings.alertEmail).toBe('updated-alerts@example.com')
      expect(existingSettings.updatedBy).toBe('updater-guid')
      expect(mockRepository.save).toHaveBeenCalledWith(existingSettings)
      expect(result).toEqual(savedSettings)
    })

    it('keeps the stored sender when a save leaves it out', async () => {
      const existingSettings = { ...mockTenantSettings, defaultSenderEmail: 'permits' }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(existingSettings)

      await service.upsert('tenant-uuid-1', { alertEmail: 'a@example.com' }, 'updater-guid')

      expect(existingSettings.defaultSenderEmail).toBe('permits')
    })

    it('should clear alertEmail when it is set to null', async () => {
      const existingSettings = { ...mockTenantSettings }
      const savedSettings = { ...existingSettings, alertEmail: null, updatedBy: 'updater-guid' }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(savedSettings)

      const result = await service.upsert(
        'tenant-uuid-1',
        { alertEmail: null, defaultSenderEmail: 'noreply' },
        'updater-guid',
      )

      expect(existingSettings.alertEmail).toBeNull()
      expect(existingSettings.updatedBy).toBe('updater-guid')
      expect(mockRepository.save).toHaveBeenCalledWith(existingSettings)
      expect(result).toEqual(savedSettings)
    })

    it('should preserve existing updatedBy when updatedBy is omitted', async () => {
      const existingSettings = { ...mockTenantSettings }
      const savedSettings = { ...existingSettings, alertEmail: 'updated-alerts@example.com' }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(savedSettings)

      const result = await service.upsert('tenant-uuid-1', {
        alertEmail: 'updated-alerts@example.com',
        defaultSenderEmail: 'noreply',
      })

      expect(existingSettings.alertEmail).toBe('updated-alerts@example.com')
      expect(existingSettings.updatedBy).toBe('previous-updater-guid')
      expect(mockRepository.save).toHaveBeenCalledWith(existingSettings)
      expect(result).toEqual(savedSettings)
    })
  })

  describe('upsertEmailSettings', () => {
    const emailDto = {
      emailLogoId: '11111111-1111-4111-8111-111111111111',
      emailNotificationsEnabled: false,
      replyToEmail: 'noreply',
      emailAttachmentsEnabled: false,
    }

    it('should create settings with only the email fields when none exist', async () => {
      const createdSettings = { ...mockTenantSettings, ...emailDto, createdBy: 'updater-guid' }
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(createdSettings)
      mockRepository.save.mockResolvedValue(createdSettings)

      const result = await service.upsertEmailSettings('tenant-uuid-1', emailDto, 'updater-guid')

      expect(mockRepository.create).toHaveBeenCalledWith({
        tenantId: 'tenant-uuid-1',
        ...emailDto,
        useCustomEmailHeader: false,
        createdBy: 'updater-guid',
      })
      expect(mockRepository.save).toHaveBeenCalledWith(createdSettings)
      expect(result).toEqual(createdSettings)
    })

    it('saves header mode and preserves it when an older client omits the field', async () => {
      const existing = { ...mockTenantSettings, useCustomEmailHeader: false }
      mockRepository.findOne.mockResolvedValue(existing)
      mockRepository.save.mockResolvedValue(existing)
      await service.upsertEmailSettings('tenant-uuid-1', {
        ...emailDto,
        useCustomEmailHeader: true,
      })
      expect(existing.useCustomEmailHeader).toBe(true)
      await service.upsertEmailSettings('tenant-uuid-1', emailDto)
      expect(existing.useCustomEmailHeader).toBe(true)
      await service.upsertEmailSettings('tenant-uuid-1', {
        ...emailDto,
        useCustomEmailHeader: false,
      })
      expect(existing.useCustomEmailHeader).toBe(false)
    })

    it('should update the email fields and updatedBy when settings exist', async () => {
      const existingSettings = { ...mockTenantSettings }
      const savedSettings = { ...existingSettings, ...emailDto, updatedBy: 'updater-guid' }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(savedSettings)

      const result = await service.upsertEmailSettings('tenant-uuid-1', emailDto, 'updater-guid')

      expect(existingSettings.emailNotificationsEnabled).toBe(false)
      expect(existingSettings.emailLogoId).toBe(emailDto.emailLogoId)
      expect(existingSettings.replyToEmail).toBe('noreply')
      expect(existingSettings.emailAttachmentsEnabled).toBe(false)
      expect(existingSettings.updatedBy).toBe('updater-guid')
      expect(mockRepository.save).toHaveBeenCalledWith(existingSettings)
      expect(result).toEqual(savedSettings)
    })

    it('should clear replyToEmail when it is set to null', async () => {
      const existingSettings = { ...mockTenantSettings }
      const dto = { ...emailDto, replyToEmail: null }
      const savedSettings = { ...existingSettings, ...dto, updatedBy: 'updater-guid' }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(savedSettings)

      const result = await service.upsertEmailSettings('tenant-uuid-1', dto, 'updater-guid')

      expect(existingSettings.replyToEmail).toBeNull()
      expect(mockRepository.save).toHaveBeenCalledWith(existingSettings)
      expect(result).toEqual(savedSettings)
    })

    it('should use the default logo when a legacy client sends null', async () => {
      const existingSettings = { ...mockTenantSettings, emailLogoId: emailDto.emailLogoId }
      const dto = { ...emailDto, emailLogoId: null }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(existingSettings)

      await service.upsertEmailSettings('tenant-uuid-1', dto, 'updater-guid')

      expect(existingSettings.emailLogoId).toBe('default-logo')
      expect(mockEmailLogoService.findByIdIfApproved).not.toHaveBeenCalled()
    })

    it('should reject an emailLogoId that is not approved', async () => {
      mockEmailLogoService.findByIdIfApproved.mockResolvedValueOnce(null)

      await expect(
        service.upsertEmailSettings('tenant-uuid-1', emailDto, 'updater-guid'),
      ).rejects.toThrow(BadRequestException)

      expect(mockRepository.findOne).not.toHaveBeenCalled()
      expect(mockRepository.save).not.toHaveBeenCalled()
    })

    it('should leave the tenant tab fields untouched', async () => {
      const existingSettings = { ...mockTenantSettings }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(existingSettings)

      await service.upsertEmailSettings('tenant-uuid-1', emailDto, 'updater-guid')

      expect(existingSettings.alertEmail).toBe('alerts@example.com')
      expect(existingSettings.defaultSenderEmail).toBe('noreply')
    })

    it('should preserve existing updatedBy when updatedBy is omitted', async () => {
      const existingSettings = { ...mockTenantSettings }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(existingSettings)

      await service.upsertEmailSettings('tenant-uuid-1', emailDto)

      expect(existingSettings.updatedBy).toBe('previous-updater-guid')
    })
  })

  describe('upsertSmsSettings', () => {
    const smsDto = {
      smsNotificationsEnabled: false,
      includeTenantNameInSms: false,
      internationalSmsEnabled: true,
    }

    it('should create settings with only the SMS fields when none exist', async () => {
      const createdSettings = { ...mockTenantSettings, ...smsDto, createdBy: 'updater-guid' }
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(createdSettings)
      mockRepository.save.mockResolvedValue(createdSettings)

      const result = await service.upsertSmsSettings('tenant-uuid-1', smsDto, 'updater-guid')

      expect(mockRepository.create).toHaveBeenCalledWith({
        tenantId: 'tenant-uuid-1',
        ...smsDto,
        createdBy: 'updater-guid',
      })
      expect(mockRepository.save).toHaveBeenCalledWith(createdSettings)
      expect(result).toEqual(createdSettings)
    })

    it('should update the SMS fields and updatedBy when settings exist', async () => {
      const existingSettings = { ...mockTenantSettings }
      const savedSettings = { ...existingSettings, ...smsDto, updatedBy: 'updater-guid' }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(savedSettings)

      const result = await service.upsertSmsSettings('tenant-uuid-1', smsDto, 'updater-guid')

      expect(existingSettings.smsNotificationsEnabled).toBe(false)
      expect(existingSettings.includeTenantNameInSms).toBe(false)
      expect(existingSettings.internationalSmsEnabled).toBe(true)
      expect(existingSettings.updatedBy).toBe('updater-guid')
      expect(mockRepository.save).toHaveBeenCalledWith(existingSettings)
      expect(result).toEqual(savedSettings)
    })

    it('should leave the tenant tab fields untouched', async () => {
      const existingSettings = { ...mockTenantSettings }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(existingSettings)

      await service.upsertSmsSettings('tenant-uuid-1', smsDto, 'updater-guid')

      expect(existingSettings.alertEmail).toBe('alerts@example.com')
      expect(existingSettings.defaultSenderEmail).toBe('noreply')
    })

    it('should preserve existing updatedBy when updatedBy is omitted', async () => {
      const existingSettings = { ...mockTenantSettings }
      mockRepository.findOne.mockResolvedValue(existingSettings)
      mockRepository.save.mockResolvedValue(existingSettings)

      await service.upsertSmsSettings('tenant-uuid-1', smsDto)

      expect(existingSettings.updatedBy).toBe('previous-updater-guid')
    })
  })
})
