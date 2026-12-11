import { redisKey } from './redis-namespace'

/**
 * Channel names for notification_request row changes.
 *
 * Pub/sub ignores the Redis `db`, so SELECT does not isolate these the way it isolates keys.
 * Every deployment sharing a Redis instance therefore receives every other deployment's
 * messages on an unprefixed channel - and in DEV one instance is shared by DEV and every PR
 * environment. The effect was that PR env A received B's notification DTOs over SSE and fired
 * A's webhooks for B's notifications (CCP-6143).
 *
 * Defined once, here, because the publisher and both subscribers have to agree: a prefix
 * applied in one place and not another silently delivers nothing.
 */
const CHANGED_PREFIX = 'notification:changed:'

/** PSUBSCRIBE pattern matching only this deployment's notification changes. */
export const NOTIFICATION_CHANGED_PATTERN = redisKey(`${CHANGED_PREFIX}*`)

/** Channel a tenant's notification changes are published on, scoped to this deployment. */
export function notificationChangedChannel(tenantId: string): string {
  return redisKey(`${CHANGED_PREFIX}${tenantId}`)
}

/** Tenant id back out of a channel produced by notificationChangedChannel. */
export function tenantIdFromChannel(channel: string): string {
  return channel.slice(redisKey(CHANGED_PREFIX).length)
}
