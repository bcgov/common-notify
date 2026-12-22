import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type Redis from 'ioredis'
import { setTimeout as sleep } from 'node:timers/promises'
import { describeError } from '../../../../common/utils/describe-error'
import {
  createSendPathRedisClient,
  waitForRedisReady,
  type RedisConfig,
} from '../../../../queue/redis-connection'
import { RateLimitedDeliveryError } from '../../../delivery-errors'
import { smsPaceKey } from '../../../delivery-keys'

/** How long startup waits for the pacer's Redis connection before sending unpaced. */
const CONNECT_WAIT_MS = 2000

/**
 * Sends are spaced this much wider than the provider's limit. A slot is timed on Redis's clock,
 * but each request takes its own time to reach AWS, so sends paced exactly 1/rate apart can
 * arrive closer than that and be throttled.
 */
const INTERVAL_HEADROOM = 1.25

/**
 * The longest a send waits for its number's slot, per message part: a 4-part message may wait
 * up to 120s. Each worker holds one slot at a time, so the wait is normally at most (workers on
 * every pod x parts / rate); scaling by parts keeps long messages from tripping a cap sized for
 * short ones. A short send queued behind long ones can still trip it and is retried.
 */
const MAX_WAIT_MS_PER_PART = 30_000

/**
 * Reserve the number's next free send slot, on Redis's clock so every pod agrees. Returns the
 * wait in ms, or -1 when that is longer than the cap (nothing is reserved).
 */
const RESERVE_SCRIPT = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local interval, maxWait = tonumber(ARGV[1]), tonumber(ARGV[2])
local slot = math.max(now, tonumber(redis.call('GET', KEYS[1]) or '0'))
if slot - now > maxWait then return -1 end
redis.call('SET', KEYS[1], slot + interval, 'PX', slot + interval - now)
return slot - now
`

/** The number's send rate is spoken for: the recipient stays owed. */
export class SmsPacingError extends RateLimitedDeliveryError {
  constructor(from: string) {
    super(`SMS send rate for ${from} is fully booked; retrying later`, 429)
  }
}

/**
 * Holds each sending number to its provider's messages-per-second limit, across every pod. AWS
 * limits each number separately, so tenants on their own numbers do not slow each other. Without
 * Redis (tests, or Redis down) sends go unpaced, and a throttle from AWS is retried instead.
 */
@Injectable()
export class SmsSendPacer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SmsSendPacer.name)
  private readonly redis: Redis | null = null
  private readonly intervalMs: number = 0

  constructor(configService: ConfigService) {
    const perSecond = configService.get<number>('awsSms.sendsPerSecondPerNumber') ?? 0
    const redisConfig = configService.get<RedisConfig>('redis')
    if (!redisConfig || !Number.isFinite(perSecond) || perSecond <= 0) return
    this.intervalMs = Math.ceil((1000 / perSecond) * INTERVAL_HEADROOM)
    this.redis = createSendPathRedisClient(redisConfig, SmsSendPacer.name)
  }

  /**
   * Wait for `from`'s next send slot. AWS counts its per-second limit in message parts, so a
   * message of `parts` segments takes that many slots. Throws SmsPacingError if it is too far off.
   */
  async waitForSlot(from: string, parts = 1): Promise<void> {
    if (!this.redis) return
    let waitMs: number
    try {
      waitMs = Number(
        await this.redis.eval(
          RESERVE_SCRIPT,
          1,
          smsPaceKey(from),
          this.intervalMs * parts,
          MAX_WAIT_MS_PER_PART * parts,
        ),
      )
    } catch (error) {
      this.logger.warn(`SMS pacing unavailable, sending unpaced: ${describeError(error)}`)
      return
    }
    if (waitMs < 0) throw new SmsPacingError(from)
    if (waitMs > 0) await sleep(waitMs)
  }

  async onModuleInit(): Promise<void> {
    await waitForRedisReady(this.redis, CONNECT_WAIT_MS)
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => this.redis?.disconnect())
  }
}
