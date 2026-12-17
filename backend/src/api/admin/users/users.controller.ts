import { Controller, Post, Get, UseGuards, Logger, Req } from '@nestjs/common'
import {
  ApiTags,
  ApiOperation,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiBearerAuth,
  ApiExcludeController,
} from '@nestjs/swagger'
import { UsersService } from './users.service'
import { UpsertUserDto } from './schemas/upsert-user.dto'
import { UpsertUserResponseDto, UserDirectoryEntryDto } from './schemas/user-response.dto'
import { AuthenticatedUserGuard } from '../../../common/guards/authenticated-user.guard'
import { NotifyFrontendRoleGuard } from '../../../common/guards/notify-frontend-role.guard'
import { Roles } from '../../../common/decorators/roles.decorator'
import { CstarRole } from '../../../enum/cstar-role.enum'
import { CstarApiClient } from '../../../services/cstar/cstar-api.client'
import type { Tenant } from '../tenants/entities/tenant.entity'
import type Express from 'express'

/**
 * UsersController
 *
 * Handles user account management.
 * Users are upserted on first login (from verified JWT claims), and the members of the
 * caller's selected tenant can be listed.
 *
 * Guards are per route: the upsert runs at login, before a tenant is selected, so it only
 * needs a signed-in Notify user (AuthenticatedUserGuard). The directory is tenant-scoped
 * (NotifyFrontendRoleGuard).
 */
@ApiTags('users')
// Not part of the service API; kept out of the published spec.
@ApiExcludeController()
@Controller({ path: 'frontend/users', version: '1' })
@ApiBearerAuth()
export class UsersController {
  private readonly logger = new Logger(UsersController.name)

  constructor(
    private readonly usersService: UsersService,
    private readonly cstarApiClient: CstarApiClient,
  ) {}

  /**
   * Upsert current user (on first login or profile update).
   *
   * Identity is taken from the verified JWT claims on the request, never from the request
   * body — a caller cannot create or overwrite a record for an identity other than their
   * own. See SEC-6 in docs/security-findings-jira.md.
   *
   * POST /api/v1/frontend/users/me
   */
  @Post('me')
  @UseGuards(AuthenticatedUserGuard)
  @ApiOperation({
    summary: 'Upsert current user',
    description:
      'Creates or updates the authenticated user record from verified JWT claims. Called on login or profile refresh.',
  })
  @ApiCreatedResponse({
    description: 'User created or updated',
    type: UpsertUserResponseDto,
  })
  async upsertCurrentUser(@Req() req: Express.Request) {
    const claims = (req as any).user ?? {}
    const dto = this.userFromClaims(claims)
    const createdBy = claims.idir_username || claims.sub || 'system'

    try {
      const result = await this.usersService.upsertUser(dto, createdBy)
      this.logger.debug(`Upsert successful for externalId ${dto.id}`)
      return result
    } catch (error) {
      this.logger.error(`Upsert failed:`, error instanceof Error ? error.message : 'Unknown error')
      throw error
    }
  }

  /**
   * Get the members of the caller's selected tenant from CSTAR.
   *
   * The tenant comes from NotifyFrontendRoleGuard, not the raw header: CSTAR won't stop a
   * caller listing another tenant's members, so the guard's membership check must.
   *
   * GET /api/v1/frontend/users
   */
  @Get()
  @UseGuards(NotifyFrontendRoleGuard)
  @Roles(
    CstarRole.NOTIFY_VIEWER,
    CstarRole.NOTIFY_TEMPLATE_EDITOR,
    CstarRole.NOTIFY_OPERATIONS_ADMIN,
  )
  @ApiOperation({
    summary: "Get the selected tenant's members",
    description:
      'Returns a minimal directory (external id, display name) of the members of the tenant in x-tenant-id, from CSTAR.',
  })
  @ApiOkResponse({
    description: 'Tenant member directory',
    type: [UserDirectoryEntryDto],
  })
  async getAllUsers(
    @Req() req: Express.Request,
  ): Promise<{ users: UserDirectoryEntryDto[]; count: number }> {
    const tenant = (req as any).tenant as Tenant
    const members = await this.cstarApiClient.getTenantUsers(
      tenant.externalId,
      req.headers.authorization,
    )

    const users = members.map(({ ssoUser }) => ({
      externalId: ssoUser.ssoUserId,
      displayName: ssoUser.displayName,
    }))
    return {
      users,
      count: users.length,
    }
  }

  /**
   * Map verified Keycloak/IDIR JWT claims to the upsert shape. Mirrors the frontend's own
   * claim mapping so the stored record matches what the signed-in user sees.
   */
  private userFromClaims(claims: Record<string, any>): UpsertUserDto {
    return {
      id: claims.idir_user_guid || claims.sub,
      email: claims.email,
      displayName: claims.display_name || claims.name || '',
      username: claims.idir_username,
      givenName: claims.given_name,
      familyName: claims.family_name,
    }
  }
}
