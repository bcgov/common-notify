import { DynamicModule, Module, Type } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ChesEmailTransport } from './implementations/delivery/email/ches/ches-email.adapter'
import { NodemailerEmailTransport } from './implementations/delivery/email/nodemailer/nodemailer-email.adapter'
import { LogEmailTransport } from './implementations/delivery/email/log/log-email.adapter'
import { TwilioSmsTransport } from './implementations/delivery/sms/twilio/twilio-sms.adapter'
import { AcsSmsTransport } from './implementations/delivery/sms/acs/acs-sms.adapter'
import { AwsSmsTransport } from './implementations/delivery/sms/aws/aws-sms.adapter'
import { SmsCircuitBreaker } from './implementations/delivery/sms/sms-circuit-breaker'
import { SmsSendPacer } from './implementations/delivery/sms/sms-send-pacer'
import {
  EMAIL_ADAPTER,
  EMAIL_ADAPTER_MAP,
  SMS_ADAPTER,
  SMS_ADAPTER_MAP,
  SENDER_STORE,
} from './tokens'
import type { IEmailTransport, ISmsTransport } from './interfaces'
import { InMemoryTemplateStore } from './implementations/storage/in-memory/in-memory-template.store'
import { InMemorySenderStore } from './implementations/storage/in-memory/in-memory-sender.store'

export interface AdaptersModuleOptions {
  emailAdapter?: Type<IEmailTransport>
  smsAdapter?: Type<ISmsTransport>
}

/**
 * Shared adapters module - provides email and SMS delivery adapters for use by
 * gc-notify, notifications, and other API packages.
 */
@Module({})
export class AdaptersModule {
  static forRoot(_options: AdaptersModuleOptions = {}): DynamicModule {
    return {
      module: AdaptersModule,
      global: true,
      providers: [
        ChesEmailTransport,
        NodemailerEmailTransport,
        LogEmailTransport,
        TwilioSmsTransport,
        AcsSmsTransport,
        AwsSmsTransport,
        SmsCircuitBreaker,
        SmsSendPacer,
        {
          provide: EMAIL_ADAPTER_MAP,
          useFactory: (
            ches: ChesEmailTransport,
            nodemailer: NodemailerEmailTransport,
            log: LogEmailTransport,
          ): Record<string, IEmailTransport> => ({
            ches,
            nodemailer,
            log,
          }),
          inject: [ChesEmailTransport, NodemailerEmailTransport, LogEmailTransport],
        },
        {
          provide: SMS_ADAPTER_MAP,
          useFactory: (
            twilio: TwilioSmsTransport,
            acs: AcsSmsTransport,
            aws: AwsSmsTransport,
          ): Record<string, ISmsTransport> => ({
            twilio,
            acs,
            aws,
          }),
          inject: [TwilioSmsTransport, AcsSmsTransport, AwsSmsTransport],
        },
        {
          provide: EMAIL_ADAPTER,
          useFactory: (
            map: Record<string, IEmailTransport>,
            configService: ConfigService,
          ): IEmailTransport => {
            const key = configService.get<string>('delivery.email') ?? 'ches'
            // A `:passthrough` suffix names no IEmailTransport of its own; fall back so DI still
            // resolves. Nothing forwards to GC Notify any more, so this only guards a stale value.
            if (key?.includes(':passthrough')) {
              return map['ches'] ?? map['nodemailer']
            }
            const provider = key?.includes(':') ? key.split(':')[0] : key
            return map[provider] ?? map['ches'] ?? map['nodemailer']
          },
          inject: [EMAIL_ADAPTER_MAP, ConfigService],
        },
        {
          provide: SMS_ADAPTER,
          useFactory: (
            map: Record<string, ISmsTransport>,
            configService: ConfigService,
            breaker: SmsCircuitBreaker,
          ): ISmsTransport => {
            const key = configService.get<string>('delivery.sms') ?? 'aws'
            // As above: a `:passthrough` suffix names no ISmsTransport, so fall back for DI.
            if (key?.includes(':passthrough')) {
              return breaker.wrap(map['aws'])
            }
            const provider = key?.includes(':') ? key.split(':')[0] : key
            return breaker.wrap(map[provider] ?? map['aws'])
          },
          inject: [SMS_ADAPTER_MAP, ConfigService, SmsCircuitBreaker],
        },
        InMemoryTemplateStore,
        { provide: SENDER_STORE, useClass: InMemorySenderStore },
      ],
      exports: [
        EMAIL_ADAPTER,
        SMS_ADAPTER,
        EMAIL_ADAPTER_MAP,
        SMS_ADAPTER_MAP,
        InMemoryTemplateStore,
        SENDER_STORE,
      ],
    }
  }
}
