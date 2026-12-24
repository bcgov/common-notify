import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common'

/** Same rule as CreateEventDto and the V89 check constraint, before lowercasing. */
const NOTIFICATION_EVENT_TYPE_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/i
const NOTIFICATION_EVENT_TYPE_MAX_LENGTH = 64

/**
 * Validate a notification event type from a path and normalise it to lowercase. Types are
 * matched case insensitively, so "Permit-Approved" and "permit-approved" are the same event.
 */
@Injectable()
export class ParseNotificationEventTypePipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (
      value.length > NOTIFICATION_EVENT_TYPE_MAX_LENGTH ||
      !NOTIFICATION_EVENT_TYPE_PATTERN.test(value)
    ) {
      throw new BadRequestException(
        'notificationEventType must contain letters or digits separated by single hyphens (max 64)',
      )
    }
    return value.toLowerCase()
  }
}
