import { applyDecorators } from '@nestjs/common'
import { Type } from 'class-transformer'
import {
  Equals,
  IsDefined,
  IsOptional,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator'
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiSchema,
  getSchemaPath,
  PickType,
} from '@nestjs/swagger'
import { ApiOneOfOptional } from './api-one-of.decorator'
import {
  NotifyContent,
  NotifyEmailInlineContent,
  NotifySmsContent,
  NotifySmsInlineContent,
  NotifyTemplateContent,
} from './notify-content'
import { NotifyEmailRecipients } from './notify-email-recipients'
import { NotifySmsRecipients } from './notify-sms-recipients'
import { IsFutureDateString } from './validators/date-string.validator'
import { ValidateTemplateOrRenderer } from './validators/template-or-renderer.validator'

/** Recipient lists a caller can replace or add to on an event send. */
export interface EventRecipientLists {
  to?: string[]
  cc?: string[]
  bcc?: string[]
}

/**
 * What an API caller changes about an event's email for one send. Each field supplied replaces
 * the event's own value; anything omitted comes from the event.
 */
export interface EventEmailOverride {
  /** Each list supplied replaces that list only; [] empties it. */
  recipients?: EventRecipientLists
  /** Replaces the event's template as a whole: a templateId, or inline content. */
  content?: NotifyContent
  delayedSend?: string
}

/** The SMS recipient list a caller can replace or add to on an event send. */
export interface EventSmsRecipients {
  to?: string[]
}

/** What an API caller changes about an event's SMS for one send. As EventEmailOverride. */
export interface EventSmsOverride {
  recipients?: EventSmsRecipients
  /** Replaces the event's template as a whole: a templateId, or an inline body. */
  content?: NotifySmsContent
  delayedSend?: string
}

/** Values a caller supplies for one channel of an event send. */
export interface EventChannelValues {
  /** Merged over the send's top-level params, for this channel only. */
  params?: Record<string, unknown>
}

/**
 * Per-send changes to an event's settings. Overrides replace, augments add; an override of `{}`
 * turns that channel off for the send. `email` and `sms` carry each channel's own params.
 */
export interface EventSendAdjustments {
  overrides?: { email?: EventEmailOverride; sms?: EventSmsOverride }
  augments?: {
    email?: { recipients?: EventRecipientLists }
    sms?: { recipients?: EventSmsRecipients }
  }
  email?: EventChannelValues
  sms?: EventChannelValues
}

/**
 * Accepts the field only so it can be refused with a reason. Without it, forbidNonWhitelisted
 * would still refuse it, but only as "property should not exist". Not documented in Swagger.
 */
const NotSupported = (message: string) =>
  applyDecorators(
    ValidateIf((_object, value) => value !== undefined),
    Equals(undefined, { message }),
  )

/** Content that replaces the event's template has to render something, as notifysimple requires. */
const RendersSomething = () =>
  ValidateBy({
    name: 'rendersSomething',
    validator: {
      validate: (content: { templateId?: string; subject?: string; body?: string } | undefined) =>
        !content || !!(content.templateId || content.subject || content.body),
      defaultMessage: () => 'content must provide a templateId or inline content',
    },
  })

@ApiSchema({
  name: 'EventEmailRecipients',
  description: 'Recipient lists for one event send. Supply only the lists to change.',
})
export class NotifyEventEmailRecipients
  extends PickType(NotifyEmailRecipients, ['to', 'cc', 'bcc'] as const)
  implements EventRecipientLists
{
  @NotSupported('mergeArray is not supported on event sends')
  mergeArray?: never
}

@ApiSchema({
  name: 'EventEmailOverride',
  description:
    'Replaces parts of the event’s email for this send. Anything not supplied comes from the event.',
})
@ValidateTemplateOrRenderer()
@ApiExtraModels(NotifyTemplateContent, NotifyEmailInlineContent)
export class NotifyEventEmailOverride implements EventEmailOverride {
  @ApiPropertyOptional({
    type: NotifyEventEmailRecipients,
    description:
      'Each list supplied replaces the event’s list of that name, and an empty list clears it. ' +
      'The event’s CSTAR groups on a replaced list are not used.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventEmailRecipients)
  recipients?: NotifyEventEmailRecipients

  @ApiOneOfOptional({
    description: 'Replaces the event’s template: another stored email template, or inline content.',
    oneOf: [
      { $ref: getSchemaPath(NotifyTemplateContent) },
      { $ref: getSchemaPath(NotifyEmailInlineContent) },
    ],
  })
  @IsOptional()
  @ValidateNested()
  @RendersSomething()
  @Type(() => NotifyContent)
  content?: NotifyContent

  @ApiPropertyOptional({
    description:
      'Hold the message until this time. Accepts ISO 8601 and other common date formats.',
    example: '2027-06-01T16:00:00Z',
  })
  @IsOptional()
  @IsFutureDateString()
  delayedSend?: string

  @NotSupported('attachments are not supported on event sends')
  attachments?: never
}

@ApiSchema({
  name: 'EventSmsRecipients',
  description: 'The SMS recipient list for one event send.',
})
export class NotifyEventSmsRecipients
  extends PickType(NotifySmsRecipients, ['to'] as const)
  implements EventSmsRecipients
{
  @NotSupported('mergeArray is not supported on event sends')
  mergeArray?: never
}

@ApiSchema({
  name: 'EventSmsOverride',
  description:
    'Replaces parts of the event’s SMS for this send. Anything not supplied comes from the event.',
})
@ValidateTemplateOrRenderer()
@ApiExtraModels(NotifyTemplateContent, NotifySmsInlineContent)
export class NotifyEventSmsOverride implements EventSmsOverride {
  @ApiPropertyOptional({
    type: NotifyEventSmsRecipients,
    description: 'Replaces the event’s SMS recipients.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventSmsRecipients)
  recipients?: NotifyEventSmsRecipients

  @ApiOneOfOptional({
    description: 'Replaces the event’s template: another stored SMS template, or an inline body.',
    oneOf: [
      { $ref: getSchemaPath(NotifyTemplateContent) },
      { $ref: getSchemaPath(NotifySmsInlineContent) },
    ],
  })
  @IsOptional()
  @ValidateNested()
  @RendersSomething()
  @Type(() => NotifySmsContent)
  content?: NotifySmsContent

  @ApiPropertyOptional({
    description:
      'Hold the message until this time. One send has one schedule: when the email is ' +
      'overridden too, both must give the same time.',
    example: '2027-06-01T16:00:00Z',
  })
  @IsOptional()
  @IsFutureDateString()
  delayedSend?: string

  @NotSupported('attachments are not supported on event sends')
  attachments?: never
}

@ApiSchema({
  name: 'EventOverrides',
  description:
    'Replaces parts of the event’s settings for this send. An empty object for a channel ' +
    '(e.g. "sms": {}) turns that channel off for this send.',
})
export class NotifyEventOverrides {
  @ApiPropertyOptional({ type: NotifyEventEmailOverride })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventEmailOverride)
  email?: NotifyEventEmailOverride

  @ApiPropertyOptional({ type: NotifyEventSmsOverride })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventSmsOverride)
  sms?: NotifyEventSmsOverride
}

@ApiSchema({
  name: 'EventEmailAugment',
  description: 'Adds to the event’s email for this send.',
})
export class NotifyEventEmailAugment {
  @ApiProperty({
    type: NotifyEventEmailRecipients,
    description: 'Addresses added to the end of the event’s lists. Duplicates are sent once.',
  })
  @IsDefined()
  @ValidateNested()
  @Type(() => NotifyEventEmailRecipients)
  recipients: NotifyEventEmailRecipients
}

@ApiSchema({
  name: 'EventSmsAugment',
  description: 'Adds to the event’s SMS for this send.',
})
export class NotifyEventSmsAugment {
  @ApiProperty({
    type: NotifyEventSmsRecipients,
    description: 'Numbers added to the end of the event’s list. Duplicates are sent once.',
  })
  @IsDefined()
  @ValidateNested()
  @Type(() => NotifyEventSmsRecipients)
  recipients: NotifyEventSmsRecipients
}

@ApiSchema({
  name: 'EventAugments',
  description: 'Adds to the event’s settings for this send.',
})
export class NotifyEventAugments {
  @ApiPropertyOptional({ type: NotifyEventEmailAugment })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventEmailAugment)
  email?: NotifyEventEmailAugment

  @ApiPropertyOptional({ type: NotifyEventSmsAugment })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventSmsAugment)
  sms?: NotifyEventSmsAugment
}
