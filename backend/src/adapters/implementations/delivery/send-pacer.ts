import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import type Redis from 'ioredis'
import { setTimeout as sleep } from 'node:timers/promises'
import { describeError } from '../../../common/utils/describe-error'
import {
  createSendPathRedisClient,
  waitForRedisReady,
  type RedisConfig,
} from '../../../queue/redis-connection'

/** How long startup waits for the pacer's Redis connection before sending unpaced. */
const CONNECT_WAIT_MS = 2000

/**
 * Sends are spaced this much wider than the provider's limit. A slot is timed on Redis's clock,
 * but each request takes its own time to reach AWS, so sends paced exactly 1/rate apart can
 * arrive closer than that and be throttled.
 */
const INTERVAL_HEADROOM = 1.25

/**
 * Reserve the key's next free send slot, on Redis's clock so every pod agrees. Returns the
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

/**
 * Holds sends to a provider's per-second limit across every pod, one Redis slot per unit the
 * provider counts (an SMS part, an email recipient). Without Redis (tests, or Redis down) sends go
 * unpaced, and a throttle from the provider is retried instead.
 */
export abstract class SendPacer implements OnModuleInit, OnModuleDestroy {
  private readonly logger: Logger
  private readonly redis: Redis | null = null
  private readonly intervalMs: number = 0

  /** `perSecond` of 0 or less sends unpaced. */
  protected constructor(perSecond: number, redisConfig: RedisConfig | undefined, name: string) {
    this.logger = new Logger(name)
    if (!redisConfig || !Number.isFinite(perSecond) || perSecond <= 0) return
    this.intervalMs = Math.ceil((1000 / perSecond) * INTERVAL_HEADROOM)
    this.redis = createSendPathRedisClient(redisConfig, name)
  }

  /**
   * Wait for `key`'s next slot, `units` slots wide. Throws `busy()` if the slot is more than
   * `maxWaitMs` away.
   */
  protected async pace(
    key: string,
    units: number,
    maxWaitMs: number,
    busy: () => Error,
  ): Promise<void> {
    if (!this.redis) return
    let waitMs: number
    try {
      waitMs = Number(
        await this.redis.eval(RESERVE_SCRIPT, 1, key, this.intervalMs * units, maxWaitMs),
      )
    } catch (error) {
      this.logger.warn(`Send pacing unavailable, sending unpaced: ${describeError(error)}`)
      return
    }
    if (waitMs < 0) throw busy()
    if (waitMs > 0) await sleep(waitMs)
  }

  async onModuleInit(): Promise<void> {
    await waitForRedisReady(this.redis, CONNECT_WAIT_MS)
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => this.redis?.disconnect())
  }
}
