import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { RedisConfig } from '../../../../queue/redis-connection'
import { RateLimitedDeliveryError } from '../../../delivery-errors'
import { EMAIL_PACE_KEY } from '../../../delivery-keys'
import { SendPacer } from '../send-pacer'

/**
 * The longest a send waits for a slot. Each worker holds one slot at a time, so the wait is
 * normally at most (workers on every pod x recipients / rate); past this the send is retried.
 */
const MAX_WAIT_MS = 30_000

/** The account's send rate is spoken for: the recipients stay owed. */
export class EmailPacingError extends RateLimitedDeliveryError {
  constructor() {
    super('Email send rate is fully booked; retrying later', 429)
  }
}

/**
 * Holds email to the SES account's maximum send rate, across every pod. SES's limit is one rate
 * for the whole account, counted in recipients, so every send shares one slot sequence.
 */
@Injectable()
export class EmailSendPacer extends SendPacer {
  constructor(configService: ConfigService) {
    super(
      configService.get<number>('awsEmail.sendsPerSecond') ?? 0,
      configService.get<RedisConfig>('redis'),
      EmailSendPacer.name,
    )
  }

  /** Wait for the next slot, one per recipient. Throws EmailPacingError if it is too far off. */
  waitForSlot(recipients: number): Promise<void> {
    return this.pace(EMAIL_PACE_KEY, recipients, MAX_WAIT_MS, () => new EmailPacingError())
  }
}
