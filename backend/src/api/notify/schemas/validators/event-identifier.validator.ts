import { isUUID, ValidatorConstraint } from 'class-validator'
import type { ValidationArguments, ValidatorConstraintInterface } from 'class-validator'

@ValidatorConstraint({ name: 'eventIdentifier', async: false })
export class EventIdentifierValidator implements ValidatorConstraintInterface {
  validate(eventId: unknown, args: ValidationArguments): boolean {
    const { notificationEventType } = args.object as { notificationEventType?: unknown }
    if ((eventId !== undefined) === (notificationEventType !== undefined)) return false
    return eventId === undefined || (typeof eventId === 'string' && isUUID(eventId))
  }

  defaultMessage(args: ValidationArguments): string {
    const { eventId, notificationEventType } = args.object as {
      eventId?: unknown
      notificationEventType?: unknown
    }
    if ((eventId !== undefined) === (notificationEventType !== undefined)) {
      return 'Provide exactly one of eventId or notificationEventType'
    }
    return 'eventId must be a UUID'
  }
}
