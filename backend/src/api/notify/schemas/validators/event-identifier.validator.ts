import { isUUID, ValidatorConstraint } from 'class-validator'
import type { ValidationArguments, ValidatorConstraintInterface } from 'class-validator'

@ValidatorConstraint({ name: 'eventIdentifier', async: false })
export class EventIdentifierValidator implements ValidatorConstraintInterface {
  validate(eventId: unknown, args: ValidationArguments): boolean {
    const { eventShortName } = args.object as { eventShortName?: unknown }
    if ((eventId !== undefined) === (eventShortName !== undefined)) return false
    return eventId === undefined || (typeof eventId === 'string' && isUUID(eventId))
  }

  defaultMessage(args: ValidationArguments): string {
    const { eventId, eventShortName } = args.object as {
      eventId?: unknown
      eventShortName?: unknown
    }
    if ((eventId !== undefined) === (eventShortName !== undefined)) {
      return 'Provide exactly one of eventId or eventShortName'
    }
    return 'eventId must be a UUID'
  }
}
