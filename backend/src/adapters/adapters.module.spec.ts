import { AdaptersModule, resolveEmailAdapter } from '../../src/adapters/adapters.module'
import {
  EMAIL_ADAPTER,
  EMAIL_ADAPTER_MAP,
  SMS_ADAPTER,
  SMS_ADAPTER_MAP,
  SENDER_STORE,
} from '../../src/adapters/tokens'
import { ChesEmailTransport } from '../../src/adapters/implementations/delivery/email/ches/ches-email.adapter'
import { NodemailerEmailTransport } from '../../src/adapters/implementations/delivery/email/nodemailer/nodemailer-email.adapter'
import { LogEmailTransport } from '../../src/adapters/implementations/delivery/email/log/log-email.adapter'
import { AwsEmailTransport } from '../../src/adapters/implementations/delivery/email/aws/aws-email.adapter'
import { EmailCircuitBreaker } from '../../src/adapters/implementations/delivery/email/email-circuit-breaker'
import { TwilioSmsTransport } from '../../src/adapters/implementations/delivery/sms/twilio/twilio-sms.adapter'
import { AcsSmsTransport } from '../../src/adapters/implementations/delivery/sms/acs/acs-sms.adapter'
import { AwsSmsTransport } from '../../src/adapters/implementations/delivery/sms/aws/aws-sms.adapter'
import { SmsCircuitBreaker } from '../../src/adapters/implementations/delivery/sms/sms-circuit-breaker'
import { SmsSendPacer } from '../../src/adapters/implementations/delivery/sms/sms-send-pacer'
import { EmailSendPacer } from '../../src/adapters/implementations/delivery/email/email-send-pacer'

describe('AdaptersModule', () => {
  it('forRoot returns dynamic module with all adapters and maps', () => {
    const dynamic = AdaptersModule.forRoot()

    expect(dynamic.module).toBe(AdaptersModule)
    expect(dynamic.global).toBe(true)
    expect(dynamic.providers).toHaveLength(17)
    expect(dynamic.providers).toContain(SmsCircuitBreaker)
    expect(dynamic.providers).toContain(EmailCircuitBreaker)
    expect(dynamic.providers).toContain(SmsSendPacer)
    expect(dynamic.providers).toContain(EmailSendPacer)
    expect(dynamic.exports).toContain(EMAIL_ADAPTER)
    expect(dynamic.exports).toContain(SMS_ADAPTER)
    expect(dynamic.exports).toContain(EMAIL_ADAPTER_MAP)
    expect(dynamic.exports).toContain(SMS_ADAPTER_MAP)
    expect(dynamic.exports).toContain(SENDER_STORE)

    const providerProvides = (dynamic.providers ?? []).map((p: { provide?: unknown }) => p.provide)
    expect(providerProvides).toContain(EMAIL_ADAPTER)
    expect(providerProvides).toContain(SMS_ADAPTER)
    expect(providerProvides).toContain(EMAIL_ADAPTER_MAP)
    expect(providerProvides).toContain(SMS_ADAPTER_MAP)

    // First 7 providers are adapter classes (Ches, Nodemailer, Log, AWS email + SMS adapters)
    const adapterProviders = (dynamic.providers ?? []).slice(0, 7)
    expect(adapterProviders).toContain(AwsEmailTransport)
    expect(adapterProviders).toContain(ChesEmailTransport)
    expect(adapterProviders).toContain(NodemailerEmailTransport)
    expect(adapterProviders).toContain(LogEmailTransport)
    expect(adapterProviders).toContain(TwilioSmsTransport)
    expect(adapterProviders).toContain(AcsSmsTransport)
    expect(adapterProviders).toContain(AwsSmsTransport)
  })

  it('sends SMS through the circuit breaker, whichever provider is configured', () => {
    const provider = (AdaptersModule.forRoot().providers ?? []).find(
      (p) => (p as { provide?: unknown }).provide === SMS_ADAPTER,
    ) as { useFactory: (...args: unknown[]) => unknown }
    const acs = { name: 'acs', send: vi.fn() }
    const wrapped = { name: 'acs', send: vi.fn() }
    const breaker = { wrap: vi.fn(() => wrapped) }

    const adapter = provider.useFactory({ acs }, { get: () => 'acs' }, breaker)

    expect(breaker.wrap).toHaveBeenCalledWith(acs)
    expect(adapter).toBe(wrapped)
  })

  it('sends SMS through AWS when no provider is configured', () => {
    const provider = (AdaptersModule.forRoot().providers ?? []).find(
      (p) => (p as { provide?: unknown }).provide === SMS_ADAPTER,
    ) as { useFactory: (...args: unknown[]) => unknown }
    const acs = { name: 'acs', send: vi.fn() }
    const aws = { name: 'aws', send: vi.fn() }
    const breaker = { wrap: vi.fn((transport) => transport) }

    const adapter = provider.useFactory({ acs, aws }, { get: () => undefined }, breaker)

    expect(adapter).toBe(aws)
  })

  describe('resolveEmailAdapter', () => {
    const transports = () => ({
      ches: { name: 'ches', send: vi.fn() },
      aws: { name: 'aws', send: vi.fn() },
      nodemailer: { name: 'nodemailer', send: vi.fn() },
    })
    const wrapping = () => {
      const wrapped = { name: 'wrapped', send: vi.fn() }
      return { wrapped, breaker: { wrap: vi.fn(() => wrapped) } as unknown as EmailCircuitBreaker }
    }

    it('sends through AWS behind the email circuit breaker when no provider is configured', () => {
      const map = transports()
      const { wrapped, breaker } = wrapping()

      expect(resolveEmailAdapter(undefined, map, breaker)).toBe(wrapped)
      expect(breaker.wrap).toHaveBeenCalledWith(map.aws)
    })

    it('returns CHES unwrapped, since it runs its own breaker', () => {
      const map = transports()
      const { breaker } = wrapping()

      expect(resolveEmailAdapter('ches', map, breaker)).toBe(map.ches)
      expect(breaker.wrap).not.toHaveBeenCalled()
    })

    it('wraps any other configured provider', () => {
      const map = transports()
      const { breaker } = wrapping()

      resolveEmailAdapter('nodemailer', map, breaker)

      expect(breaker.wrap).toHaveBeenCalledWith(map.nodemailer)
    })

    it('falls back to AWS for an unknown or passthrough key', () => {
      const map = transports()
      const { breaker } = wrapping()

      resolveEmailAdapter('nope', map, breaker)
      resolveEmailAdapter('ches:passthrough', map, breaker)

      expect(breaker.wrap).toHaveBeenNthCalledWith(1, map.aws)
      expect(breaker.wrap).toHaveBeenNthCalledWith(2, map.aws)
    })
  })
})
