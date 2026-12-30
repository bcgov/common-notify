import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { RedisConfig } from '../../../../queue/redis-connection'
import { RateLimitedDeliveryError } from '../../../delivery-errors'
import { smsPaceKey } from '../../../delivery-keys'
import { SendPacer } from '../send-pacer'

/**
 * The longest a send waits for its number's slot, per message part: a 4-part message may wait
 * up to 120s. Each worker holds one slot at a time, so the wait is normally at most (workers on
 * every pod x parts / rate); scaling by parts keeps long messages from tripping a cap sized for
 * short ones. A short send queued behind long ones can still trip it and is retried.
 */
const MAX_WAIT_MS_PER_PART = 30_000

/** The number's send rate is spoken for: the recipient stays owed. */
export class SmsPacingError extends RateLimitedDeliveryError {
  constructor(from: string) {
    super(`SMS send rate for ${from} is fully booked; retrying later`, 429)
  }
}

/**
 * Holds each sending number to its provider's messages-per-second limit, across every pod. AWS
 * limits each number separately, so tenants on their own numbers do not slow each other.
 */
@Injectable()
export class SmsSendPacer extends SendPacer {
  constructor(configService: ConfigService) {
    super(
      configService.get<number>('awsSms.sendsPerSecondPerNumber') ?? 0,
      configService.get<RedisConfig>('redis'),
      SmsSendPacer.name,
    )
  }

  /**
   * Wait for `from`'s next send slot. AWS counts its per-second limit in message parts, so a
   * message of `parts` segments takes that many slots. Throws SmsPacingError if it is too far off.
   */
  waitForSlot(from: string, parts = 1): Promise<void> {
    return this.pace(
      smsPaceKey(from),
      parts,
      MAX_WAIT_MS_PER_PART * parts,
      () => new SmsPacingError(from),
    )
  }
}
