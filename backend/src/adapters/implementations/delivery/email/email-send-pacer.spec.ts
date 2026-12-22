import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ConfigService } from '@nestjs/config'
import { EmailPacingError, EmailSendPacer } from './email-send-pacer'
import { RateLimitedDeliveryError } from '../../../delivery-errors'
import { EMAIL_PACE_KEY } from '../../../delivery-keys'

const redisEval = vi.fn()
vi.mock('../../../../queue/redis-connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../queue/redis-connection')>()),
  createSendPathRedisClient: vi.fn(() => ({
    eval: redisEval,
    status: 'ready',
    quit: vi.fn().mockResolvedValue('OK'),
  })),
}))

const redis = { host: 'localhost', port: 6379 }
const config = (values: Record<string, unknown>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService
const pacer = (perSecond: number | undefined = 10) =>
  new EmailSendPacer(config({ redis, 'awsEmail.sendsPerSecond': perSecond }))

describe('EmailSendPacer', () => {
  beforeEach(() => {
    redisEval.mockReset()
  })

  it('reserves one account-wide slot per recipient, spaced a quarter wider than 1/rate', async () => {
    redisEval.mockResolvedValue(0)

    await pacer(10).waitForSlot(3)

    expect(redisEval).toHaveBeenCalledWith(expect.any(String), 1, EMAIL_PACE_KEY, 375, 30_000)
  })

  it('throws a rate-limit error when the next slot is too far off, so the breaker ignores it', async () => {
    redisEval.mockResolvedValue(-1)

    const error = await pacer()
      .waitForSlot(1)
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(EmailPacingError)
    expect(error).toBeInstanceOf(RateLimitedDeliveryError)
  })

  it.each([
    ['no rate', { redis, 'awsEmail.sendsPerSecond': 0 }],
    ['no Redis', { 'awsEmail.sendsPerSecond': 10 }],
  ])('does not pace with %s', async (_, values) => {
    await new EmailSendPacer(config(values)).waitForSlot(1)

    expect(redisEval).not.toHaveBeenCalled()
  })
})
