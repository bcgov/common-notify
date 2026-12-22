import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type Redis from 'ioredis'
import { RedisCircuitBreaker } from '../../../../common/redis/circuit-breaker'
import {
  createSendPathRedisClient,
  waitForRedisReady,
  type RedisConfig,
} from '../../../../queue/redis-connection'
import { isTransientDeliveryError, RateLimitedDeliveryError } from '../../../delivery-errors'
import { SMS_CIRCUIT_KEY } from '../../../delivery-keys'
import { DeliveryCircuitBreaker } from '../delivery-circuit-breaker'

/** Stops every pod sending SMS while the provider is failing, whichever provider is configured. */
/** How long startup waits for the breaker's Redis connection before sending without it. */
const CONNECT_WAIT_MS = 2000

/**
 * Stops every pod sending SMS while the provider is failing, whichever provider is configured.
 * Five transient failures in ten seconds open it, rate limits aside; sends wait 30s, then one probe send decides.
 * See RedisCircuitBreaker. Without Redis (tests) sends go straight through.
 */
@Injectable()
export class SmsCircuitBreaker extends DeliveryCircuitBreaker {
  constructor(configService: ConfigService) {
    super(configService, SMS_CIRCUIT_KEY, SmsCircuitBreaker.name)
    const redisConfig = configService.get<RedisConfig>('redis')
    if (!redisConfig) return
    // On the send path: a Redis outage has to fall back to sending in milliseconds.
    this.redis = createSendPathRedisClient(redisConfig, SmsCircuitBreaker.name)
    this.breaker = new RedisCircuitBreaker(this.redis, SMS_CIRCUIT_KEY, {
      failureThreshold: 5,
      windowMs: 10_000,
      cooldownMs: 30_000,
      // Provider SDKs retry internally before giving up; allow for that.
      probeTimeoutMs: 120_000,
      // A rate limit is one number being busy, not the provider failing; pausing every
      // tenant's SMS for it would let one tenant's burst hold up the rest.
      isFailure: (error) =>
        isTransientDeliveryError(error) && !(error instanceof RateLimitedDeliveryError),
    })
  }

  /** The transport, with every send passing the breaker. */
  wrap(transport: ISmsTransport): ISmsTransport {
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
