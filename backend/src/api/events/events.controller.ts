import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Version,
} from '@nestjs/common'
import {
  ApiBody,
  ApiCreatedResponse,
  ApiExcludeController,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import type { Request } from 'express'
import { NotifyServiceGuard } from '../../common/guards/notify-service.guard'
import { FeatureFlagGuard } from '../../common/guards/feature-flag.guard'
import { FeatureFlag } from '../../common/decorators/feature-flag.decorator'
import { FeatureFlagCode } from '../../enum/feature-flag-code.enum'
import type { Tenant } from '../admin/tenants/entities/tenant.entity'
import { JwtUserExtractor } from '../../common/utils/jwt-user-extractor'
import { parseListQuery } from '../../common/query/list-query.parser'
import { EventsService, eventListQueryConfig } from './events.service'
import { splitDerivedEventFilters } from './event-list-filters'
import { CreateEventDto } from './schemas/create-event.dto'
import { UpdateEventDto } from './schemas/update-event.dto'
import { UpdateEmailChannelSettingDto } from './schemas/update-email-channel-setting.dto'
import { UpdateSmsChannelSettingDto } from './schemas/update-sms-channel-setting.dto'
import {
  PatchEmailChannelSettingDto,
  PatchSmsChannelSettingDto,
} from './schemas/patch-channel-setting.dto'
import { EventResponseDto } from './schemas/event-response.dto'
import { EventListQueryDto } from './schemas/event-list-query.dto'
import { PaginatedEventResponse } from './schemas/paginated-event-response'
import { EventNotificationResolver } from './event-notification.resolver'
import { ParseNotificationEventTypePipe } from './pipes/parse-notification-event-type.pipe'

type TenantScopedRequest = Request & { tenant: Tenant }

const EVENT_TYPE_PARAM = {
  name: 'notificationEventType',
  example: 'permit-approved',
  description: "Notification event type, matched case insensitively within the API key's tenant.",
}

const UNAUTHORIZED_RESPONSE = { status: 401, description: 'Missing or invalid API key.' }
const NOT_FOUND_RESPONSE = { status: 404, description: 'No such event for this tenant.' }

/**
 * Events API Controller
 *
 * Serves /api/v1/events for service-to-service callers authenticated by an API key. The same
 * operations as EventsFrontendController, scoped to the tenant the key is bound to.
 *
 * Gated by a feature flag for now.
 */
@ApiExcludeController()
@ApiTags('Events')
@ApiSecurity('api-key')
@Controller('events')
@UseGuards(NotifyServiceGuard, FeatureFlagGuard)
@FeatureFlag(FeatureFlagCode.EVENTS)
export class EventsController {
  constructor(
    private readonly eventsService: EventsService,
    private readonly eventNotificationResolver: EventNotificationResolver,
  ) {}

  /**
   * List events for the tenant
   */
  @Version('1')
  @Get()
  @HttpCode(200)
  @ApiOperation({ summary: 'List events' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 15 })
  @ApiQuery({ name: 'sort', required: false, type: String, example: '-updatedAt,name' })
  @ApiQuery({
    name: 'filter',
    required: false,
    type: String,
    isArray: true,
    description:
      'Filters using field:operator:value, e.g. channelCodes:in:EMAIL|SMS or status:in:DRAFT. ' +
      'Repeat query param for multiple filters.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    example: 'permit',
    description: 'Case-insensitive match on name or description.',
  })
  @ApiOkResponse({ type: PaginatedEventResponse })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  async listEvents(
    @Req() req: TenantScopedRequest,
    @Query() query: EventListQueryDto,
  ): Promise<PaginatedEventResponse> {
    const tenant = this.getTenant(req)
    const { filter, derived } = splitDerivedEventFilters(query.filter)
    const parsedQuery = parseListQuery({ ...query, filter }, eventListQueryConfig)
    return this.eventsService.listEvents(tenant.id, parsedQuery, query.search, derived)
  }

  /**
   * Get a specific event by notification event type
   */
  @Version('1')
  @Get(':notificationEventType')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get an event' })
  @ApiParam(EVENT_TYPE_PARAM)
  @ApiOkResponse({ description: 'The event.', type: EventResponseDto })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  async getEvent(
    @Req() req: TenantScopedRequest,
    @Param('notificationEventType', ParseNotificationEventTypePipe) notificationEventType: string,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const eventId = await this.eventIdOf(tenant, notificationEventType)
    return this.eventsService.getEvent(tenant.id, eventId)
  }

  /**
   * Create a new event
   */
  @Version('1')
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create an event' })
  @ApiBody({
    type: CreateEventDto,
    examples: {
      basic: {
        summary: 'New event',
        value: {
          notificationEventType: 'permit-approved',
          name: 'Permit approved',
          description: 'Sent when a permit application is approved',
        },
      },
    },
  })
  @ApiCreatedResponse({ description: 'The created event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 409,
    description: 'Event name or notification event type already in use.',
  })
  async createEvent(
    @Req() req: TenantScopedRequest,
    @Body() createEventDto: CreateEventDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.createEvent(tenant.id, createEventDto, user)
  }

  /**
   * Update an existing event
   */
  @Version('1')
  @Patch(':notificationEventType')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update an event' })
  @ApiParam(EVENT_TYPE_PARAM)
  @ApiBody({
    type: UpdateEventDto,
    examples: {
      rename: {
        summary: 'Rename the event',
        value: { name: 'Permit approved - final notice' },
      },
      description: {
        summary: 'Change the description',
        value: { description: 'Sent when a permit application is approved by a caseworker' },
      },
      notificationEventType: {
        summary: 'Change the notification event type (callers sending by it must update)',
        value: { notificationEventType: 'permit-approved-final' },
      },
    },
  })
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse({
    status: 409,
    description: 'Event name or notification event type already in use.',
  })
  async updateEvent(
    @Req() req: TenantScopedRequest,
    @Param('notificationEventType', ParseNotificationEventTypePipe) notificationEventType: string,
    @Body() updateEventDto: UpdateEventDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const eventId = await this.eventIdOf(tenant, notificationEventType)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.updateEvent(tenant.id, eventId, updateEventDto, user)
  }

  /**
   * Replace an event's email channel settings
   */
  @Version('1')
  @Post(':notificationEventType/channels/email')
  @HttpCode(200)
  @ApiOperation({
    summary: "Replace an event's email channel settings",
    description:
      'Replaces every setting on the channel: anything omitted is cleared. Use PATCH to change ' +
      'individual fields.',
  })
  @ApiParam(EVENT_TYPE_PARAM)
  @ApiBody({
    type: UpdateEmailChannelSettingDto,
    examples: {
      singleRecipient: {
        summary: 'Single recipient',
        value: {
          active: true,
          senderEmail: 'noreply_notify@gov.bc.ca',
          templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33',
          to: ['citizen@example.com'],
        },
      },
      ccAndBcc: {
        summary: 'With cc and bcc',
        value: {
          active: true,
          senderEmail: 'noreply_notify@gov.bc.ca',
          templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33',
          to: ['citizen@example.com'],
          cc: ['caseworker@example.com'],
          bcc: ['records@example.com'],
        },
      },
      cstarGroup: {
        summary: 'CSTAR group',
        description: "The group must belong to the API key's tenant.",
        value: {
          active: true,
          senderEmail: 'noreply_notify@gov.bc.ca',
          templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33',
          cstarGroupIdsTo: ['6a4f1c2e-8d3b-4e9a-b7f0-1c5d9e2a3b84'],
        },
      },
      draft: {
        summary: 'Save as a draft',
        value: {
          active: false,
          senderEmail: 'noreply_notify@gov.bc.ca',
          templateId: null,
          to: ['citizen@example.com'],
        },
      },
    },
  })
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid settings; see the message.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  async updateEmailChannelSetting(
    @Req() req: TenantScopedRequest,
    @Param('notificationEventType', ParseNotificationEventTypePipe) notificationEventType: string,
    @Body() updateDto: UpdateEmailChannelSettingDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const eventId = await this.eventIdOf(tenant, notificationEventType)
    const user = JwtUserExtractor.extractUser(req)
    // No authHeader: an API-key caller has no CSTAR user token, so the service checks any
    // submitted group IDs against the tenant's groups as Notify's CSTAR service account.
    return this.eventsService.updateEmailChannelSetting(tenant.id, eventId, updateDto, user, {
      tenantId: tenant.externalId,
    })
  }

  /**
   * Partially update an event's email channel settings
   */
  @Version('1')
  @Patch(':notificationEventType/channels/email')
  @HttpCode(200)
  @ApiOperation({
    summary: "Partially update an event's email channel settings",
    description:
      'Only the fields sent change; anything omitted keeps its stored value. Send null to clear ' +
      'senderEmail, templateId or a header value, and [] to clear a recipient or group list. A ' +
      'list that is sent replaces that list. Turning the channel on is checked against the ' +
      'merged settings.',
  })
  @ApiParam(EVENT_TYPE_PARAM)
  @ApiBody({
    type: PatchEmailChannelSettingDto,
    examples: {
      deactivate: { summary: 'Switch the channel off', value: { active: false } },
      activate: {
        summary: 'Switch the channel on with the stored settings',
        value: { active: true },
      },
      template: {
        summary: 'Change the template',
        value: { templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33' },
      },
      cc: {
        summary: 'Replace the CC list',
        value: { cc: ['caseworker@example.com', 'supervisor@example.com'] },
      },
      clearBcc: { summary: 'Clear the BCC list', value: { bcc: [] } },
    },
  })
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid settings; see the message.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  async patchEmailChannelSetting(
    @Req() req: TenantScopedRequest,
    @Param('notificationEventType', ParseNotificationEventTypePipe) notificationEventType: string,
    @Body() patch: PatchEmailChannelSettingDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const eventId = await this.eventIdOf(tenant, notificationEventType)
    const user = JwtUserExtractor.extractUser(req)
    // No authHeader: CSTAR groups are checked as Notify's service account, as on the full save.
    return this.eventsService.patchEmailChannelSetting(tenant.id, eventId, patch, user, {
      tenantId: tenant.externalId,
    })
  }

  /**
   * Replace an event's SMS channel settings
   */
  @Version('1')
  @Post(':notificationEventType/channels/sms')
  @HttpCode(200)
  @ApiOperation({
    summary: "Replace an event's SMS channel settings",
    description:
      'Replaces every setting on the channel: anything omitted is cleared. Use PATCH to change ' +
      'individual fields.',
  })
  @ApiParam(EVENT_TYPE_PARAM)
  @ApiBody({
    type: UpdateSmsChannelSettingDto,
    examples: {
      singleRecipient: {
        summary: 'Single recipient',
        value: {
          active: true,
          templateId: '5c8e2a94-1f6b-4d37-9a0c-7e3b1d6f2a58',
          to: ['+12505550123'],
        },
      },
      severalRecipients: {
        summary: 'Several recipients',
        description: 'Numbers are normalised to E.164 when saved.',
        value: {
          active: true,
          templateId: '5c8e2a94-1f6b-4d37-9a0c-7e3b1d6f2a58',
          to: ['+12505550123', '604 555 0147'],
        },
      },
      draft: {
        summary: 'Save as a draft',
        value: { active: false, templateId: null, to: ['+12505550123'] },
      },
    },
  })
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid settings; see the message.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({ status: 403, description: 'SMS is not enabled for this tenant.' })
  @ApiResponse(NOT_FOUND_RESPONSE)
  async updateSmsChannelSetting(
    @Req() req: TenantScopedRequest,
    @Param('notificationEventType', ParseNotificationEventTypePipe) notificationEventType: string,
    @Body() updateDto: UpdateSmsChannelSettingDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const eventId = await this.eventIdOf(tenant, notificationEventType)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.updateSmsChannelSetting(tenant.id, eventId, updateDto, user)
  }

  /**
   * Partially update an event's SMS channel settings
   */
  @Version('1')
  @Patch(':notificationEventType/channels/sms')
  @HttpCode(200)
  @ApiOperation({
    summary: "Partially update an event's SMS channel settings",
    description:
      'Only the fields sent change; anything omitted keeps its stored value. Send null to clear ' +
      'templateId and [] to clear the recipients. Turning the channel on is checked against the ' +
      'merged settings.',
  })
  @ApiParam(EVENT_TYPE_PARAM)
  @ApiBody({
    type: PatchSmsChannelSettingDto,
    examples: {
      deactivate: { summary: 'Switch the channel off', value: { active: false } },
      activate: {
        summary: 'Switch the channel on with the stored settings',
        value: { active: true },
      },
      template: {
        summary: 'Change the template',
        value: { templateId: '5c8e2a94-1f6b-4d37-9a0c-7e3b1d6f2a58' },
      },
      recipients: { summary: 'Replace the recipients', value: { to: ['+12505550123'] } },
    },
  })
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid settings; see the message.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({ status: 403, description: 'SMS is not enabled for this tenant.' })
  @ApiResponse(NOT_FOUND_RESPONSE)
  async patchSmsChannelSetting(
    @Req() req: TenantScopedRequest,
    @Param('notificationEventType', ParseNotificationEventTypePipe) notificationEventType: string,
    @Body() patch: PatchSmsChannelSettingDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const eventId = await this.eventIdOf(tenant, notificationEventType)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.patchSmsChannelSetting(tenant.id, eventId, patch, user)
  }

  /** Resolve the path's notification event type within the tenant; 404 if it isn't one of the tenant's events. */
  private eventIdOf(tenant: Tenant, notificationEventType: string): Promise<string> {
    return this.eventNotificationResolver.resolveEventId(tenant.id, notificationEventType)
  }

  private getTenant(req: TenantScopedRequest): Tenant {
    return req.tenant
  }
}
