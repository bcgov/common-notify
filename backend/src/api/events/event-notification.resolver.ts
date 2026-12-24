import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Raw, Repository } from 'typeorm'
import { NotifyEvent } from './entities/event.entity'
import { EventChannelSetting } from './entities/event-channel-setting.entity'
import { NotifyConfiguration } from '../notification/entities/configuration.entity'
import { CstarApiClient } from '../../services/cstar/cstar-api.client'
import { TemplatesRepository } from '../templates/templates.repository'
import { EventRecipientKind } from '../../enum/event-recipient-kind.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { FeatureFlagCode } from '../../enum/feature-flag-code.enum'
import { FeatureFlagService } from '../feature-flag/feature-flag.service'
import type { NotifySimpleRequest } from '../notify/schemas/notify-simple-request'
import type {
  EventChannelValues,
  EventEmailOverride,
  EventRecipientLists,
  EventSendAdjustments,
  EventSmsOverride,
  EventSmsRecipients,
} from '../notify/schemas/notify-event-overrides'
import { PhoneNumberService } from '../notify/services/phone-number.service'

/** `{}`: the README's way of turning a channel off for one send. */
const isEmptyOverride = (override?: object): boolean =>
  !!override && Object.values(override).every((value) => value === undefined)

/**
 * Mistakes in the request itself, checked before anything is looked up: adding to a channel the
 * same request turns off.
 */
function assertConsistentAdjustments({ overrides, augments }: EventSendAdjustments): void {
  if (isEmptyOverride(overrides?.email) && augments?.email) {
    throw new UnprocessableEntityException(
      'augments.email adds to an email that overrides.email: {} turns off.',
    )
  }
  if (isEmptyOverride(overrides?.sms) && augments?.sms) {
    throw new UnprocessableEntityException(
      'augments.sms adds to an SMS that overrides.sms: {} turns off.',
    )
  }
}

/**
 * The pipeline holds one send to one schedule, so when both channels are sent they must agree on
 * it: delayed to the same moment, or not delayed. A delay on one channel alone would otherwise
 * hold the other. Compared as instants, since one moment can be written with different offsets.
 */
function assertOneSchedule(
  overrides: EventSendAdjustments['overrides'],
  sendEmail: boolean,
  sendSms: boolean,
): void {
  const emailDelay = overrides?.email?.delayedSend
  const smsDelay = overrides?.sms?.delayedSend
  if (!sendEmail || !sendSms || (emailDelay === undefined && smsDelay === undefined)) return
  const sameMoment =
    emailDelay !== undefined &&
    smsDelay !== undefined &&
    new Date(emailDelay).getTime() === new Date(smsDelay).getTime()
  if (!sameMoment) {
    throw new BadRequestException([
      'overrides.email.delayedSend and overrides.sms.delayedSend must be the same moment when both ' +
        'channels are sent: one send has one schedule',
    ])
  }
}

/** A channel section's `params`, only when the caller gave some. */
const channelParams = (values?: EventChannelValues) =>
  values?.params ? { params: values.params } : {}

/** Global cap on recipients per channel, seeded by V62. Mirrors EventsService. */
const MAX_RECIPIENTS_KEY = 'event_max_recipients'
const DEFAULT_MAX_RECIPIENTS = 100

/**
 * Who a test send is addressed to: a plain list, or merge rows carrying a value set per row.
 * A merge row's values override `params`, which is how each recipient gets a different message.
 */
export type TestRecipients = { to: string[] } | { mergeArray: string[][] }

/** The pieces of an event's email settings the delivery worker reads back at send time. */
export interface EventEmailSendSettings {
  senderEmail: string | null
  useCustomHeader: boolean
  headerLogoId: string | null
  headerTitle: string | null
}

/**
 * Turns an event into a notification request.
 *
 * An event names a template, a sender, a header and a set of recipients; the send pipeline takes
 * a NotifySimpleRequest. This resolves one into the other so that everything downstream of
 * NotifySubmissionService - validation, limits, the queue, the workers - handles an event send with
 * no knowledge that an event was involved.
 *
 * It runs at accept time in order to expand any existing CSTAR groups into recipient emails.
 *
 * Kept apart from EventsService, which is about configuring events rather than sending them, so
 * that the queue module can read an event's send settings without pulling in the CSTAR, logo and
 * template dependencies that the configuration surface needs.
 */
@Injectable()
export class EventNotificationResolver {
  private readonly logger = new Logger(EventNotificationResolver.name)

  constructor(
    @InjectRepository(NotifyEvent)
    private readonly eventRepository: Repository<NotifyEvent>,
    @InjectRepository(EventChannelSetting)
    private readonly channelSettingRepository: Repository<EventChannelSetting>,
    @InjectRepository(NotifyConfiguration)
    private readonly configurationRepository: Repository<NotifyConfiguration>,
    private readonly cstarApiClient: CstarApiClient,
    private readonly templatesRepository: TemplatesRepository,
    private readonly featureFlagService: FeatureFlagService,
    private readonly phoneNumberService: PhoneNumberService,
  ) {}

  /** Resolve only within the authenticated tenant; never expose another tenant's event. */
  async resolveEventId(tenantId: string, notificationEventType: string): Promise<string> {
    const event = await this.eventRepository.findOne({
      where: {
        tenantId,
        isDeleted: false,
        notificationEventType: Raw((column) => `LOWER(${column}) = :notificationEventType`, {
          notificationEventType: notificationEventType.trim().toLowerCase(),
        }),
      },
    })
    if (!event) throw new NotFoundException('Event not found')
    return event.id
  }

  /**
   * Full send: one section per channel the event sends on - every active channel, except SMS when
   * the tenant does not have SMS turned on. Uses the recipients saved to the event, changed by any
   * `adjustments` the caller supplied. An overridden list replaces the event's list (its CSTAR
   * groups are not looked up); an augmented list is added to whatever the list then holds. An
   * override of `{}` turns that channel off for this send.
   */
  async resolveSend(
    tenantId: string,
    eventId: string,
    params: Record<string, unknown> | undefined,
    cstarTenantId: string,
    adjustments: EventSendAdjustments = {},
  ): Promise<NotifySimpleRequest> {
    const { overrides, augments } = adjustments
    const emailOverride = overrides?.email
    const smsOverride = overrides?.sms
    const emailAugment = augments?.email?.recipients
    const smsAugment = augments?.sms?.recipients
    assertConsistentAdjustments(adjustments)

    const event = await this.findEvent(tenantId, eventId)
    const { emailSetting, smsSetting, sendEmail, sendSms } = await this.channelsToSend(
      tenantId,
      event,
      adjustments,
    )
    assertOneSchedule(overrides, sendEmail, sendSms)

    // Each channel's own params go on its section, where the pipeline merges them over the
    // shared params for that channel alone. Params for a channel that is not sent are dropped.
    const maxRecipients = await this.getMaxRecipients()
    return {
      params,
      ...(sendEmail && {
        email: {
          ...(await this.resolveEmail(
            tenantId,
            emailSetting!,
            cstarTenantId,
            maxRecipients,
            emailOverride,
            emailAugment,
          )),
          ...channelParams(adjustments.email),
        },
      }),
      ...(sendSms && {
        sms: {
          ...(await this.resolveSms(tenantId, smsSetting!, maxRecipients, smsOverride, smsAugment)),
          ...channelParams(adjustments.sms),
        },
      }),
    } as NotifySimpleRequest
  }

  /**
   * Which of the event's channels a full send goes out on. Adjusting a channel is asking for it to
   * be sent, so one that cannot be is an error rather than a channel to skip. Turning a channel
   * off with `{}` is not adjusting it.
   */
  private async channelsToSend(
    tenantId: string,
    event: NotifyEvent,
    { overrides, augments }: EventSendAdjustments,
  ): Promise<{
    emailSetting?: EventChannelSetting
    smsSetting?: EventChannelSetting
    sendEmail: boolean
    sendSms: boolean
  }> {
    const skipEmail = isEmptyOverride(overrides?.email)
    const skipSms = isEmptyOverride(overrides?.sms)
    const emailAdjusted = !skipEmail && !!(overrides?.email || augments?.email?.recipients)
    const smsAdjusted = !skipSms && !!(overrides?.sms || augments?.sms?.recipients)

    const emailSetting = this.liveSetting(event, NotificationChannel.EMAIL)
    const smsSetting = this.liveSetting(event, NotificationChannel.SMS)

    if (emailAdjusted) this.assertChannelActive(emailSetting, 'email')
    if (smsAdjusted) {
      if (!(await this.isSmsEnabled(tenantId))) {
        throw new ForbiddenException('SMS notifications are not enabled for this tenant')
      }
      this.assertChannelActive(smsSetting, 'SMS')
    }

    const sendEmail = !skipEmail && !!emailSetting?.active
    const sendSms =
      !skipSms && !!smsSetting?.active && (smsAdjusted || (await this.isSmsEnabled(tenantId)))
    if (!sendEmail && !sendSms) {
      throw new UnprocessableEntityException(
        skipEmail || skipSms
          ? 'This send has no channel left to send on once its overrides are applied.'
          : 'This event has no active channel to send on. Turn on its email or SMS notification.',
      )
    }
    return { emailSetting, smsSetting, sendEmail, sendSms }
  }

  /** The email section of a full send: the event's lists, with the caller's adjustments applied. */
  private async resolveEmail(
    tenantId: string,
    setting: EventChannelSetting,
    cstarTenantId: string,
    maxRecipients: number,
    override?: EventEmailOverride,
    augment?: EventRecipientLists,
  ): Promise<NotifySimpleRequest['email']> {
    if (!override?.content && !setting.templateId) {
      throw new UnprocessableEntityException('This event has no template to send.')
    }
    if (override?.content?.templateId) {
      await this.assertTemplate(tenantId, override.content.templateId, NotificationChannel.EMAIL)
    }

    // A group on more than one list is looked up only for the first, since the dedupe below
    // would drop its members from the later lists anyway.
    const resolvedGroupIds = new Set<string>()
    const listOf = async (kind: EventRecipientKind, key: keyof EventRecipientLists) => {
      const base =
        override?.recipients?.[key] ??
        (await this.recipientsOfKind(setting, kind, cstarTenantId, resolvedGroupIds))
      return [...base, ...(augment?.[key] ?? [])]
    }
    const to = await listOf(EventRecipientKind.TO, 'to')
    const cc = await listOf(EventRecipientKind.CC, 'cc')
    const bcc = await listOf(EventRecipientKind.BCC, 'bcc')

    // Someone can sit in a typed-in address and in a group, or in two groups addressed by
    // different lists. They should be written to once, on the most prominent list that names
    // them - being on To and Bcc is a contradiction, and To is the one the event meant.
    const seen = new Set<string>()
    const dedupe = (addresses: string[]): string[] =>
      addresses.filter((address) => {
        const key = address.toLowerCase()
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })

    const recipients = { to: dedupe(to), cc: dedupe(cc), bcc: dedupe(bcc) }
    const total = recipients.to.length + recipients.cc.length + recipients.bcc.length

    if (total === 0) {
      throw new UnprocessableEntityException(
        override?.recipients || augment
          ? 'This send has no recipients once its overrides and augments are applied.'
          : 'This event has no recipients to send to. Its CSTAR groups resolved to nobody.',
      )
    }

    // The save-time cap deliberately counts only typed-in addresses, because how many people a
    // group stands for is unknowable then. Here it is known, so this is where the cap means
    // something.
    if (total > maxRecipients) {
      throw new UnprocessableEntityException(
        `This event resolves to ${total} recipients, over the limit of ${maxRecipients}.`,
      )
    }

    return this.toEmailSection(setting, recipients, override)
  }

  /**
   * The SMS section of a full send: the event's To list, or the caller's replacement, plus any
   * augmented numbers. Every number is normalised to E.164 so that the same phone written two
   * ways is sent one message. Capped again here because the cap can have been lowered since the
   * event was saved, and augments add to it.
   */
  private async resolveSms(
    tenantId: string,
    setting: EventChannelSetting,
    maxRecipients: number,
    override?: EventSmsOverride,
    augment?: EventSmsRecipients,
  ): Promise<NotifySimpleRequest['sms']> {
    if (!override?.content && !setting.templateId) {
      throw new UnprocessableEntityException('This event’s SMS notification has no template.')
    }
    if (override?.content?.templateId) {
      await this.assertTemplate(tenantId, override.content.templateId, NotificationChannel.SMS)
    }

    const saved = (setting.recipients ?? [])
      .filter((recipient) => !recipient.isDeleted && recipient.kind === EventRecipientKind.TO)
      .map((recipient) => recipient.address)
    const numbers = [...(override?.recipients?.to ?? saved), ...(augment?.to ?? [])].map(
      (number) => this.phoneNumberService.normalize(number) ?? number,
    )
    const to = [...new Set(numbers)]

    if (to.length === 0) {
      throw new UnprocessableEntityException(
        override?.recipients || augment
          ? 'This send has no SMS recipients once its overrides and augments are applied.'
          : 'This event’s SMS notification has no recipients.',
      )
    }
    if (to.length > maxRecipients) {
      throw new UnprocessableEntityException(
        `This event’s SMS notification has ${to.length} recipients, over the limit of ${maxRecipients}.`,
      )
    }
    return {
      recipients: { to },
      content: override?.content ?? { templateId: setting.templateId as string },
      ...(override?.delayedSend !== undefined && { delayedSend: override.delayedSend }),
    } as NotifySimpleRequest['sms']
  }

  /**
   * Email test send: the event's email, sent to the recipients given rather than the event's own,
   * and only if every one of them is permitted. One address that is not fails the request. Never
   * includes an SMS, whatever the event's SMS settings.
   */
  async resolveEmailTestSend(
    tenantId: string,
    eventId: string,
    params: Record<string, unknown> | undefined,
    recipients: TestRecipients,
  ): Promise<NotifySimpleRequest> {
    const setting = await this.findSendableSetting(tenantId, eventId, NotificationChannel.EMAIL)
    this.assertTestRecipientsPermitted(recipients)
    return { params, email: this.toEmailSection(setting, recipients) } as NotifySimpleRequest
  }

  /**
   * SMS test send: the SMS counterpart of resolveEmailTestSend. Never includes an email. Listed
   * numbers are normalised to E.164 and deduplicated, as a full send's are; merge rows are left
   * to the merge pipeline, which validates and normalises each row's number.
   */
  async resolveSmsTestSend(
    tenantId: string,
    eventId: string,
    params: Record<string, unknown> | undefined,
    recipients: TestRecipients,
  ): Promise<NotifySimpleRequest> {
    const setting = await this.findSendableSetting(tenantId, eventId, NotificationChannel.SMS)
    const normalised: TestRecipients =
      'mergeArray' in recipients
        ? recipients
        : {
            to: [
              ...new Set(
                recipients.to.map((number) => this.phoneNumberService.normalize(number) ?? number),
              ),
            ],
          }
    this.assertTestRecipientsPermitted(normalised)
    return {
      params,
      sms: { recipients: normalised, content: { templateId: setting.templateId as string } },
    } as NotifySimpleRequest
  }

  /** Fails fast if any of a test's recipients may not be sent a test. */
  private assertTestRecipientsPermitted(recipients: TestRecipients): void {
    // A merge addresses its own rows, so the addresses sit in each row's "to" column rather than
    // in a list of their own.
    let addresses: string[]
    if ('mergeArray' in recipients) {
      const [header, ...rows] = recipients.mergeArray
      // Guaranteed present by the mergeArray validator on the request.
      const toColumn = header.findIndex((column) => column.trim().toLowerCase() === 'to')
      addresses = rows.map((row) => row[toColumn])
    } else {
      addresses = recipients.to
    }

    const rejected = this.verifyTestRecipients(addresses)
    if (rejected.length > 0) {
      throw new ForbiddenException(
        `A test notification cannot be sent to ${rejected.join(', ')}. ` +
          'Remove them and send the test again.',
      )
    }
  }

  /**
   * The event's sender and header, for the delivery worker. Returns null when the request was
   * not event-sourced or the event has since been deleted, which leaves the tenant defaults in
   * place rather than failing the send.
   */
  async findEmailSendSettings(eventId: string): Promise<EventEmailSendSettings | null> {
    const setting = await this.channelSettingRepository.findOne({
      where: {
        eventId,
        channelCode: NotificationChannel.EMAIL,
        isDeleted: false,
      },
    })

    if (!setting) return null

    return {
      senderEmail: setting.senderEmail,
      useCustomHeader: setting.useCustomHeader,
      headerLogoId: setting.headerLogoId,
      headerTitle: setting.headerTitle,
    }
  }

  /**
   * The addresses out of those given that a test may not be sent to. What makes an address
   * permitted is TBD, so nothing is rejected yet.
   */
  private verifyTestRecipients(_addresses: string[]): string[] {
    return []
  }

  /**
   * The event's live setting for one channel, or the reason a test cannot be sent on it. SMS is
   * refused outright when the tenant does not have it turned on, before the event is looked up.
   */
  private async findSendableSetting(
    tenantId: string,
    eventId: string,
    channel: NotificationChannel.EMAIL | NotificationChannel.SMS,
  ): Promise<EventChannelSetting> {
    const isSms = channel === NotificationChannel.SMS
    if (isSms && !(await this.isSmsEnabled(tenantId))) {
      throw new ForbiddenException('SMS notifications are not enabled for this tenant')
    }

    const event = await this.findEvent(tenantId, eventId)
    const setting = this.liveSetting(event, channel)
    this.assertChannelActive(setting, isSms ? 'SMS' : 'email')

    if (!setting.templateId) {
      throw new UnprocessableEntityException(
        isSms
          ? 'This event’s SMS notification has no template.'
          : 'This event has no template to send.',
      )
    }

    return setting
  }

  /** The tenant's live event, with every channel's recipients and groups. */
  private async findEvent(tenantId: string, eventId: string): Promise<NotifyEvent> {
    const event = await this.eventRepository.findOne({
      where: { id: eventId, tenantId, isDeleted: false },
      relations: { channelSettings: { recipients: true, cstarGroups: true } },
    })

    if (!event) {
      throw new NotFoundException(`Event ${eventId} not found`)
    }

    return event
  }

  private liveSetting(
    event: NotifyEvent,
    channel: NotificationChannel,
  ): EventChannelSetting | undefined {
    return (event.channelSettings ?? []).find(
      (candidate) => candidate.channelCode === channel && !candidate.isDeleted,
    )
  }

  private assertChannelActive(
    setting: EventChannelSetting | undefined,
    label: 'email' | 'SMS',
  ): asserts setting is EventChannelSetting {
    if (!setting) {
      throw new UnprocessableEntityException(
        `This event has no ${label} notification settings to send with.`,
      )
    }

    if (!setting.active) {
      throw new UnprocessableEntityException(`This event’s ${label} notification is not active.`)
    }
  }

  private async isSmsEnabled(tenantId: string): Promise<boolean> {
    const flags = await this.featureFlagService.getFlagsForTenant(tenantId)
    return flags[FeatureFlagCode.SMS_NOTIFICATIONS] ?? false
  }

  /** A template a caller swaps in must be one of the tenant's own templates for that channel. */
  private async assertTemplate(
    tenantId: string,
    templateId: string,
    channel: NotificationChannel.EMAIL | NotificationChannel.SMS,
  ): Promise<void> {
    const template = await this.templatesRepository.findById(tenantId, templateId)
    if (!template) throw new NotFoundException(`Template ${templateId} not found`)
    if (template.channelCode !== channel) {
      const field = channel === NotificationChannel.EMAIL ? 'email' : 'sms'
      throw new BadRequestException([
        `overrides.${field}.content.templateId must reference an ${channel} template`,
      ])
    }
  }

  /**
   * One list's typed-in addresses, plus the members of every CSTAR group it addresses that is
   * not already in `resolvedGroupIds`. The groups it looks up are added to that set.
   */
  private async recipientsOfKind(
    setting: EventChannelSetting,
    kind: EventRecipientKind,
    cstarTenantId: string,
    resolvedGroupIds: Set<string>,
  ): Promise<string[]> {
    const addresses = (setting.recipients ?? [])
      .filter((recipient) => !recipient.isDeleted && recipient.kind === kind)
      .map((recipient) => recipient.address)

    const groupIds = [
      ...new Set(
        (setting.cstarGroups ?? [])
          .filter((group) => !group.isDeleted && group.kind === kind)
          .map((group) => group.cstarGroupId)
          .filter((groupId) => !resolvedGroupIds.has(groupId)),
      ),
    ]
    groupIds.forEach((groupId) => resolvedGroupIds.add(groupId))

    if (groupIds.length === 0) return addresses

    // A CSTAR failure fails the request: sending to fewer people than the event was configured
    // for is worse than not sending. A refused read is reworded so the sender knows to check
    // the event's groups; every other failure passes through as it is.
    let members: string[]
    try {
      members = await this.cstarApiClient.getGroupMemberEmailsAsServiceAccount(
        cstarTenantId,
        groupIds,
      )
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error
      throw new UnprocessableEntityException(
        `This event's CSTAR groups could not be read: ${error.message}. A group may have been ` +
          "deleted in CSTAR, or Notify's service account may not have access to it. Check the " +
          "event's recipients.",
      )
    }

    this.logger.debug(
      `Resolved ${groupIds.length} CSTAR group(s) for ${kind} to ${members.length} address(es)`,
    )

    return [...addresses, ...members]
  }

  /** The email section the send pipeline takes, with any content or schedule the caller overrode. */
  private toEmailSection(
    setting: EventChannelSetting,
    recipients: { to: string[]; cc?: string[]; bcc?: string[] } | { mergeArray: string[][] },
    override?: EventEmailOverride,
  ): NotifySimpleRequest['email'] {
    return {
      recipients:
        'mergeArray' in recipients
          ? { mergeArray: recipients.mergeArray }
          : {
              to: recipients.to,
              ...(recipients.cc?.length ? { cc: recipients.cc } : {}),
              ...(recipients.bcc?.length ? { bcc: recipients.bcc } : {}),
            },
      // The sender and the header are not carried here: they have no home on this schema, and
      // adding one would expose them on the public send routes that share it. The request
      // records its event instead, and the delivery worker reads them back from that.
      content: override?.content ?? { templateId: setting.templateId as string },
      ...(override?.delayedSend !== undefined && { delayedSend: override.delayedSend }),
    } as NotifySimpleRequest['email']
  }

  /**
   * Global recipient cap from notify.configuration, seeded by V62. An unreadable or nonsensical
   * value falls back to the default rather than failing the send, matching EventsService.
   */
  private async getMaxRecipients(): Promise<number> {
    try {
      const row = await this.configurationRepository.findOne({ where: { key: MAX_RECIPIENTS_KEY } })
      const value = Number(row?.config?.value)
      return Number.isFinite(value) && value > 0 ? value : DEFAULT_MAX_RECIPIENTS
    } catch (error) {
      this.logger.warn(
        `Failed to read ${MAX_RECIPIENTS_KEY} configuration, using default ${DEFAULT_MAX_RECIPIENTS}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return DEFAULT_MAX_RECIPIENTS
    }
  }
}
