import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
import * as express from 'express'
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
import { EventResponseDto } from './schemas/event-response.dto'
import { EventListQueryDto } from './schemas/event-list-query.dto'
import { PaginatedEventResponse } from './schemas/paginated-event-response'

const EVENT_ID_PARAM = {
  name: 'eventId',
  format: 'uuid',
  example: '9b2d4e61-7c3a-4f8e-a1d5-2e6f0b8c4a17',
  description:
    'Event UUID. To look an event up by short name, use GET /api/v1/notifyevent/types/{shortName}.',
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
  constructor(private readonly eventsService: EventsService) {}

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
    example: ['channelCodes:in:EMAIL|SMS', 'status:in:DRAFT'],
    description: 'Filters using field:operator:value. Repeat query param for multiple filters.',
  })
  @ApiQuery({ name: 'search', required: false, type: String, example: 'permit' })
  @ApiOkResponse({ type: PaginatedEventResponse })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  async listEvents(
    @Req() req: express.Request,
    @Query() query: EventListQueryDto,
  ): Promise<PaginatedEventResponse> {
    const tenant = this.getTenant(req)
    const { filter, derived } = splitDerivedEventFilters(query.filter)
    const parsedQuery = parseListQuery({ ...query, filter }, eventListQueryConfig)
    return this.eventsService.listEvents(tenant.id, parsedQuery, query.search, derived)
  }

  /**
   * Get a specific event by ID
   */
  @Version('1')
  @Get(':eventId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get an event' })
  @ApiParam(EVENT_ID_PARAM)
  @ApiOkResponse({ description: 'The event.', type: EventResponseDto })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  async getEvent(
    @Req() req: express.Request,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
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
          eventShortName: 'permit-approved',
          name: 'Permit approved',
          description: 'Sent when a permit application is approved',
        },
      },
    },
  })
  @ApiCreatedResponse({ description: 'The created event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({ status: 409, description: 'Event name or short name already in use.' })
  async createEvent(
    @Req() req: express.Request,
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
  @Patch(':eventId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update an event' })
  @ApiParam(EVENT_ID_PARAM)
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
      shortName: {
        summary: 'Change the short name (callers sending by short name must update)',
        value: { eventShortName: 'permit-approved-final' },
      },
    },
  })
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse({ status: 409, description: 'Event name or short name already in use.' })
  async updateEvent(
    @Req() req: express.Request,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
    @Body() updateEventDto: UpdateEventDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.updateEvent(tenant.id, eventId, updateEventDto, user)
  }

  /**
   * Update an event's email channel settings
   */
  @Version('1')
  @Post(':eventId/channels/email')
  @HttpCode(200)
  @ApiOperation({ summary: "Update an event's email channel settings" })
  @ApiParam(EVENT_ID_PARAM)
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
    @Req() req: express.Request,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
    @Body() updateDto: UpdateEmailChannelSettingDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const user = JwtUserExtractor.extractUser(req)
    // No authHeader: an API-key caller has no CSTAR user token, so the service checks any
    // submitted group IDs against the tenant's groups as Notify's CSTAR service account.
    return this.eventsService.updateEmailChannelSetting(tenant.id, eventId, updateDto, user, {
      tenantId: tenant.externalId,
    })
  }

  /**
   * Switch an event's email channel off
   */
  @Version('1')
  @Post(':eventId/channels/email/deactivate')
  @HttpCode(200)
  @ApiOperation({ summary: "Switch an event's email channel off" })
  @ApiParam(EVENT_ID_PARAM)
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  async deactivateEmailChannel(
    @Req() req: express.Request,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.deactivateEmailChannel(tenant.id, eventId, user)
  }

  /**
   * Update an event's SMS channel settings
   */
  @Version('1')
  @Post(':eventId/channels/sms')
  @HttpCode(200)
  @ApiOperation({ summary: "Update an event's SMS channel settings" })
  @ApiParam(EVENT_ID_PARAM)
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
    @Req() req: express.Request,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
    @Body() updateDto: UpdateSmsChannelSettingDto,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.updateSmsChannelSetting(tenant.id, eventId, updateDto, user)
  }

  /**
   * Switch an event's SMS channel off
   */
  @Version('1')
  @Post(':eventId/channels/sms/deactivate')
  @HttpCode(200)
  @ApiOperation({ summary: "Switch an event's SMS channel off" })
  @ApiParam(EVENT_ID_PARAM)
  @ApiOkResponse({ description: 'The updated event.', type: EventResponseDto })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({ status: 403, description: 'SMS is not enabled for this tenant.' })
  @ApiResponse(NOT_FOUND_RESPONSE)
  async deactivateSmsChannel(
    @Req() req: express.Request,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
  ): Promise<EventResponseDto> {
    const tenant = this.getTenant(req)
    const user = JwtUserExtractor.extractUser(req)
    return this.eventsService.deactivateSmsChannel(tenant.id, eventId, user)
  }

  private getTenant(req: express.Request): Tenant {
    return (req as any).tenant as Tenant
  }
}
