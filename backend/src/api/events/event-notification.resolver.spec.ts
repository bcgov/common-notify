import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common'
import type { MockInstance } from 'vitest'
import { Repository } from 'typeorm'
import { CstarApiClient } from '../../services/cstar/cstar-api.client'
import { EventRecipientKind } from '../../enum/event-recipient-kind.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { NotifyEvent } from './entities/event.entity'
import { EventChannelSetting } from './entities/event-channel-setting.entity'
import { NotifyConfiguration } from '../notification/entities/configuration.entity'
import { EventNotificationResolver } from './event-notification.resolver'
import { TemplatesRepository } from '../templates/templates.repository'
import type { EventSendAdjustments } from '../notify/schemas/notify-event-overrides'
import { FeatureFlagService } from '../feature-flag/feature-flag.service'
import { FeatureFlagCode } from '../../enum/feature-flag-code.enum'
import { PhoneNumberService } from '../notify/services/phone-number.service'

describe('EventNotificationResolver', () => {
  const eventRepository = { findOne: vi.fn() } as unknown as Repository<NotifyEvent>
  const channelSettingRepository = {
    findOne: vi.fn(),
  } as unknown as Repository<EventChannelSetting>
  const configurationRepository = {
    findOne: vi.fn(),
  } as unknown as Repository<NotifyConfiguration>
  const cstarApiClient = {
    getGroupMemberEmailsAsServiceAccount: vi.fn(),
  } as unknown as CstarApiClient
  const templatesRepository = { findById: vi.fn() } as unknown as TemplatesRepository
  const featureFlagService = { getFlagsForTenant: vi.fn() } as unknown as FeatureFlagService

  const resolver = new EventNotificationResolver(
    eventRepository,
    channelSettingRepository,
    configurationRepository,
    cstarApiClient,
    templatesRepository,
    featureFlagService,
    new PhoneNumberService(),
  )

  const cstarTenantId = 'external-tenant-id'

  /** An event with one live, active, complete EMAIL channel. */
  const eventWith = (setting: Partial<EventChannelSetting>) =>
    ({
      id: 'event-id',
      channelSettings: [
        {
          channelCode: NotificationChannel.EMAIL,
          isDeleted: false,
          active: true,
          templateId: 'template-id',
          recipients: [],
          cstarGroups: [],
          ...setting,
        },
      ],
    }) as unknown as NotifyEvent

  const recipient = (kind: EventRecipientKind, address: string) => ({
    kind,
    address,
    isDeleted: false,
  })
  const group = (kind: EventRecipientKind, cstarGroupId: string) => ({
    kind,
    cstarGroupId,
    isDeleted: false,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(configurationRepository.findOne).mockResolvedValue({
      config: { value: 100 },
    } as any)
    vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockResolvedValue([])
    vi.mocked(featureFlagService.getFlagsForTenant).mockResolvedValue({})
  })

  describe('resolveEventId', () => {
    it('normalizes the short name and scopes lookup to live events in the caller tenant', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue({ id: 'event-id' } as NotifyEvent)
      expect(await resolver.resolveEventId('tenant-id', '  Permit-APPROVED  ')).toBe('event-id')
      const query = vi.mocked(eventRepository.findOne).mock.calls[0][0]
      expect(query.where).toMatchObject({ tenantId: 'tenant-id', isDeleted: false })
      const shortName = (query.where as any).notificationEventType
      expect(shortName.objectLiteralParameters).toEqual({
        notificationEventType: 'permit-approved',
      })
      expect(shortName.getSql('event.notification_event_type')).toBe(
        'LOWER(event.notification_event_type) = :notificationEventType',
      )
    })

    it.each(['missing', 'other-tenant-event', 'deleted-event'])(
      'returns the same 404 for %s',
      async (name) => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(null)
        await expect(resolver.resolveEventId('tenant-id', name)).rejects.toMatchObject({
          status: 404,
          message: 'Event not found',
        })
      },
    )
  })

  describe('resolveSend', () => {
    it("builds a request from the event's template and addresses", async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({
          recipients: [
            recipient(EventRecipientKind.TO, 'to@gov.bc.ca'),
            recipient(EventRecipientKind.CC, 'cc@gov.bc.ca'),
          ] as any,
        }),
      )

      const result = await resolver.resolveSend(
        'tenant-id',
        'event-id',
        { name: 'Ada' },
        cstarTenantId,
      )

      expect(result).toEqual({
        params: { name: 'Ada' },
        email: {
          recipients: { to: ['to@gov.bc.ca'], cc: ['cc@gov.bc.ca'] },
          content: { templateId: 'template-id' },
        },
      })
    })

    it('expands CSTAR groups into their members', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({
          recipients: [recipient(EventRecipientKind.TO, 'named@gov.bc.ca')] as any,
          cstarGroups: [group(EventRecipientKind.TO, 'group-a')] as any,
        }),
      )
      vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockResolvedValue([
        'member1@gov.bc.ca',
        'member2@gov.bc.ca',
      ])

      const result = await resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId)

      // CSTAR identifies tenants by the external ID, not notify's own primary key.
      expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).toHaveBeenCalledWith(
        'external-tenant-id',
        ['group-a'],
      )
      expect(result.email?.recipients.to).toEqual([
        'named@gov.bc.ca',
        'member1@gov.bc.ca',
        'member2@gov.bc.ca',
      ])
    })

    it('writes someone on two lists only to the more prominent one', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({
          recipients: [
            recipient(EventRecipientKind.TO, 'both@gov.bc.ca'),
            recipient(EventRecipientKind.CC, 'both@gov.bc.ca'),
            recipient(EventRecipientKind.BCC, 'Both@Gov.BC.ca'),
            recipient(EventRecipientKind.CC, 'cconly@gov.bc.ca'),
          ] as any,
        }),
      )

      const result = await resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId)

      expect(result.email?.recipients.to).toEqual(['both@gov.bc.ca'])
      expect(result.email?.recipients.cc).toEqual(['cconly@gov.bc.ca'])
      expect(result.email?.recipients.bcc).toBeUndefined()
    })

    it('looks up a group on both To and Cc once, for To', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({
          cstarGroups: [
            group(EventRecipientKind.TO, 'group-a'),
            group(EventRecipientKind.CC, 'group-a'),
            group(EventRecipientKind.CC, 'group-b'),
          ] as any,
        }),
      )
      vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockImplementation(
        async (_tenantId, groupIds) =>
          groupIds.includes('group-a') ? ['member@gov.bc.ca'] : ['other@gov.bc.ca'],
      )

      const result = await resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId)

      expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).toHaveBeenCalledTimes(2)
      expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).toHaveBeenNthCalledWith(
        1,
        cstarTenantId,
        ['group-a'],
      )
      expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).toHaveBeenNthCalledWith(
        2,
        cstarTenantId,
        ['group-b'],
      )
      expect(result.email?.recipients.to).toEqual(['member@gov.bc.ca'])
      expect(result.email?.recipients.cc).toEqual(['other@gov.bc.ca'])
    })

    it('enforces the recipient cap on the expanded total', async () => {
      vi.mocked(configurationRepository.findOne).mockResolvedValue({ config: { value: 2 } } as any)
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({ cstarGroups: [group(EventRecipientKind.TO, 'group-a')] as any }),
      )
      vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockResolvedValue([
        'a@gov.bc.ca',
        'b@gov.bc.ca',
        'c@gov.bc.ca',
      ])

      await expect(
        resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId),
      ).rejects.toBeInstanceOf(UnprocessableEntityException)
    })

    it('refuses a send whose groups resolved to nobody', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({ cstarGroups: [group(EventRecipientKind.TO, 'empty-group')] as any }),
      )

      await expect(
        resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId),
      ).rejects.toBeInstanceOf(UnprocessableEntityException)
    })

    it('explains a CSTAR group that can no longer be read', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({ cstarGroups: [group(EventRecipientKind.TO, 'group-a')] as any }),
      )
      vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockRejectedValue(
        new ForbiddenException('Not authorized to read members of group group-a'),
      )

      const result = resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId)
      await expect(result).rejects.toBeInstanceOf(UnprocessableEntityException)
      await expect(result).rejects.toThrow('members of group group-a')
    })

    it('lets a CSTAR failure fail the request', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({ cstarGroups: [group(EventRecipientKind.TO, 'group-a')] as any }),
      )
      vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockRejectedValue(
        new Error('CSTAR is down'),
      )

      // Sending to fewer people than the event was configured for would be worse than not
      // sending at all, so this must not be swallowed.
      await expect(
        resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId),
      ).rejects.toThrow('CSTAR is down')
    })

    it('rejects an unknown event', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(null)

      await expect(
        resolver.resolveSend('tenant-id', 'missing', undefined, cstarTenantId),
      ).rejects.toBeInstanceOf(NotFoundException)
    })

    it.each([
      ['inactive', { active: false }],
      ['without a template', { templateId: null }],
    ])('rejects an event whose email channel is %s', async (_label, setting) => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({
          ...setting,
          recipients: [recipient(EventRecipientKind.TO, 'to@gov.bc.ca')] as any,
        }),
      )

      await expect(
        resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId),
      ).rejects.toBeInstanceOf(UnprocessableEntityException)
    })

    it('rejects an event with no email channel at all', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue({
        id: 'event-id',
        channelSettings: [],
      } as unknown as NotifyEvent)

      await expect(
        resolver.resolveSend('tenant-id', 'event-id', undefined, cstarTenantId),
      ).rejects.toBeInstanceOf(UnprocessableEntityException)
    })

    describe('on more than one channel', () => {
      const emailSetting = (setting: Partial<EventChannelSetting> = {}) => ({
        channelCode: NotificationChannel.EMAIL,
        isDeleted: false,
        active: true,
        templateId: 'email-template',
        recipients: [recipient(EventRecipientKind.TO, 'to@gov.bc.ca')],
        cstarGroups: [],
        ...setting,
      })
      const smsSetting = (setting: Partial<EventChannelSetting> = {}) => ({
        channelCode: NotificationChannel.SMS,
        isDeleted: false,
        active: true,
        templateId: 'sms-template',
        recipients: [
          recipient(EventRecipientKind.TO, '+12505550123'),
          recipient(EventRecipientKind.TO, '+16045550147'),
        ],
        cstarGroups: [],
        ...setting,
      })
      const eventOf = (...channelSettings: object[]) =>
        ({ id: 'event-id', channelSettings }) as unknown as NotifyEvent
      const smsOn = () =>
        vi
          .mocked(featureFlagService.getFlagsForTenant)
          .mockResolvedValue({ [FeatureFlagCode.SMS_NOTIFICATIONS]: true })
      const send = (adjustments?: EventSendAdjustments) =>
        resolver.resolveSend('tenant-id', 'event-id', { name: 'Ada' }, cstarTenantId, adjustments)

      it('sends on email and SMS when both are active', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(emailSetting(), smsSetting()))

        expect(await send()).toEqual({
          params: { name: 'Ada' },
          email: {
            recipients: { to: ['to@gov.bc.ca'] },
            content: { templateId: 'email-template' },
          },
          sms: {
            recipients: { to: ['+12505550123', '+16045550147'] },
            content: { templateId: 'sms-template' },
          },
        })
        expect(featureFlagService.getFlagsForTenant).toHaveBeenCalledWith('tenant-id')
      })

      it('sends only SMS when the email is inactive', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(emailSetting({ active: false }), smsSetting()),
        )

        const result = await send()
        expect(result.email).toBeUndefined()
        expect(result.sms?.content).toEqual({ templateId: 'sms-template' })
      })

      it('sends only SMS when the event has no email settings', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(smsSetting()))

        const result = await send()
        expect(result.email).toBeUndefined()
        expect(result.sms?.recipients.to).toEqual(['+12505550123', '+16045550147'])
      })

      it('skips SMS when the tenant does not have SMS turned on', async () => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(emailSetting(), smsSetting()))

        const result = await send()
        expect(result.sms).toBeUndefined()
        expect(result.email?.recipients.to).toEqual(['to@gov.bc.ca'])
      })

      it('skips an inactive SMS without checking the flag', async () => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(emailSetting(), smsSetting({ active: false })),
        )

        expect((await send()).sms).toBeUndefined()
        expect(featureFlagService.getFlagsForTenant).not.toHaveBeenCalled()
      })

      it('refuses when SMS is the only active channel and the tenant has SMS off', async () => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(emailSetting({ active: false }), smsSetting()),
        )

        await expect(send()).rejects.toThrow('no active channel to send on')
      })

      it('refuses when no channel is active', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(emailSetting({ active: false }), smsSetting({ active: false })),
        )

        await expect(send()).rejects.toThrow('no active channel to send on')
      })

      it('ignores deleted SMS recipients and does not consult CSTAR for SMS', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(
            smsSetting({
              recipients: [
                recipient(EventRecipientKind.TO, '+12505550123'),
                { ...recipient(EventRecipientKind.TO, '+16045550147'), isDeleted: true },
              ] as any,
            }),
          ),
        )

        expect((await send()).sms?.recipients.to).toEqual(['+12505550123'])
        expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).not.toHaveBeenCalled()
      })

      it.each([
        ['has no template', { templateId: null }, 'has no template'],
        ['has no recipients', { recipients: [] }, 'has no recipients'],
      ])('refuses an active SMS that %s', async (_label, setting, message) => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(emailSetting(), smsSetting(setting as Partial<EventChannelSetting>)),
        )

        await expect(send()).rejects.toThrow(message)
      })

      it('applies the recipient cap to SMS', async () => {
        smsOn()
        vi.mocked(configurationRepository.findOne).mockResolvedValue({
          config: { value: 1 },
        } as any)
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(smsSetting()))

        await expect(send()).rejects.toThrow('2 recipients, over the limit of 1')
      })

      it('refuses email adjustments when the email is inactive, even with SMS active', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(
          eventOf(emailSetting({ active: false }), smsSetting()),
        )

        await expect(
          send({ augments: { email: { recipients: { cc: ['extra@gov.bc.ca'] } } } }),
        ).rejects.toThrow('email notification is not active')
      })

      describe('turning a channel off with {}', () => {
        beforeEach(() => {
          vi.mocked(eventRepository.findOne).mockResolvedValue(
            eventOf(emailSetting(), smsSetting()),
          )
        })

        it('sends only the email when overrides.sms is {}', async () => {
          smsOn()
          const result = await send({ overrides: { sms: {} } })
          expect(result.sms).toBeUndefined()
          expect(result.email?.recipients.to).toEqual(['to@gov.bc.ca'])
        })

        it('sends only the SMS when overrides.email is {}', async () => {
          smsOn()
          const result = await send({ overrides: { email: {} } })
          expect(result.email).toBeUndefined()
          expect(result.sms?.content).toEqual({ templateId: 'sms-template' })
        })

        it('accepts overrides.sms: {} when the tenant has SMS off', async () => {
          const result = await send({ overrides: { sms: {} } })
          expect(result.sms).toBeUndefined()
          expect(result.email).toBeDefined()
        })

        it('refuses turning every channel off', async () => {
          smsOn()
          await expect(send({ overrides: { email: {}, sms: {} } })).rejects.toThrow(
            'no channel left to send on',
          )
        })

        it.each(['email', 'sms'] as const)(
          'refuses augmenting the %s it turns off, before looking up the event',
          async (channel) => {
            const recipients =
              channel === 'email' ? { cc: ['a@gov.bc.ca'] } : { to: ['+12505550123'] }
            await expect(
              send({ overrides: { [channel]: {} }, augments: { [channel]: { recipients } } }),
            ).rejects.toThrow(`augments.${channel} adds to`)
            expect(eventRepository.findOne).not.toHaveBeenCalled()
          },
        )
      })

      describe('SMS overrides and augments', () => {
        beforeEach(() => {
          smsOn()
          vi.mocked(eventRepository.findOne).mockResolvedValue(
            eventOf(emailSetting(), smsSetting()),
          )
          vi.mocked(templatesRepository.findById).mockResolvedValue({
            channelCode: NotificationChannel.SMS,
          } as any)
        })

        it('replaces the SMS numbers, leaving the email alone', async () => {
          const result = await send({
            overrides: { sms: { recipients: { to: ['+12505550199'] } } },
          })
          expect(result.sms?.recipients.to).toEqual(['+12505550199'])
          expect(result.email?.recipients.to).toEqual(['to@gov.bc.ca'])
        })

        it('appends augmented numbers, normalised, sending a repeated phone once', async () => {
          const result = await send({
            augments: { sms: { recipients: { to: ['250 555 0123', '(778) 555-0100'] } } },
          })
          expect(result.sms?.recipients.to).toEqual([
            '+12505550123',
            '+16045550147',
            '+17785550100',
          ])
        })

        it('replaces the content with an inline body and carries the schedule', async () => {
          const result = await send({
            overrides: {
              email: { delayedSend: '2026-12-10T09:00:00Z' },
              sms: { content: { body: 'Hi {{name}}' }, delayedSend: '2026-12-10T09:00:00Z' },
            },
          })
          expect(result.sms?.content).toEqual({ body: 'Hi {{name}}' })
          expect(result.sms?.delayedSend).toBe('2026-12-10T09:00:00Z')
          expect(templatesRepository.findById).not.toHaveBeenCalled()
        })

        it('swaps in another SMS template, even when the event has none', async () => {
          vi.mocked(eventRepository.findOne).mockResolvedValue(
            eventOf(smsSetting({ templateId: null })),
          )
          const result = await send({ overrides: { sms: { content: { templateId: 'other-id' } } } })
          expect(result.sms?.content).toEqual({ templateId: 'other-id' })
          expect(templatesRepository.findById).toHaveBeenCalledWith('tenant-id', 'other-id')
        })

        it('refuses an overriding template that is not an SMS template', async () => {
          vi.mocked(templatesRepository.findById).mockResolvedValue({
            channelCode: NotificationChannel.EMAIL,
          } as any)
          const result = send({ overrides: { sms: { content: { templateId: 'other-id' } } } })
          await expect(result).rejects.toBeInstanceOf(BadRequestException)
          await expect(result).rejects.toMatchObject({
            response: {
              message: ['overrides.sms.content.templateId must reference an SMS template'],
            },
          })
        })

        it('refuses SMS adjustments when the tenant has SMS off', async () => {
          vi.mocked(featureFlagService.getFlagsForTenant).mockResolvedValue({})
          await expect(
            send({ augments: { sms: { recipients: { to: ['+12505550199'] } } } }),
          ).rejects.toBeInstanceOf(ForbiddenException)
        })

        it('refuses SMS adjustments when the SMS is inactive', async () => {
          vi.mocked(eventRepository.findOne).mockResolvedValue(
            eventOf(emailSetting(), smsSetting({ active: false })),
          )
          await expect(send({ overrides: { sms: { content: { body: 'Hi' } } } })).rejects.toThrow(
            'SMS notification is not active',
          )
        })

        it('applies the recipient cap after augmenting', async () => {
          vi.mocked(configurationRepository.findOne).mockResolvedValue({
            config: { value: 2 },
          } as any)
          await expect(
            send({ augments: { sms: { recipients: { to: ['+12505550199'] } } } }),
          ).rejects.toThrow('3 recipients, over the limit of 2')
        })

        it.each([
          [
            'different schedules',
            {
              email: { delayedSend: '2026-12-10T09:00:00Z' },
              sms: { delayedSend: '2026-12-11T09:00:00Z' },
            },
          ],
          ['a schedule on the email only', { email: { delayedSend: '2026-12-10T09:00:00Z' } }],
          ['a schedule on the SMS only', { sms: { delayedSend: '2026-12-10T09:00:00Z' } }],
        ])('refuses %s when both channels are sent', async (_label, overrides) => {
          const result = send({ overrides })
          await expect(result).rejects.toBeInstanceOf(BadRequestException)
          await expect(result).rejects.toMatchObject({
            response: { message: [expect.stringContaining('one send has one schedule')] },
          })
        })

        it('accepts one moment written with different offsets', async () => {
          const result = await send({
            overrides: {
              email: { delayedSend: '2026-12-10T16:00:00Z' },
              sms: { delayedSend: '2026-12-10T09:00:00-07:00' },
            },
          })
          expect(result.email?.delayedSend).toBe('2026-12-10T16:00:00Z')
          expect(result.sms?.delayedSend).toBe('2026-12-10T09:00:00-07:00')
        })

        it('accepts a schedule on the one channel that is sent', async () => {
          const result = await send({
            overrides: { email: {}, sms: { delayedSend: '2026-12-10T09:00:00Z' } },
          })
          expect(result.email).toBeUndefined()
          expect(result.sms?.delayedSend).toBe('2026-12-10T09:00:00Z')
        })

        it('accepts the same schedule on both channels', async () => {
          const delayedSend = '2026-12-10T09:00:00Z'
          const result = await send({
            overrides: { email: { delayedSend }, sms: { delayedSend } },
          })
          expect(result.email?.delayedSend).toBe(delayedSend)
          expect(result.sms?.delayedSend).toBe(delayedSend)
        })
      })

      it("puts each channel's params on its own section, leaving the shared params alone", async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(emailSetting(), smsSetting()))

        const result = await send({
          email: { params: { greeting: 'Dear' } },
          sms: { params: { greeting: 'Hey' } },
        })

        expect(result.params).toEqual({ name: 'Ada' })
        expect(result.email?.params).toEqual({ greeting: 'Dear' })
        expect(result.sms?.params).toEqual({ greeting: 'Hey' })
      })

      it('gives a channel without its own params none', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(emailSetting(), smsSetting()))

        const result = await send({ email: { params: { greeting: 'Dear' } } })

        expect(result.email?.params).toEqual({ greeting: 'Dear' })
        expect(result.sms).not.toHaveProperty('params')
      })

      it('ignores params for a channel that is not sent', async () => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(emailSetting(), smsSetting()))

        const result = await send({ sms: { params: { greeting: 'Hey' } } })

        expect(result.sms).toBeUndefined()
        expect(result.email).not.toHaveProperty('params')
      })

      it('applies email adjustments to the email only', async () => {
        smsOn()
        vi.mocked(eventRepository.findOne).mockResolvedValue(eventOf(emailSetting(), smsSetting()))

        const result = await send({
          overrides: { email: { content: { subject: 'Hi', body: 'Hello' } } },
          augments: { email: { recipients: { cc: ['extra@gov.bc.ca'] } } },
        })
        expect(result.email?.recipients.cc).toEqual(['extra@gov.bc.ca'])
        expect(result.email?.content).toEqual({ subject: 'Hi', body: 'Hello' })
        expect(result.sms).toEqual({
          recipients: { to: ['+12505550123', '+16045550147'] },
          content: { templateId: 'sms-template' },
        })
      })
    })

    describe('with overrides and augments', () => {
      /** An event addressed to to, cc and bcc, with a CSTAR group on cc. */
      const addressedEvent = (setting: Partial<EventChannelSetting> = {}) =>
        eventWith({
          recipients: [
            recipient(EventRecipientKind.TO, 'to@gov.bc.ca'),
            recipient(EventRecipientKind.CC, 'cc@gov.bc.ca'),
            recipient(EventRecipientKind.BCC, 'bcc@gov.bc.ca'),
          ] as any,
          cstarGroups: [group(EventRecipientKind.CC, 'group-cc')] as any,
          ...setting,
        })

      beforeEach(() => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(addressedEvent())
        vi.mocked(cstarApiClient.getGroupMemberEmailsAsServiceAccount).mockResolvedValue([
          'member@gov.bc.ca',
        ])
        vi.mocked(templatesRepository.findById).mockResolvedValue({
          channelCode: NotificationChannel.EMAIL,
        } as any)
      })

      const send = (adjustments: EventSendAdjustments, params?: Record<string, unknown>) =>
        resolver.resolveSend('tenant-id', 'event-id', params, cstarTenantId, adjustments)

      it('replaces only the overridden list, without looking up its groups', async () => {
        const result = await send({
          overrides: { email: { recipients: { cc: ['override@gov.bc.ca'] } } },
        })

        expect(result.email?.recipients).toEqual({
          to: ['to@gov.bc.ca'],
          cc: ['override@gov.bc.ca'],
          bcc: ['bcc@gov.bc.ca'],
        })
        expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).not.toHaveBeenCalled()
      })

      it('empties a list overridden with []', async () => {
        const result = await send({ overrides: { email: { recipients: { bcc: [] } } } })
        expect(result.email?.recipients.bcc).toBeUndefined()
        expect(result.email?.recipients.to).toEqual(['to@gov.bc.ca'])
      })

      it("adds augmented addresses to the event's lists", async () => {
        const result = await send({
          augments: { email: { recipients: { cc: ['extra@gov.bc.ca'] } } },
        })

        expect(result.email?.recipients.cc).toEqual([
          'cc@gov.bc.ca',
          'member@gov.bc.ca',
          'extra@gov.bc.ca',
        ])
      })

      it('removes duplicates across overrides, augments and the event, keeping the first list', async () => {
        const result = await send({
          overrides: { email: { recipients: { cc: ['same@gov.bc.ca'] } } },
          augments: { email: { recipients: { to: ['Same@gov.bc.ca'], bcc: ['to@gov.bc.ca'] } } },
        })

        expect(result.email?.recipients).toEqual({
          to: ['to@gov.bc.ca', 'Same@gov.bc.ca'],
          bcc: ['bcc@gov.bc.ca'],
        })
      })

      it('replaces the content and schedule, leaving the params as sent', async () => {
        const content = { subject: 'Hi {{name}}', body: 'Hello', renderer: 'handlebars' } as const
        const result = await send(
          { overrides: { email: { content, delayedSend: '2026-12-10T09:00:00Z' } } },
          { name: 'Ada', program: 'Fund' },
        )

        expect(result.params).toEqual({ name: 'Ada', program: 'Fund' })
        expect(result.email?.content).toEqual(content)
        expect(result.email?.delayedSend).toBe('2026-12-10T09:00:00Z')
      })

      it('sends an event without a template when the content is overridden', async () => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(addressedEvent({ templateId: null }))
        const result = await send({ overrides: { email: { content: { templateId: 'other-id' } } } })
        expect(result.email?.content).toEqual({ templateId: 'other-id' })
        expect(templatesRepository.findById).toHaveBeenCalledWith('tenant-id', 'other-id')
      })

      it("refuses an overriding template that is not one of the tenant's", async () => {
        vi.mocked(templatesRepository.findById).mockResolvedValue(null)
        await expect(
          send({ overrides: { email: { content: { templateId: 'other-id' } } } }),
        ).rejects.toBeInstanceOf(NotFoundException)
      })

      it('refuses an overriding template for another channel', async () => {
        vi.mocked(templatesRepository.findById).mockResolvedValue({ channelCode: 'SMS' } as any)
        await expect(
          send({ overrides: { email: { content: { templateId: 'other-id' } } } }),
        ).rejects.toBeInstanceOf(BadRequestException)
      })

      it('still rejects an inactive event', async () => {
        vi.mocked(eventRepository.findOne).mockResolvedValue(addressedEvent({ active: false }))
        await expect(
          send({ overrides: { email: { content: { templateId: 'other-id' } } } }),
        ).rejects.toThrow('not active')
      })

      it('applies the recipient cap after augmenting', async () => {
        vi.mocked(configurationRepository.findOne).mockResolvedValue({
          config: { value: 4 },
        } as any)
        await expect(
          send({ augments: { email: { recipients: { to: ['extra@gov.bc.ca'] } } } }),
        ).rejects.toThrow('5 recipients, over the limit of 4')
      })

      it('refuses overrides that leave no recipients', async () => {
        await expect(
          send({ overrides: { email: { recipients: { to: [], cc: [], bcc: [] } } } }),
        ).rejects.toThrow('no recipients once its overrides and augments are applied')
      })

      it('refuses turning off the email when it is the only channel', async () => {
        await expect(send({ overrides: { email: {} } })).rejects.toThrow(
          'no channel left to send on once its overrides are applied',
        )
      })

      it('builds the same request as before when nothing is adjusted', async () => {
        const plain = await resolver.resolveSend('tenant-id', 'event-id', { a: 1 }, cstarTenantId)
        const empty = await send({}, { a: 1 })
        expect(empty).toEqual(plain)
        expect(plain.email).not.toHaveProperty('delayedSend')
      })
    })
  })

  describe('resolveEmailTestSend', () => {
    beforeEach(() => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({ recipients: [recipient(EventRecipientKind.TO, 'event@gov.bc.ca')] as any }),
      )
    })

    it("sends to the addresses given rather than the event's own recipients", async () => {
      const result = await resolver.resolveEmailTestSend(
        'tenant-id',
        'event-id',
        { name: 'Ada' },
        {
          to: ['me@gov.bc.ca'],
        },
      )

      expect(result).toEqual({
        params: { name: 'Ada' },
        email: {
          recipients: { to: ['me@gov.bc.ca'] },
          content: { templateId: 'template-id' },
        },
      })
      // The event's own recipients must not receive a test.
      expect(JSON.stringify(result)).not.toContain('event@gov.bc.ca')
    })

    it('does not expand CSTAR groups', async () => {
      await resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
        to: ['me@gov.bc.ca'],
      })

      expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).not.toHaveBeenCalled()
    })

    it('sends only the email test, even when the event also sends SMS', async () => {
      vi.mocked(featureFlagService.getFlagsForTenant).mockResolvedValue({
        [FeatureFlagCode.SMS_NOTIFICATIONS]: true,
      })
      const event = eventWith({})
      event.channelSettings.push({
        channelCode: NotificationChannel.SMS,
        isDeleted: false,
        active: true,
        templateId: 'sms-template',
        recipients: [recipient(EventRecipientKind.TO, '+12505550123')],
      } as unknown as EventChannelSetting)
      vi.mocked(eventRepository.findOne).mockResolvedValue(event)

      const result = await resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
        to: ['me@gov.bc.ca'],
      })

      expect(result).not.toHaveProperty('sms')
      expect(result.email?.content).toEqual({ templateId: 'template-id' })
    })

    // Verification is a pass-through until there is a team member list to check against.
    it('sends to an address that is not the caller', async () => {
      const result = await resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
        to: ['someone.else@gov.bc.ca'],
      })

      expect(result.email?.recipients.to).toEqual(['someone.else@gov.bc.ca'])
    })

    it('passes merge rows through as a mail merge, so each row renders on its own', async () => {
      const mergeArray = [
        ['to', 'name'],
        ['one@gov.bc.ca', 'Ada'],
        ['two@gov.bc.ca', 'Grace'],
      ]

      const result = await resolver.resolveEmailTestSend(
        'tenant-id',
        'event-id',
        { name: 'fallback' },
        { mergeArray },
      )

      expect(result.email?.recipients).toEqual({ mergeArray })
      // A merge addresses its rows, so there is no to list to contradict them.
      expect(result.email?.recipients.to).toBeUndefined()
      expect(JSON.stringify(result)).not.toContain('event@gov.bc.ca')
    })

    it('keeps merge rows whatever column the address sits in', async () => {
      const result = await resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
        mergeArray: [
          ['name', 'to'],
          ['Ada', 'one@gov.bc.ca'],
        ],
      })

      expect(result.email?.recipients.mergeArray).toEqual([
        ['name', 'to'],
        ['Ada', 'one@gov.bc.ca'],
      ])
    })

    // Nothing is rejected yet, so these stub the rule to prove the request fails rather than
    // sending to whoever is left.
    describe('when an address is not permitted', () => {
      let rule: MockInstance | undefined

      const reject = (address: string) => {
        rule = vi
          .spyOn(resolver as any, 'verifyTestRecipients')
          .mockImplementation((addresses: any) =>
            (addresses as string[]).filter((candidate) => candidate === address),
          )
      }

      // clearAllMocks leaves a spy's implementation in place, and every other test here expects
      // the real rule.
      afterEach(() => rule?.mockRestore())

      it('fails the send rather than sending to the addresses that are permitted', async () => {
        reject('blocked@gov.bc.ca')

        await expect(
          resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
            to: ['ok@gov.bc.ca', 'blocked@gov.bc.ca'],
          }),
        ).rejects.toBeInstanceOf(ForbiddenException)
      })

      it('names the addresses that were rejected, so they can be removed', async () => {
        reject('blocked@gov.bc.ca')

        await expect(
          resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
            to: ['blocked@gov.bc.ca'],
          }),
        ).rejects.toThrow(/blocked@gov\.bc\.ca/)
      })

      it('fails a merge rather than dropping the row it sits on', async () => {
        reject('blocked@gov.bc.ca')

        await expect(
          resolver.resolveEmailTestSend('tenant-id', 'event-id', undefined, {
            mergeArray: [
              ['name', 'to'],
              ['Ada', 'ok@gov.bc.ca'],
              ['Grace', 'blocked@gov.bc.ca'],
            ],
          }),
        ).rejects.toBeInstanceOf(ForbiddenException)
      })
    })
  })

  describe('resolveSmsTestSend', () => {
    /** The default active email channel plus an SMS channel with its own number. */
    const eventWithSms = (sms: Partial<EventChannelSetting> = {}) => {
      const event = eventWith({
        recipients: [recipient(EventRecipientKind.TO, 'event@gov.bc.ca')] as any,
      })
      event.channelSettings.push({
        channelCode: NotificationChannel.SMS,
        isDeleted: false,
        active: true,
        templateId: 'sms-template',
        recipients: [recipient(EventRecipientKind.TO, '+12505550199')],
        ...sms,
      } as unknown as EventChannelSetting)
      return event
    }

    beforeEach(() => {
      vi.mocked(featureFlagService.getFlagsForTenant).mockResolvedValue({
        [FeatureFlagCode.SMS_NOTIFICATIONS]: true,
      })
      vi.mocked(eventRepository.findOne).mockResolvedValue(eventWithSms())
    })

    it("sends only the SMS, to the numbers given rather than the event's own", async () => {
      const result = await resolver.resolveSmsTestSend(
        'tenant-id',
        'event-id',
        { name: 'Ada' },
        { to: ['+12505550123'] },
      )

      expect(result).toEqual({
        params: { name: 'Ada' },
        sms: {
          recipients: { to: ['+12505550123'] },
          content: { templateId: 'sms-template' },
        },
      })
      expect(JSON.stringify(result)).not.toContain('+12505550199')
      expect(JSON.stringify(result)).not.toContain('event@gov.bc.ca')
    })

    it('normalises the numbers and sends one message per phone', async () => {
      const result = await resolver.resolveSmsTestSend('tenant-id', 'event-id', undefined, {
        to: ['250 555 0123', '+12505550123', '(604) 555-0147'],
      })

      expect(result.sms?.recipients.to).toEqual(['+12505550123', '+16045550147'])
    })

    it('passes merge rows through as a mail merge', async () => {
      const mergeArray = [
        ['to', 'name'],
        ['+12505550123', 'Ada'],
      ]

      const result = await resolver.resolveSmsTestSend('tenant-id', 'event-id', undefined, {
        mergeArray,
      })

      expect(result.sms?.recipients).toEqual({ mergeArray })
    })

    it('refuses an SMS test when the tenant does not have SMS, before looking up the event', async () => {
      vi.mocked(featureFlagService.getFlagsForTenant).mockResolvedValue({})

      await expect(
        resolver.resolveSmsTestSend('tenant-id', 'event-id', undefined, { to: ['+12505550123'] }),
      ).rejects.toMatchObject({
        status: 403,
        message: 'SMS notifications are not enabled for this tenant',
      })
      expect(eventRepository.findOne).not.toHaveBeenCalled()
    })

    it.each([
      [
        'has no SMS settings',
        eventWith({}),
        'This event has no SMS notification settings to send with.',
      ],
      [
        'has an inactive SMS',
        eventWithSms({ active: false }),
        'This event’s SMS notification is not active.',
      ],
      [
        'has no SMS template',
        eventWithSms({ templateId: null }),
        'This event’s SMS notification has no template.',
      ],
    ])('refuses an event that %s', async (_case, event, message) => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(event)

      const sent = resolver.resolveSmsTestSend('tenant-id', 'event-id', undefined, {
        to: ['+12505550123'],
      })

      await expect(sent).rejects.toBeInstanceOf(UnprocessableEntityException)
      await expect(sent).rejects.toThrow(message)
    })

    it('tests the SMS when the email is inactive', async () => {
      const event = eventWithSms()
      event.channelSettings[0].active = false
      vi.mocked(eventRepository.findOne).mockResolvedValue(event)

      const result = await resolver.resolveSmsTestSend('tenant-id', 'event-id', undefined, {
        to: ['+12505550123'],
      })

      expect(result.sms?.recipients.to).toEqual(['+12505550123'])
    })

    it('fails the send when a number is not permitted', async () => {
      const rule = vi
        .spyOn(resolver as any, 'verifyTestRecipients')
        .mockImplementation((numbers: any) =>
          (numbers as string[]).filter((number) => number === '+12505550123'),
        )

      try {
        // Checked once normalised, so the rule sees one form of each number.
        await expect(
          resolver.resolveSmsTestSend('tenant-id', 'event-id', undefined, {
            to: ['250 555 0123'],
          }),
        ).rejects.toThrow(/\+12505550123/)
      } finally {
        rule.mockRestore()
      }
    })
  })

  describe('findEmailSendSettings', () => {
    it("returns the event's sender and header", async () => {
      vi.mocked(channelSettingRepository.findOne).mockResolvedValue({
        senderEmail: 'permits@gov.bc.ca',
        useCustomHeader: true,
        headerLogoId: 'logo-id',
        headerTitle: 'Permits',
      } as EventChannelSetting)

      await expect(resolver.findEmailSendSettings('event-id')).resolves.toEqual({
        senderEmail: 'permits@gov.bc.ca',
        useCustomHeader: true,
        headerLogoId: 'logo-id',
        headerTitle: 'Permits',
      })
    })

    it('returns null when the event no longer has an email channel', async () => {
      vi.mocked(channelSettingRepository.findOne).mockResolvedValue(null)

      await expect(resolver.findEmailSendSettings('event-id')).resolves.toBeNull()
    })
  })
})
