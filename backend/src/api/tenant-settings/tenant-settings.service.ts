import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { EmailLogoService } from '../email-logo/email-logo.service'
import { TenantSettings } from './entities/tenant-settings.entity'
import { UpdateEmailSettingsDto } from './schemas/update-email-settings.dto'
import { UpdateSmsSettingsDto } from './schemas/update-sms-settings.dto'
import { UpdateTenantSettingsDto } from './schemas/update-tenant-settings.dto'

@Injectable()
export class TenantSettingsService {
  private readonly logger = new Logger(TenantSettingsService.name)

  constructor(
    @InjectRepository(TenantSettings)
    private readonly tenantSettingsRepository: Repository<TenantSettings>,
    private readonly emailLogoService: EmailLogoService,
    private readonly configService: ConfigService,
  ) {}

  async findByTenantId(tenantId: string): Promise<TenantSettings | null> {
    return this.tenantSettingsRepository.findOne({ where: { tenantId } })
  }

  /**
   * The address every email is sent from (DEFAULT_EMAIL_FROM). One address for the whole service:
   * tenants choose only where replies go (getReplyToAddress), never the sender.
   */
  getSenderAddress(): string {
    return (
      this.configService.get<string>('defaults.email.from') ?? 'notify_noreply@notify.gov.bc.ca'
    )
  }

  /**
   * Where replies to this tenant's email go, or null for the sender itself. `reply_to_email`
   * holds only the local part - the Settings tab appends the domain when it shows the field.
   */
  async getReplyToAddress(tenantId: string): Promise<string | null> {
    const settings = await this.findByTenantId(tenantId)
    const localPart = settings?.replyToEmail?.trim()
    if (!localPart) {
      return null
    }

    const domain = this.configService.get<string>('events.senderEmailDomain') || 'gov.bc.ca'
    return `${localPart}@${domain}`
  }

  /**
   * The name this tenant's SMS starts with, or null when its "Include tenant name in SMS" setting
   * is off. On when the tenant has no settings row yet, matching the column's default.
   */
  async getSmsSenderName(tenantId: string): Promise<string | null> {
    const rows: Array<{ name: string; include: boolean }> =
      await this.tenantSettingsRepository.query(
        `SELECT t.name, COALESCE(ts.include_tenant_name_in_sms, TRUE) AS include
         FROM notify.tenant t
         LEFT JOIN notify.tenant_settings ts ON ts.tenant_id = t.id AND NOT ts.is_deleted
        WHERE t.id = $1`,
        [tenantId],
      )
    const row = rows[0]
    return row?.include ? row.name.trim() || null : null
  }

  async upsert(
    tenantId: string,
    dto: UpdateTenantSettingsDto,
    updatedBy?: string,
  ): Promise<TenantSettings> {
    try {
      const existing = await this.findByTenantId(tenantId)

      if (existing) {
        existing.alertEmail = dto.alertEmail
        existing.defaultSenderEmail = dto.defaultSenderEmail ?? existing.defaultSenderEmail
        existing.updatedBy = updatedBy ?? existing.updatedBy

        const savedSettings = await this.tenantSettingsRepository.save(existing)
        this.logger.debug(`Updated tenant settings for tenant: ${tenantId}`)
        return savedSettings
      }

      const settings = this.tenantSettingsRepository.create({
        tenantId,
        alertEmail: dto.alertEmail,
        defaultSenderEmail: dto.defaultSenderEmail ?? null,
        createdBy: updatedBy ?? null,
      })

      const savedSettings = await this.tenantSettingsRepository.save(settings)
      this.logger.debug(`Created tenant settings for tenant: ${tenantId}`)
      return savedSettings
    } catch (error) {
      this.logger.error(`Error upserting tenant settings for tenant ${tenantId}: ${error}`)
      throw error
    }
  }

  async upsertEmailSettings(
    tenantId: string,
    dto: UpdateEmailSettingsDto,
    updatedBy?: string,
  ): Promise<TenantSettings> {
    try {
      const emailLogoId = dto.emailLogoId ?? (await this.emailLogoService.getDefault()).id
      if (dto.emailLogoId !== null) {
        const approvedLogo = await this.emailLogoService.findByIdIfApproved(dto.emailLogoId)
        if (!approvedLogo) {
          throw new BadRequestException(
            'emailLogoId must reference an approved, non-deleted email logo',
          )
        }
      }

      const existing = await this.findByTenantId(tenantId)

      if (existing) {
        existing.useCustomEmailHeader =
          dto.useCustomEmailHeader ?? existing.useCustomEmailHeader ?? false
        existing.emailLogoId = emailLogoId
        existing.emailNotificationsEnabled = dto.emailNotificationsEnabled
        existing.replyToEmail = dto.replyToEmail
        existing.emailAttachmentsEnabled = dto.emailAttachmentsEnabled
        existing.updatedBy = updatedBy ?? existing.updatedBy

        const savedSettings = await this.tenantSettingsRepository.save(existing)
        this.logger.debug(`Updated email settings for tenant: ${tenantId}`)
        return savedSettings
      }

      const settings = this.tenantSettingsRepository.create({
        tenantId,
        emailLogoId,
        useCustomEmailHeader: dto.useCustomEmailHeader ?? false,
        emailNotificationsEnabled: dto.emailNotificationsEnabled,
        replyToEmail: dto.replyToEmail,
        emailAttachmentsEnabled: dto.emailAttachmentsEnabled,
        createdBy: updatedBy ?? null,
      })

      const savedSettings = await this.tenantSettingsRepository.save(settings)
      this.logger.debug(`Created email settings for tenant: ${tenantId}`)
      return savedSettings
    } catch (error) {
      this.logger.error(`Error upserting email settings for tenant ${tenantId}: ${error}`)
      throw error
    }
  }

  async upsertSmsSettings(
    tenantId: string,
    dto: UpdateSmsSettingsDto,
    updatedBy?: string,
  ): Promise<TenantSettings> {
    try {
      const existing = await this.findByTenantId(tenantId)

      if (existing) {
        existing.smsNotificationsEnabled = dto.smsNotificationsEnabled
        existing.includeTenantNameInSms = dto.includeTenantNameInSms
        existing.internationalSmsEnabled = dto.internationalSmsEnabled
        existing.updatedBy = updatedBy ?? existing.updatedBy

        const savedSettings = await this.tenantSettingsRepository.save(existing)
        this.logger.debug(`Updated SMS settings for tenant: ${tenantId}`)
        return savedSettings
      }

      const settings = this.tenantSettingsRepository.create({
        tenantId,
        smsNotificationsEnabled: dto.smsNotificationsEnabled,
        includeTenantNameInSms: dto.includeTenantNameInSms,
        internationalSmsEnabled: dto.internationalSmsEnabled,
        createdBy: updatedBy ?? null,
      })

      const savedSettings = await this.tenantSettingsRepository.save(settings)
      this.logger.debug(`Created SMS settings for tenant: ${tenantId}`)
      return savedSettings
    } catch (error) {
      this.logger.error(`Error upserting SMS settings for tenant ${tenantId}: ${error}`)
      throw error
    }
  }
}
