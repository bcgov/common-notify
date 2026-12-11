import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Req,
  Request,
  UseGuards,
  Version,
} from '@nestjs/common'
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

/** The roles that are shown each flag's step, and so may set it */
const FLAG_ROLES: Record<TutorialFlag, CstarRole[]> = {
  getStartedVisited: [
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  ],
  tenantSettingsVisited: [CstarRole.NOTIFY_OPERATIONS_ADMIN],
  templateCreated: [CstarRole.NOTIFY_TEMPLATE_EDITOR, CstarRole.NOTIFY_OPERATIONS_ADMIN],
  eventCreated: [CstarRole.NOTIFY_TEMPLATE_EDITOR, CstarRole.NOTIFY_OPERATIONS_ADMIN],
  dismissed: [
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  ],
}

/**
 * The Homepage setup checklist, shared by everyone in the tenant. Each role is shown only the
 * steps it can act on (see FLAG_ROLES), and may only mark those complete.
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
  @Roles(
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  )
  @ApiOperation({ summary: "Get the authenticated tenant's setup checklist progress" })
  @ApiOkResponse({ type: TenantTutorialDto })
  getTutorial(@Req() req: Request): Promise<TenantTutorialDto> {
    const tenant = (req as any).tenant as Tenant
    return this.tenantTutorialService.get(tenant.id)
  }

  @Version('1')
  @Patch()
  @Roles(
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  )
  @ApiOperation({ summary: 'Mark setup checklist steps complete, or dismiss the checklist' })
  @ApiOkResponse({ type: TenantTutorialDto })
  async updateTutorial(
    @Req() req: Request,
    @Body() dto: UpdateTenantTutorialDto,
  ): Promise<TenantTutorialDto> {
    const tenant = (req as any).tenant as Tenant
    const userGuid = (req as any).userGuid as string | undefined
    const flags = Object.keys(dto).filter(
      (key) => dto[key as TutorialFlag] === true,
    ) as TutorialFlag[]
    // NotifyFrontendRoleGuard attaches the user's CSTAR roles for the selected tenant
    const roles = ((req as any).cstarRoles ?? []) as string[]
    const notAllowed = flags.filter(
      (flag) => !FLAG_ROLES[flag].some((role) => roles.includes(role)),
    )
    if (notAllowed.length > 0) {
      throw new ForbiddenException(`Your role cannot complete: ${notAllowed.join(', ')}`)
    }
    return this.tenantTutorialService.markComplete(tenant.id, flags, userGuid)
  }
}
