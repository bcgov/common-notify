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
  example: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33',
  description: 'Event ID.',
}

/**
 * Events API Controller
 *
 * Serves /api/v1/events for service-to-service callers authenticated by an API key. The same
 * operations as EventsFrontendController, scoped to the tenant the key is bound to.
 *
 * Gated by a feature flag for now.
 */
// The feature is still experimental. Drop the exclusion when events are ready to be part of the
// published API.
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
  @ApiQuery({ name: 'search', required: false, type: String, example: 'survey' })
  @ApiOkResponse({ type: PaginatedEventResponse })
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
  @ApiOkResponse({ type: EventResponseDto })
  @ApiResponse({ status: 404, description: 'No such event for this tenant.' })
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
  @ApiCreatedResponse({ type: EventResponseDto })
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
  @ApiOkResponse({ type: EventResponseDto })
  @ApiResponse({ status: 404, description: 'No such event for this tenant.' })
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
  @ApiOkResponse({ type: EventResponseDto })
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
  @ApiOkResponse({ type: EventResponseDto })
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
  @ApiOkResponse({ type: EventResponseDto })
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
  @ApiOkResponse({ type: EventResponseDto })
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
