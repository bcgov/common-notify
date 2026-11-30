import { Test, TestingModule } from '@nestjs/testing'
import { BadRequestException } from '@nestjs/common'
import { vi } from 'vitest'
import { EventsController } from './events.controller'
import { EventsService } from './events.service'
import { EventListQueryDto } from './schemas/event-list-query.dto'
import { EventStatus } from '../../enum/event-status.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { NotifyServiceGuard } from '../../common/guards/notify-service.guard'
import { FeatureFlagGuard } from '../../common/guards/feature-flag.guard'

describe('EventsController', () => {
  let controller: EventsController

  const tenantId = 'tenant-uuid-1'
  const tenantExternalId = 'cstar-tenant-guid'
  const eventId = '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33'
  const event = { id: eventId, name: 'Permit approved' }

  const mockEventsService = {
    listEvents: vi.fn(),
    getEvent: vi.fn(),
    createEvent: vi.fn(),
    updateEvent: vi.fn(),
    updateEmailChannelSetting: vi.fn(),
    deactivateEmailChannel: vi.fn(),
    updateSmsChannelSetting: vi.fn(),
    deactivateSmsChannel: vi.fn(),
  }

  /** A request as NotifyServiceGuard leaves it: tenant attached, no user token. */
  const createMockRequest = () =>
    ({ tenant: { id: tenantId, externalId: tenantExternalId }, headers: {} }) as any

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [EventsController],
      providers: [{ provide: EventsService, useValue: mockEventsService }],
    })
      .overrideGuard(NotifyServiceGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FeatureFlagGuard)
      .useValue({ canActivate: () => true })
      .compile()

    controller = module.get<EventsController>(EventsController)

    vi.resetAllMocks()
    Object.values(mockEventsService).forEach((fn) => fn.mockResolvedValue(event))
  })

  describe('listEvents', () => {
    it("lists the API key's tenant's events, splitting off the derived filters", async () => {
      await controller.listEvents(createMockRequest(), {
        page: 1,
        limit: 15,
        search: 'permit',
        filter: ['channelCodes:in:email', 'status:eq:ACTIVE'],
      } as EventListQueryDto)

      const [calledTenantId, parsedQuery, search, derived] =
        mockEventsService.listEvents.mock.calls[0]
      expect(calledTenantId).toBe(tenantId)
      expect(parsedQuery).toEqual(expect.objectContaining({ page: 1, limit: 15, filters: [] }))
      expect(search).toBe('permit')
      expect(derived).toEqual({
        channelCodes: [NotificationChannel.EMAIL],
        statuses: [EventStatus.ACTIVE],
      })
    })

    it('rejects an invalid derived filter', async () => {
      await expect(
        controller.listEvents(createMockRequest(), {
          page: 1,
          limit: 15,
          filter: ['status:in:NOPE'],
        } as EventListQueryDto),
      ).rejects.toThrow(BadRequestException)
      expect(mockEventsService.listEvents).not.toHaveBeenCalled()
    })
  })

  it("gets an event within the API key's tenant", async () => {
    await expect(controller.getEvent(createMockRequest(), eventId)).resolves.toEqual(event)
    expect(mockEventsService.getEvent).toHaveBeenCalledWith(tenantId, eventId)
  })

  it('creates an event, audited as system when there is no user token', async () => {
    const dto = { name: 'Permit approved' } as any

    await controller.createEvent(createMockRequest(), dto)

    expect(mockEventsService.createEvent).toHaveBeenCalledWith(tenantId, dto, 'system')
  })

  it('updates an event', async () => {
    const dto = { description: 'Sent on approval' } as any

    await controller.updateEvent(createMockRequest(), eventId, dto)

    expect(mockEventsService.updateEvent).toHaveBeenCalledWith(tenantId, eventId, dto, 'system')
  })

  it('updates the email channel with a CSTAR context that has no user token', async () => {
    // No authHeader, so the service validates any CSTAR groups as the service account.
    const dto = { active: false, cstarGroupIdsTo: ['group-1'] } as any

    await controller.updateEmailChannelSetting(createMockRequest(), eventId, dto)

    expect(mockEventsService.updateEmailChannelSetting).toHaveBeenCalledWith(
      tenantId,
      eventId,
      dto,
      'system',
      { tenantId: tenantExternalId },
    )
  })

  it('updates the SMS channel', async () => {
    const dto = { active: false } as any

    await controller.updateSmsChannelSetting(createMockRequest(), eventId, dto)

    expect(mockEventsService.updateSmsChannelSetting).toHaveBeenCalledWith(
      tenantId,
      eventId,
      dto,
      'system',
    )
  })

  it('deactivates the email and SMS channels', async () => {
    await controller.deactivateEmailChannel(createMockRequest(), eventId)
    await controller.deactivateSmsChannel(createMockRequest(), eventId)

    expect(mockEventsService.deactivateEmailChannel).toHaveBeenCalledWith(
      tenantId,
      eventId,
      'system',
    )
    expect(mockEventsService.deactivateSmsChannel).toHaveBeenCalledWith(tenantId, eventId, 'system')
  })
})
