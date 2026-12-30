import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { SMS_CIRCUIT_KEY } from '../../../delivery-keys'
import { DeliveryCircuitBreaker } from '../delivery-circuit-breaker'

/** Stops every pod sending SMS while the provider is failing, whichever provider is configured. */
@Injectable()
export class SmsCircuitBreaker extends DeliveryCircuitBreaker {
  constructor(configService: ConfigService) {
    super(configService, SMS_CIRCUIT_KEY, SmsCircuitBreaker.name)
  }
}
