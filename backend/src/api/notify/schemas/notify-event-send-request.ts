import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Validate,
  ValidateIf,
  ValidateNested,
} from 'class-validator'
import { Transform, Type } from 'class-transformer'
import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger'
import { EventIdentifierValidator } from './validators/event-identifier.validator'
import { IsValidMergeArray } from './validators/merge-array.validator'
import { IsNormalizablePhoneNumber } from './validators/normalizable-phone-number.validator'
import { e164RecipientMessage } from './notify-sms-recipients'
import {
  EventChannelValues,
  NotifyEventAugments,
  NotifyEventOverrides,
} from './notify-event-overrides'
import { PriorityProperty } from './priority-property.decorator'
import type { NotificationPriority } from '../../../queue/job-priority'

export const TEST_SEND_MAX_RECIPIENTS = 5

/** The header row plus one row per recipient. */
export const TEST_SEND_MAX_MERGE_ROWS = TEST_SEND_MAX_RECIPIENTS + 1

/** The values every event send supplies; the template and recipients come from the event. */
abstract class NotifyEventSendValues {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: "Values substituted into the template's placeholders.",
    example: { firstName: 'Alice', eventName: 'Permit approved' },
  })
  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>

  /** Queue priority. Defaults to normal, or low for a merge. */
  @PriorityProperty()
  priority?: NotificationPriority
}

@ApiSchema({
  name: 'EventChannelValues',
  description: 'Values for one channel of an event send.',
})
export class NotifyEventChannelValues implements EventChannelValues {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      "Values for this channel's template placeholders. Merged over the top-level params; a key " +
      'given in both uses this value, for this channel only.',
    example: { greeting: 'Dear' },
  })
  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>
}

@ApiSchema({
  description:
    'Send an event’s notification by its notification event type. The template, sender, header and ' +
    'recipients all come from the event’s channel settings; only the values substituted into ' +
    'the template are supplied here.',
})
export class NotifyEventApiSendRequest extends NotifyEventSendValues {
  @ApiProperty({
    description:
      'Notification event type, matched case insensitively within the tenant the API key is bound to.',
    example: 'permit-approved',
    maxLength: 64,
    pattern: '^[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*$',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: 'notificationEventType must contain letters or digits separated by single hyphens',
  })
  notificationEventType: string

  @ApiPropertyOptional({
    type: NotifyEventOverrides,
    description: 'Replace parts of the event’s settings for this send only.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventOverrides)
  overrides?: NotifyEventOverrides

  @ApiPropertyOptional({
    type: NotifyEventAugments,
    description: 'Add recipients to the event’s for this send only.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventAugments)
  augments?: NotifyEventAugments

  @ApiPropertyOptional({
    type: NotifyEventChannelValues,
    description: 'Values for the email only. Ignored when the event does not send an email.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventChannelValues)
  email?: NotifyEventChannelValues

  @ApiPropertyOptional({
    type: NotifyEventChannelValues,
    description: 'Values for the SMS only. Ignored when the event does not send an SMS.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyEventChannelValues)
  sms?: NotifyEventChannelValues
}

@ApiSchema({
  description:
    'Send an event’s notification from the Notify UI. The template, sender, header and ' +
    'recipients all come from the event’s channel settings; only the values substituted into ' +
    'the template are supplied here.',
})
export class NotifyEventSendRequest extends NotifyEventSendValues {
  @ApiPropertyOptional({
    description:
      'Event UUID. Supply exactly one of eventId or notificationEventType; the tenant comes from authentication.',
    format: 'uuid',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @Validate(EventIdentifierValidator)
  eventId?: string

  @ApiPropertyOptional({
    description:
      'Tenant-scoped notification event type, matched case insensitively. Supply instead of eventId.',
    example: 'permit-approved',
    maxLength: 64,
    pattern: '^[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*$',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  notificationEventType?: string
}

@ApiSchema({
  description:
    'Send a test of an event’s notification. Identical to a real send except that the ' +
    'recipients are supplied rather than taken from the event, and are checked against who the ' +
    'caller is allowed to send a test to.',
})
export class NotifyEventTestSendRequest extends NotifyEventSendRequest {
  @ApiPropertyOptional({
    type: [String],
    description:
      'Addresses to send the test to. Defaults to the caller’s own address. Every address ' +
      'is checked - this route cannot be used to send to arbitrary recipients.',
    example: ['someone@gov.bc.ca'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TEST_SEND_MAX_RECIPIENTS)
  @IsEmail({}, { each: true })
  to?: string[]

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'array', items: { type: 'string' } },
    description:
      'Rows to send a personalised test to, one message per row. The first row is the header ' +
      'and must include a "to" column; the other columns supply that row’s own template values, ' +
      'overriding `params`. Mutually exclusive with `to`.',
    example: [
      ['to', 'firstName'],
      ['someone@gov.bc.ca', 'Alice'],
    ],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TEST_SEND_MAX_MERGE_ROWS)
  @IsValidMergeArray()
  mergeArray?: string[][]
}

@ApiSchema({
  description:
    'Send a test of an event’s SMS notification. Identical to a real SMS send except that the ' +
    'recipients are supplied rather than taken from the event, and are checked against who the ' +
    'caller is allowed to send a test to.',
})
export class NotifyEventSmsTestSendRequest extends NotifyEventSendRequest {
  @ApiPropertyOptional({
    type: [String],
    description:
      'Phone numbers to send the test to. Required unless `mergeArray` is given: there is no ' +
      'number on the caller’s account to fall back on. Every number is checked - this route ' +
      'cannot be used to send to arbitrary recipients.',
    example: ['+12505550123'],
  })
  @ValidateIf((request: NotifyEventSmsTestSendRequest) => request.mergeArray === undefined)
  @IsArray({ message: 'to must list the numbers to send the test to, unless mergeArray is given' })
  @ArrayMinSize(1)
  @ArrayMaxSize(TEST_SEND_MAX_RECIPIENTS)
  @IsString({ each: true })
  @IsNormalizablePhoneNumber({ each: true, message: e164RecipientMessage })
  to?: string[]

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'array', items: { type: 'string' } },
    description:
      'Rows to send a personalised test to, one message per row. The first row is the header ' +
      'and must include a "to" column of phone numbers; the other columns supply that row’s own ' +
      'template values, overriding `params`. Mutually exclusive with `to`.',
    example: [
      ['to', 'firstName'],
      ['+12505550123', 'Alice'],
    ],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TEST_SEND_MAX_MERGE_ROWS)
  @IsValidMergeArray()
  mergeArray?: string[][]
}
