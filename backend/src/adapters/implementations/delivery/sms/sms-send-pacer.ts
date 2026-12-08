import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type Redis from 'ioredis'
import { setTimeout as sleep } from 'node:timers/promises'
import { describeError } from '../../../../common/utils/describe-error'
import { createRedisClient, type RedisConfig } from '../../../../queue/redis-connection'
import { TransientDeliveryError } from '../../../delivery-errors'
import { smsPaceKey } from '../../../delivery-keys'

/** How long startup waits for the pacer's Redis connection before sending unpaced. */
const CONNECT_WAIT_MS = 2000

/**
 * The longest a send waits for its number's slot. Each worker holds one slot at a time, so the
 * wait is normally at most (workers on every pod / rate); this only trips on a misconfiguration.
 */
const MAX_WAIT_MS = 30_000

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

/**
 * The number's send rate is spoken for. Transient, so the recipient stays owed, but not a sign
 * the provider is unwell: the circuit breaker does not count it.
 */
export class SmsPacingError extends TransientDeliveryError {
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
    if (!redisConfig || !(perSecond > 0)) return
    this.intervalMs = Math.ceil(1000 / perSecond)
    this.redis = createRedisClient(redisConfig, SmsSendPacer.name, {
      // On the send path: a Redis outage has to fall back to sending in milliseconds.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 250,
    })
  }

  /** Wait for `from`'s next send slot. Throws SmsPacingError if it is too far off. */
  async waitForSlot(from: string): Promise<void> {
    if (!this.redis) return
    let waitMs: number
    try {
      waitMs = Number(
        await this.redis.eval(RESERVE_SCRIPT, 1, smsPaceKey(from), this.intervalMs, MAX_WAIT_MS),
      )
    } catch (error) {
      this.logger.warn(`SMS pacing unavailable, sending unpaced: ${describeError(error)}`)
      return
    }
    if (waitMs < 0) throw new SmsPacingError(from)
    if (waitMs > 0) await sleep(waitMs)
  }

  /** With no offline queue a command sent mid-handshake is rejected; see SmsCircuitBreaker. */
  async onModuleInit(): Promise<void> {
    const redis = this.redis
    if (!redis || redis.status === 'ready') return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, CONNECT_WAIT_MS)
      redis.once('ready', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => this.redis?.disconnect())
  }
}
