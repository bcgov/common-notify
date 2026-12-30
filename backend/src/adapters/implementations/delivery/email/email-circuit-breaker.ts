import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EMAIL_CIRCUIT_KEY } from '../../../delivery-keys'
import { DeliveryCircuitBreaker } from '../delivery-circuit-breaker'

/**
 * Stops every pod sending email while the provider is failing. Not put in front of CHES, which
 * runs its own breaker and concurrency limit (CHES_CIRCUIT_KEY).
 */
@Injectable()
export class EmailCircuitBreaker extends DeliveryCircuitBreaker {
  constructor(configService: ConfigService) {
    super(configService, EMAIL_CIRCUIT_KEY, EmailCircuitBreaker.name)
  }
}
