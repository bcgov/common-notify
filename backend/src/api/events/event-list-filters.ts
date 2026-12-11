import { BadRequestException } from '@nestjs/common'
import { EventStatus } from '../../enum/event-status.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import type { DerivedEventFilters } from './events.service'

/** The channels an event can be configured for, and so the only values its filter accepts. */
const EVENT_CHANNEL_CODES = new Set([NotificationChannel.EMAIL, NotificationChannel.SMS])

/**
 * Split the `filter` params into the ones the generic parser can handle (event columns)
 * and the ones derived from channel settings, which the service applies itself.
 *
 * Channel codes are derived from linked active event channel settings rows, status is also derived.
 */
export function splitDerivedEventFilters(filters?: string[]): {
  filter?: string[]
  derived: DerivedEventFilters
} {
  if (!filters?.length) {
    return { filter: filters, derived: {} }
  }

  const remaining: string[] = []
  const derived: DerivedEventFilters = {}

  for (const token of filters) {
    const [field, operator, ...valueParts] = token.split(':')

    if (field !== 'channelCodes' && field !== 'status') {
      remaining.push(token)
      continue
    }

    if (operator !== 'eq' && operator !== 'in') {
      throw new BadRequestException(`Unsupported operator '${operator}' for field '${field}'`)
    }

    const values = valueParts.join(':').split('|').filter(Boolean)
    if (values.length === 0) {
      throw new BadRequestException(`Filter '${token}' is missing a value`)
    }

    if (field === 'channelCodes') {
      // Upper-cased and checked against the channels an event can carry, the way the status
      // values below are checked: the service compares these exactly, so an unknown or
      // lower-case code would otherwise return an empty page rather than saying why.
      const channelCodes = values.map((value) => {
        const channelCode = value.toUpperCase()
        if (!EVENT_CHANNEL_CODES.has(channelCode as NotificationChannel)) {
          throw new BadRequestException(`Invalid channel code: '${value}'`)
        }
        return channelCode
      })
      derived.channelCodes = [...(derived.channelCodes ?? []), ...channelCodes]
      continue
    }

    const statuses = values.map((value) => {
      if (!Object.values(EventStatus).includes(value as EventStatus)) {
        throw new BadRequestException(`Invalid status value: '${value}'`)
      }
      return value as EventStatus
    })
    derived.statuses = [...(derived.statuses ?? []), ...statuses]
  }

  return { filter: remaining, derived }
}
