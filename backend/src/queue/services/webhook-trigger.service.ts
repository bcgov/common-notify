import { Injectable, Logger, OnModuleInit, OnModuleDestroy, Inject, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import Redis from 'ioredis'
import type { Queue } from 'bullmq'
import { WebhookService } from '../../api/webhook/webhook.service'
import { WebhookJobPayload } from '../queue.types'
import { QueueName } from '../../enum/queue-name.enum'
import { NotificationRequestDto } from '../../api/notification/schemas/notification-request'
import { WEBHOOK_JOB_OPTIONS } from '../job-options'
import { createRedisClient } from '../redis-connection'
import {
  NOTIFICATION_CHANGED_PATTERN,
  tenantIdFromChannel,
} from '../../common/redis/notification-channel'

/**
 * Webhook Trigger Service
 *
 * Listens to the same Redis pub/sub channel used by the SSE feature, via the shared helpers in
 * common/redis/notification-channel, and dispatches webhook delivery jobs
 * for any active webhook configurations that match the notification's
 * channel and status transition.
 *
 * Trigger mapping:
 *   trigger: ['success'] → fires when notification status is COMPLETED
 *   trigger: ['failure'] → fires when notification status is FAILED
 *   trigger: []          → fires for any status change
 *
 * Channel filter:
 *   channelType: ['email']  → only fires for EMAIL notifications
 *   channelType: []         → fires for any channel
 */
@Injectable()
export class WebhookTriggerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookTriggerService.name)
  private subscriber?: Redis

  constructor(
    private readonly configService: ConfigService,
    private readonly webhookService: WebhookService,
    @Optional()
    @Inject(QueueName.WEBHOOK_DELIVERY)
    private readonly webhookQueue?: Queue<WebhookJobPayload>,
  ) {}

  onModuleInit(): void {
    const redisConfig = this.configService.get('redis')
    if (!redisConfig || !this.webhookQueue) {
      this.logger.warn(
        'Redis or webhook queue not available — skipping WebhookTriggerService initialization',
      )
      return
    }

    // createRedisClient, not a bare `new Redis`: without the error listener it attaches, an
    // ioredis failure prints the raw error - which carries the AUTH command's arguments, i.e.
    // the Redis password - to stderr. See common/redis/redis-error.util.
    this.subscriber = createRedisClient(redisConfig, WebhookTriggerService.name)

    this.subscriber.psubscribe(NOTIFICATION_CHANGED_PATTERN, (err) => {
      if (err) {
        this.logger.error(
          `Failed to subscribe to ${NOTIFICATION_CHANGED_PATTERN} for webhook triggers`,
          err,
        )
      } else {
        this.logger.log(`WebhookTriggerService subscribed to ${NOTIFICATION_CHANGED_PATTERN}`)
      }
    })

    this.subscriber.on('pmessage', (_pattern: string, channel: string, message: string) => {
      const tenantId = tenantIdFromChannel(channel)
      try {
        const notification = JSON.parse(message) as NotificationRequestDto
        // Fire-and-forget — errors are logged inside processNotificationChange
        this.processNotificationChange(tenantId, notification).catch((err) => {
          this.logger.error(
            `[${notification?.id}] Unhandled error in WebhookTriggerService: ${err?.message}`,
          )
        })
      } catch (err) {
        this.logger.error(
          `Failed to parse notification:changed message for tenant=${tenantId}`,
          err,
        )
      }
    })
  }

  async onModuleDestroy(): Promise<void> {
    if (this.subscriber) {
      await this.subscriber.punsubscribe()
      await this.subscriber.quit()
    }
  }

  private async processNotificationChange(
    tenantId: string,
    notification: NotificationRequestDto,
  ): Promise<void> {
    const activeWebhooks = await this.webhookService.findActiveByTenant(tenantId)
    if (activeWebhooks.length === 0) return

    const notificationStatus = notification.status?.code?.toLowerCase()
    const notificationChannels = new Set(
      (notification.channelCodes ?? []).map((c) => c.toLowerCase()),
    )

    // A tenant's webhooks are independent; each logs its own failure.
    await Promise.all(
      activeWebhooks.map(async (webhook) => {
        const triggerTypes = webhook.triggerOn ?? []

        // Map spec trigger values to notification statuses:
        //   'success' → notification status 'completed'
        //   'failure' → notification status 'failed'
        // Empty triggerOn = fire for any status
        const statusMatches =
          triggerTypes.length === 0 ||
          triggerTypes.some((t) => {
            if (t === 'success') return notificationStatus === 'completed'
            if (t === 'failure') return notificationStatus === 'failed'
            return false
          })

        if (!statusMatches) return

        // Empty channelType = fire for any channel; otherwise fire if the request targeted any of
        // the webhook's channels
        const channelTypes = webhook.channelType ?? []
        const channelMatches =
          channelTypes.length === 0 ||
          channelTypes.some((ct) => notificationChannels.has(ct.toLowerCase()))

        if (!channelMatches) return

        const jobPayload: WebhookJobPayload = {
          notificationId: notification.id,
          tenantId,
          webhookId: webhook.id,
          event: 'notification.status.changed',
          payload: {
            notifyId: notification.id,
            status: notification.status?.code, // Emit the status code rather than the status object
            statusDisplayName: notification.status?.displayName,
            channel: notification.channelCodes?.join(', '),
            createdAt: notification.createdAt,
            updatedAt: notification.updatedAt,
          },
        }

        try {
          // Job ID includes status to allow one delivery per webhook per status transition
          const jobId = `webhook_${webhook.id}_${notification.id}_${notificationStatus}`
          // Every pod receives each status change and adds this job. Keeping the completed job
          // (WEBHOOK_JOB_OPTIONS) is what lets BullMQ drop a slower pod's add as a duplicate
          // instead of delivering it again.
          await this.webhookQueue!.add(this.webhookQueue!.name, jobPayload, {
            jobId,
            ...WEBHOOK_JOB_OPTIONS,
          })
          this.logger.log(
            `[${notification.id}] Queued webhook delivery for webhook=${webhook.id} (status=${notificationStatus})`,
          )
        } catch (err) {
          this.logger.error(
            `[${notification.id}] Failed to queue webhook delivery for webhook=${webhook.id}: ${(err as Error)?.message}`,
          )
        }
      }),
    )
  }
}
