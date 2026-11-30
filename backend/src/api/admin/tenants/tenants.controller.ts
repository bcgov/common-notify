import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  HttpCode,
  HttpException,
  UseGuards,
  Query,
} from '@nestjs/common'
import {
  ApiTags,
  ApiOperation,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiBearerAuth,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiExcludeController,
} from '@nestjs/swagger'
import { TenantsService } from './tenants.service'
import { CreateTenantDto } from './schemas/create-tenant.dto'
import { TenantDto } from './schemas/tenant.dto'
import { NotifyAdminGuard } from '../../../common/guards/notify-admin.guard'
import { Roles } from '../../../common/decorators/roles.decorator'
import { SsoRole as SsoRoleEnum } from '../../../enum/sso-role.enum'

// Tenant administration, not part of the service API; kept out of the published spec.
@ApiExcludeController()
@ApiTags('tenants')
@Controller({ path: 'admin/tenants', version: '1' })
@UseGuards(NotifyAdminGuard)
@ApiBearerAuth()
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  /**
   * Create a new tenant
   * This endpoint:
   * 1. Creates a consumer in Kong
   * 2. Generates an API key in Kong
   * 3. Stores tenant metadata in the database
   *
   * Requires a valid JWT Bearer token from Keycloak's APS realm.
   * The API key is returned ONCE and must be stored by the caller.
   */
  @Post()
  @Roles(SsoRoleEnum.NOTIFY_ADMIN)
  @ApiOperation({
    summary: 'Create a new tenant',
    description: 'Creates a new tenant. Requires JWT authentication.',
  })
  @ApiCreatedResponse({
    type: TenantDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid or missing JWT Bearer token',
  })
  async create(@Body() createTenantDto: CreateTenantDto) {
    try {
      return await this.tenantsService.create(createTenantDto)
    } catch (error) {
      throw new HttpException(error.message, 400)
    }
  }
  /**
   * List all tenants
   * Requires NOTIFY_ADMIN role
   */
  @Get()
  @Roles(SsoRoleEnum.NOTIFY_ADMIN)
  @ApiOperation({
    summary: 'Get all tenants',
    description: 'Returns all tenants in the notify database. Requires NOTIFY_ADMIN role.',
  })
  @ApiOkResponse({
    isArray: true,
    type: TenantDto,
  })
  @ApiForbiddenResponse({
    description: 'User does not have NOTIFY_ADMIN role',
  })
  async findAll() {
    return this.tenantsService.findAll()
  }

  /**
   * Get a specific tenant
   */
  @Get('options')
  @Roles(SsoRoleEnum.NOTIFY_ADMIN)
  searchOptions(@Query('search') search = '') {
    return this.tenantsService.searchOptions(search)
  }

  @Get(':id')
  @Roles(SsoRoleEnum.NOTIFY_ADMIN)
  @ApiOperation({
    summary: 'Get a tenant by ID',
  })
  @ApiOkResponse({
    type: TenantDto,
  })
  async findOne(@Param('id') id: string) {
    const tenant = await this.tenantsService.findOne(id)
    if (!tenant) {
      throw new HttpException('Tenant not found', 404)
    }
    return tenant
  }

  /**
   * Delete a tenant
   */
  @Delete(':id')
  @Roles(SsoRoleEnum.NOTIFY_ADMIN)
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a tenant',
  })
  async delete(@Param('id') id: string) {
    try {
      await this.tenantsService.delete(id)
    } catch (error) {
      throw new HttpException(error.message, 400)
    }
  }
}
