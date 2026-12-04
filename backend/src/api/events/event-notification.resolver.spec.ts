import { ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import type { MockInstance } from 'vitest'
import { Repository } from 'typeorm'
import { CstarApiClient } from '../../services/cstar/cstar-api.client'
import { EventRecipientKind } from '../../enum/event-recipient-kind.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { NotifyEvent } from './entities/event.entity'
import { EventChannelSetting } from './entities/event-channel-setting.entity'
import { NotifyConfiguration } from '../notification/entities/configuration.entity'
import { EventNotificationResolver } from './event-notification.resolver'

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

  const resolver = new EventNotificationResolver(
    eventRepository,
    channelSettingRepository,
    configurationRepository,
    cstarApiClient,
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
      const shortName = (query.where as any).eventShortName
      expect(shortName.objectLiteralParameters).toEqual({ eventShortName: 'permit-approved' })
      expect(shortName.getSql('event.event_short_name')).toBe(
        'LOWER(event.event_short_name) = :eventShortName',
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

  describe('resolveEventRef', () => {
    it('returns a UUID unchanged without a lookup', async () => {
      const id = '9b2d4e61-7c3a-4f8e-a1d5-2e6f0b8c4a17'
      expect(await resolver.resolveEventRef('tenant-id', id)).toBe(id)
      expect(eventRepository.findOne).not.toHaveBeenCalled()
    })

    it('resolves a short name within the tenant', async () => {
      vi.mocked(eventRepository.findOne).mockResolvedValue({ id: 'event-id' } as NotifyEvent)
      expect(await resolver.resolveEventRef('tenant-id', 'Permit-Approved')).toBe('event-id')
      const query = vi.mocked(eventRepository.findOne).mock.calls[0][0]
      expect(query.where).toMatchObject({ tenantId: 'tenant-id', isDeleted: false })
    })

    it.each(['bad_ref', 'double--hyphen', '-leading', 'a'.repeat(65)])(
      'rejects %s as 400 without a lookup',
      async (ref) => {
        await expect(resolver.resolveEventRef('tenant-id', ref)).rejects.toMatchObject({
          status: 400,
        })
        expect(eventRepository.findOne).not.toHaveBeenCalled()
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
