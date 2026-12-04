import { Body, Controller, Get, Patch, Req, Request, UseGuards, Version } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiExcludeController,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { Roles } from '../../common/decorators/roles.decorator'
import { NotifyFrontendRoleGuard } from '../../common/guards/notify-frontend-role.guard'
import { CstarRole } from '../../enum/cstar-role.enum'
import type { Tenant } from '../admin/tenants/entities/tenant.entity'
import { TenantTutorialDto, UpdateTenantTutorialDto } from './schemas/tenant-tutorial.dto'
import type { TutorialFlag } from './schemas/tenant-tutorial.dto'
import { TenantTutorialService } from './tenant-tutorial.service'

/**
 * The Homepage setup checklist, shared by everyone in the tenant.
 *
 * Viewers are not shown the checklist, so only roles that can act on its steps may use it.
 */
@ApiTags('tutorial')
// Not part of the service API; kept out of the published spec.
@ApiExcludeController()
@Controller('frontend/tutorial')
@UseGuards(NotifyFrontendRoleGuard)
@ApiBearerAuth()
export class TenantTutorialController {
  constructor(private readonly tenantTutorialService: TenantTutorialService) {}

  @Version('1')
  @Get()
  @Roles(CstarRole.NOTIFY_TEMPLATE_EDITOR, CstarRole.NOTIFY_OPERATIONS_ADMIN)
  @ApiOperation({ summary: "Get the authenticated tenant's setup checklist progress" })
  @ApiOkResponse({ type: TenantTutorialDto })
  getTutorial(@Req() req: Request): Promise<TenantTutorialDto> {
    const tenant = (req as any).tenant as Tenant
    return this.tenantTutorialService.get(tenant.id)
  }

  @Version('1')
  @Patch()
  @Roles(CstarRole.NOTIFY_TEMPLATE_EDITOR, CstarRole.NOTIFY_OPERATIONS_ADMIN)
  @ApiOperation({ summary: 'Mark setup checklist steps complete, or dismiss the checklist' })
  @ApiOkResponse({ type: TenantTutorialDto })
  updateTutorial(
    @Req() req: Request,
    @Body() dto: UpdateTenantTutorialDto,
  ): Promise<TenantTutorialDto> {
    const tenant = (req as any).tenant as Tenant
    const userGuid = (req as any).userGuid as string | undefined
    const flags = Object.keys(dto).filter(
      (key) => dto[key as TutorialFlag] === true,
    ) as TutorialFlag[]
    return this.tenantTutorialService.markComplete(tenant.id, flags, userGuid)
  }
}
