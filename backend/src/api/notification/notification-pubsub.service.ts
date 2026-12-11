import { Injectable, Logger, OnApplicationShutdown, OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import Redis from 'ioredis'
import { Observable, Subject } from 'rxjs'
import { NotificationRequestDto } from './schemas/notification-request'
import {
  NOTIFICATION_CHANGED_PATTERN,
  notificationChangedChannel,
  tenantIdFromChannel,
} from '../../common/redis/notification-channel'
import { createRedisClient } from '../../queue/redis-connection'

/**
 * Broadcasts notification_request row changes to SSE subscribers via Redis pub/sub.
 * When a notification_request entry is created or updated, publish is called which emits
 * the entry onto the tenant's Redis channel, where it is picked up by the SSE stream and
 * transmitted to the frontend. This is fire and forget with no queueing involved.
 *
 * Each tenant gets an isolated channel, scoped to this deployment by
 * common/redis/notification-channel - pub/sub ignores the Redis `db`, so without that prefix
 * every deployment sharing the instance receives every other's messages (CCP-6143).
 * One shared PSUBSCRIBE connection routes messages to per-tenant RxJS Subjects.
 * A separate publisher connection sends updates from any pod.
 */
@Injectable()
export class NotificationPubSubService implements OnModuleDestroy, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationPubSubService.name)
  private readonly subscriber: Redis
  private readonly publisher: Redis
  private readonly subjects = new Map<string, Subject<NotificationRequestDto>>()

  constructor(private readonly configService: ConfigService) {
    const redisConfig = configService.get('redis')
    const connection = {
      host: redisConfig?.host ?? 'localhost',
      port: redisConfig?.port ?? 6379,
      password: redisConfig?.password as string | undefined,
      db: redisConfig?.db ?? 0,
      sentinels: redisConfig?.sentinels,
      masterName: redisConfig?.masterName,
      sentinelPassword: redisConfig?.sentinelPassword,
    }

    // A subscriber and a publisher in each backend pod, both via createRedisClient so the error
    // listener cannot be forgotten: an ioredis client without one prints the raw error - which
    // carries the AUTH command's arguments, i.e. the Redis password - to stderr.
    this.subscriber = createRedisClient(connection, `${NotificationPubSubService.name}[subscriber]`)
    this.publisher = createRedisClient(connection, `${NotificationPubSubService.name}[publisher]`)
  }

  // psubscribe is async, so it runs as a lifecycle hook rather than inside the constructor.
  onModuleInit(): void {
    // Subscribe to all notification:changed events
    this.subscriber.psubscribe(NOTIFICATION_CHANGED_PATTERN, (err) => {
      if (err) this.logger.error('Failed to subscribe to notification changes', err)
      else this.logger.debug(`Subscribed to ${NOTIFICATION_CHANGED_PATTERN}`)
    })

    // Push the update to the tenant's RxJS Subject, which the SSE stream subscribes to
    this.subscriber.on('pmessage', (_pattern: string, channel: string, message: string) => {
      const tenantId = tenantIdFromChannel(channel)
      const subject = this.subjects.get(tenantId)
      if (!subject) return
      try {
        const dto = JSON.parse(message) as NotificationRequestDto
        this.logger.debug(
          `Notification status changed for tenant ${tenantId}: id=${dto.id} status=${dto.status}`,
        )
        subject.next(dto)
      } catch (err) {
        this.logger.error(`Failed to parse notification update for tenant ${tenantId}`, err)
      }
    })
  }

  /**
   * Returns an observable that emits notification_request DTOs for the given tenant.
   * Creates a new Subject on first call for each tenantId.
   */
  getObservable(tenantId: string): Observable<NotificationRequestDto> {
    if (!this.subjects.has(tenantId)) {
      this.subjects.set(tenantId, new Subject<NotificationRequestDto>())
    }
    return this.subjects.get(tenantId)!.asObservable()
  }

  /**
   * Publishes a notification_request update for the given tenant.
   * All pods subscribed to this tenant's channel will receive the update.
   */
  async publish(tenantId: string, dto: NotificationRequestDto): Promise<void> {
    try {
      await this.publisher.publish(notificationChangedChannel(tenantId), JSON.stringify(dto))
    } catch (err) {
      this.logger.error(`Failed to publish notification update for tenant ${tenantId}`, err)
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.subscriber.punsubscribe()
    await this.subscriber.quit()
  }

  /**
   * The publisher outlives the queue drain in QueueModule.beforeApplicationShutdown: a job that
   * finishes during shutdown still has to announce its status, which is what triggers webhooks.
   */
  async onApplicationShutdown(): Promise<void> {
    await this.publisher.quit()
  }
}
