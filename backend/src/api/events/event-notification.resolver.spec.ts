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

  const resolver = new EventNotificationResolver(
    eventRepository,
    channelSettingRepository,
    configurationRepository,
    cstarApiClient,
    templatesRepository,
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

      it('replaces the content, schedule and params', async () => {
        const content = { subject: 'Hi {{name}}', body: 'Hello', renderer: 'handlebars' } as const
        const result = await send(
          {
            overrides: {
              email: {
                content,
                delayedSend: '2026-12-10T09:00:00Z',
                params: { name: 'Override' },
              },
            },
          },
          { name: 'Ada', program: 'Fund' },
        )

        expect(result.params).toEqual({ name: 'Override', program: 'Fund' })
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

      it('refuses an empty email override, which would suppress the only channel', async () => {
        await expect(send({ overrides: { email: {} } })).rejects.toBeInstanceOf(
          UnprocessableEntityException,
        )
        expect(eventRepository.findOne).not.toHaveBeenCalled()
      })

      it('builds the same request as before when nothing is adjusted', async () => {
        const plain = await resolver.resolveSend('tenant-id', 'event-id', { a: 1 }, cstarTenantId)
        const empty = await send({}, { a: 1 })
        expect(empty).toEqual(plain)
        expect(plain.email).not.toHaveProperty('delayedSend')
      })
    })
  })

  describe('resolveTestSend', () => {
    beforeEach(() => {
      vi.mocked(eventRepository.findOne).mockResolvedValue(
        eventWith({ recipients: [recipient(EventRecipientKind.TO, 'event@gov.bc.ca')] as any }),
      )
    })

    it("sends to the addresses given rather than the event's own recipients", async () => {
      const result = await resolver.resolveTestSend(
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
      await resolver.resolveTestSend('tenant-id', 'event-id', undefined, {
        to: ['me@gov.bc.ca'],
      })

      expect(cstarApiClient.getGroupMemberEmailsAsServiceAccount).not.toHaveBeenCalled()
    })

    // Verification is a pass-through until there is a team member list to check against.
    it('sends to an address that is not the caller', async () => {
      const result = await resolver.resolveTestSend('tenant-id', 'event-id', undefined, {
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

      const result = await resolver.resolveTestSend(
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
      const result = await resolver.resolveTestSend('tenant-id', 'event-id', undefined, {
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
          resolver.resolveTestSend('tenant-id', 'event-id', undefined, {
            to: ['ok@gov.bc.ca', 'blocked@gov.bc.ca'],
          }),
        ).rejects.toBeInstanceOf(ForbiddenException)
      })

      it('names the addresses that were rejected, so they can be removed', async () => {
        reject('blocked@gov.bc.ca')

        await expect(
          resolver.resolveTestSend('tenant-id', 'event-id', undefined, {
            to: ['blocked@gov.bc.ca'],
          }),
        ).rejects.toThrow(/blocked@gov\.bc\.ca/)
      })

      it('fails a merge rather than dropping the row it sits on', async () => {
        reject('blocked@gov.bc.ca')

        await expect(
          resolver.resolveTestSend('tenant-id', 'event-id', undefined, {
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
