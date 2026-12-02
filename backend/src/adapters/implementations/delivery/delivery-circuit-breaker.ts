import { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type Redis from 'ioredis'
import { RedisCircuitBreaker } from '../../../common/redis/circuit-breaker'
import { createRedisClient, type RedisConfig } from '../../../queue/redis-connection'
import { isTransientDeliveryError } from '../../delivery-errors'

/** How long startup waits for the breaker's Redis connection before sending without it. */
const CONNECT_WAIT_MS = 2000

/** Any delivery transport: a name and a send. */
export interface DeliveryTransport<Options, Result> {
  readonly name: string
  send(options: Options): Promise<Result>
}

/**
 * Stops every pod calling a provider while it is failing. Five transient failures in ten seconds
 * open it; sends wait 30s, then one probe send decides. See RedisCircuitBreaker. Without Redis
 * (tests) sends go straight through.
 */
export abstract class DeliveryCircuitBreaker implements OnModuleInit, OnModuleDestroy {
  private readonly redis: Redis | null = null
  private readonly breaker: RedisCircuitBreaker | null = null

  protected constructor(configService: ConfigService, circuitKey: string, clientName: string) {
    const redisConfig = configService.get<RedisConfig>('redis')
    if (!redisConfig) return
    this.redis = createRedisClient(redisConfig, clientName, {
      // On the send path: a Redis outage has to fall back to sending in milliseconds.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 250,
    })
    this.breaker = new RedisCircuitBreaker(this.redis, circuitKey, {
      failureThreshold: 5,
      windowMs: 10_000,
      cooldownMs: 30_000,
      // Provider SDKs retry internally before giving up; allow for that.
      probeTimeoutMs: 120_000,
      isFailure: isTransientDeliveryError,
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

  /** With no offline queue a command sent mid-handshake is rejected; see ChesEmailTransport. */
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
