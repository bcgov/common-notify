import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common'

/** Same rule as CreateEventDto and the V89 check constraint, before lowercasing. */
const EVENT_SHORT_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/i
const EVENT_SHORT_NAME_MAX_LENGTH = 64

/**
 * Validate an event short name from a path and normalise it to lowercase. Short names are
 * matched case insensitively, so "Permit-Approved" and "permit-approved" are the same event.
 */
@Injectable()
export class ParseEventShortNamePipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (value.length > EVENT_SHORT_NAME_MAX_LENGTH || !EVENT_SHORT_NAME_PATTERN.test(value)) {
      throw new BadRequestException(
        'eventShortName must contain letters or digits separated by single hyphens (max 64)',
      )
    }
    return value.toLowerCase()
  }
}
