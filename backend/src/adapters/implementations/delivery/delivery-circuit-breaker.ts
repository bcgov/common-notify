import { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type Redis from 'ioredis'
import { RedisCircuitBreaker } from '../../../common/redis/circuit-breaker'
import {
  createSendPathRedisClient,
  waitForRedisReady,
  type RedisConfig,
} from '../../../queue/redis-connection'
import { isTransientDeliveryError, RateLimitedDeliveryError } from '../../delivery-errors'

/** How long startup waits for the breaker's Redis connection before sending without it. */
const CONNECT_WAIT_MS = 2000

/** Any delivery transport: a name and a send. */
export interface DeliveryTransport<Options, Result> {
  readonly name: string
  send(options: Options): Promise<Result>
}

/**
 * Stops every pod calling a provider while it is failing. Five transient failures in ten seconds
 * open it, rate limits aside; sends wait 30s, then one probe send decides. See
 * RedisCircuitBreaker. Without Redis (tests) sends go straight through.
 */
export abstract class DeliveryCircuitBreaker implements OnModuleInit, OnModuleDestroy {
  private readonly redis: Redis | null = null
  private readonly breaker: RedisCircuitBreaker | null = null

  protected constructor(configService: ConfigService, circuitKey: string, clientName: string) {
    const redisConfig = configService.get<RedisConfig>('redis')
    if (!redisConfig) return
    // On the send path: a Redis outage has to fall back to sending in milliseconds.
    this.redis = createSendPathRedisClient(redisConfig, clientName)
    this.breaker = new RedisCircuitBreaker(this.redis, circuitKey, {
      failureThreshold: 5,
      windowMs: 10_000,
      cooldownMs: 30_000,
      // Provider SDKs retry internally before giving up; allow for that.
      probeTimeoutMs: 120_000,
      // A rate limit is the sender being busy, not the provider failing; pausing every
      // tenant's sends for it would let one tenant's burst hold up the rest.
      isFailure: (error) =>
        isTransientDeliveryError(error) && !(error instanceof RateLimitedDeliveryError),
    })
  }

  /** The transport, with every send passing the breaker. */
  wrap<Options, Result>(
    transport: DeliveryTransport<Options, Result>,
  ): DeliveryTransport<Options, Result> {
    const breaker = this.breaker
    if (!breaker) return transport
    return { name: transport.name, send: (options) => breaker.run(() => transport.send(options)) }
  }

  async onModuleInit(): Promise<void> {
    await waitForRedisReady(this.redis, CONNECT_WAIT_MS)
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => this.redis?.disconnect())
  }
}
