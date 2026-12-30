import type { PinpointSMSVoiceV2ClientConfig } from '@aws-sdk/client-pinpoint-sms-voice-v2'
import { randomInt } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

type RetryStrategyV2 = Extract<
  NonNullable<PinpointSMSVoiceV2ClientConfig['retryStrategy']>,
  { refreshRetryTokenForRetry: unknown }
>
type RetryToken = Awaited<ReturnType<RetryStrategyV2['acquireInitialRetryToken']>>
type RetryErrorInfo = Parameters<RetryStrategyV2['refreshRetryTokenForRetry']>[1]

/** The SDK's standard-mode defaults. */
const MAX_ATTEMPTS = 3
const BASE_DELAY_MS = 100
const MAX_DELAY_MS = 20_000

const RETRIED: ReadonlySet<RetryErrorInfo['errorType']> = new Set(['TRANSIENT', 'SERVER_ERROR'])

const tokenFor = (retryCount: number): RetryToken => ({
  getRetryCount: () => retryCount,
  // The delay is slept in refreshRetryTokenForRetry, so the middleware adds none.
  getRetryDelay: () => 0,
})

/**
 * The SDK's standard retry, minus throttling, for an AWS client whose sends go through a
 * SendPacer. A throttled send is handed straight back so it is retried through the pacer: an SDK
 * retry fires on its own timer, takes the next send slot from under a paced send, and gets that
 * one throttled too. Every AWS SDK v3 client takes the same retry strategy type.
 */
export class AwsPacedRetryStrategy implements RetryStrategyV2 {
  acquireInitialRetryToken(): Promise<RetryToken> {
    return Promise.resolve(tokenFor(0))
  }

  async refreshRetryTokenForRetry(token: RetryToken, info: RetryErrorInfo): Promise<RetryToken> {
    const retryCount = token.getRetryCount() + 1
    if (!RETRIED.has(info.errorType) || retryCount >= MAX_ATTEMPTS) {
      // The middleware rethrows the request's own error, not this one.
      throw new Error('No retry')
    }
    // Full jitter, as the SDK does.
    await sleep(randomInt(Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** retryCount) + 1))
    return tokenFor(retryCount)
  }

  recordSuccess(): void {
    // No retry quota to refill: unlike the SDK's standard strategy, this one keeps no token bucket.
  }
}
