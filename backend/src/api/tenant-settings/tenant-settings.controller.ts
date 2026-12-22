import { Body, Controller, Get, Patch, Req, Request, UseGuards, Version } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiExcludeController,
} from '@nestjs/swagger'
import { Roles } from '../../common/decorators/roles.decorator'
import { NotifyFrontendRoleGuard } from '../../common/guards/notify-frontend-role.guard'
import { CstarRole } from '../../enum/cstar-role.enum'
import type { Tenant } from '../admin/tenants/entities/tenant.entity'
import { EmailLogoService } from '../email-logo/email-logo.service'
import { ApprovedEmailLogoDto } from '../email-logo/schemas/approved-email-logo.dto'
import { TenantTutorialService } from '../tenant-tutorial/tenant-tutorial.service'
import { TenantSettings } from './entities/tenant-settings.entity'
import { UpdateEmailSettingsDto } from './schemas/update-email-settings.dto'
import { UpdateSmsSettingsDto } from './schemas/update-sms-settings.dto'
import { UpdateTenantSettingsDto } from './schemas/update-tenant-settings.dto'
import { SenderAddressDto } from './schemas/sender-address.dto'
import { TenantSettingsService } from './tenant-settings.service'

@ApiTags('tenant-settings')
// Not part of the service API; kept out of the published spec.
@ApiExcludeController()
@Controller('frontend/tenant-settings')
@UseGuards(NotifyFrontendRoleGuard)
@ApiBearerAuth()
export class TenantSettingsController {
  constructor(
    private readonly tenantSettingsService: TenantSettingsService,
    private readonly emailLogoService: EmailLogoService,
    private readonly tenantTutorialService: TenantTutorialService,
  ) {}

  @Version('1')
  @Get()
  @Roles(
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  )
  @ApiOperation({ summary: 'Get all settings for the authenticated tenant' })
  @ApiOkResponse({ type: TenantSettings })
  getSettings(@Req() req: Request): Promise<TenantSettings | null> {
    const tenant = (req as any).tenant as Tenant
    return this.tenantSettingsService.findByTenantId(tenant.id)
  }

  @Version('1')
  @Get('sender')
  @Roles(
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  )
  @ApiOperation({ summary: 'Get the address every email is sent from' })
  @ApiOkResponse({ type: SenderAddressDto })
  getSender(): SenderAddressDto {
    return { senderEmail: this.tenantSettingsService.getSenderAddress() }
  }

  @Version('1')
  @Get('email-logos')
  @Roles(
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  )
  @ApiOperation({ summary: 'List approved email logos available to the tenant' })
  @ApiOkResponse({ isArray: true, type: ApprovedEmailLogoDto })
  async getApprovedEmailLogos(): Promise<ApprovedEmailLogoDto[]> {
    const logos = await this.emailLogoService.findApproved()

    return logos.map(({ id, name, isDefault, displayTitle }) => ({
      id,
      name,
      isDefault,
      displayTitle,
      imageUrl: this.emailLogoService.buildPublicImageUrl(id),
    }))
  }

  // Saving any tab completes the Homepage checklist's "Set up your tenant" step.
  // Tenant tab update
  @Version('1')
  @Patch('tenant')
  @Roles(CstarRole.NOTIFY_OPERATIONS_ADMIN)
  @ApiOperation({ summary: 'Update tenant settings for the authenticated tenant' })
  @ApiOkResponse({ type: TenantSettings })
  async updateTenantSettings(
    @Req() req: Request,
    @Body() dto: UpdateTenantSettingsDto,
  ): Promise<TenantSettings> {
    const tenant = (req as any).tenant as Tenant
    const userGuid = (req as any).userGuid as string | undefined
    const settings = await this.tenantSettingsService.upsert(tenant.id, dto, userGuid)
    await this.tenantTutorialService.recordStep(tenant.id, 'tenantSettingsSaved', userGuid)
    return settings
  }

  // Email tab update
  @Version('1')
  @Patch('email')
  @Roles(CstarRole.NOTIFY_OPERATIONS_ADMIN)
  @ApiOperation({ summary: 'Update email settings for the authenticated tenant' })
  @ApiOkResponse({ type: TenantSettings })
  async updateEmailSettings(
    @Req() req: Request,
    @Body() dto: UpdateEmailSettingsDto,
  ): Promise<TenantSettings> {
    const tenant = (req as any).tenant as Tenant
    const userGuid = (req as any).userGuid as string | undefined
    const settings = await this.tenantSettingsService.upsertEmailSettings(tenant.id, dto, userGuid)
    await this.tenantTutorialService.recordStep(tenant.id, 'tenantSettingsSaved', userGuid)
    return settings
  }

  // SMS tab update
  @Version('1')
  @Patch('sms')
  @Roles(CstarRole.NOTIFY_OPERATIONS_ADMIN)
  @ApiOperation({ summary: 'Update SMS settings for the authenticated tenant' })
  @ApiOkResponse({ type: TenantSettings })
  async updateSmsSettings(
    @Req() req: Request,
    @Body() dto: UpdateSmsSettingsDto,
  ): Promise<TenantSettings> {
    const tenant = (req as any).tenant as Tenant
    const userGuid = (req as any).userGuid as string | undefined
    const settings = await this.tenantSettingsService.upsertSmsSettings(tenant.id, dto, userGuid)
    await this.tenantTutorialService.recordStep(tenant.id, 'tenantSettingsSaved', userGuid)
    return settings
  }
}
