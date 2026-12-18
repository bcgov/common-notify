import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Logger } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import { SmsPacingError, SmsSendPacer } from './sms-send-pacer'
import { TransientDeliveryError } from '../../../delivery-errors'
import { smsPaceKey } from '../../../delivery-keys'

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
const pacer = (perSecond: number | undefined = 1) =>
  new SmsSendPacer(config({ redis, 'awsSms.sendsPerSecondPerNumber': perSecond }))

describe('SmsSendPacer', () => {
  beforeEach(() => {
    redisEval.mockReset()
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  it('reserves the sending number’s next slot, spaced a quarter wider than 1/rate', async () => {
    redisEval.mockResolvedValue(0)

    await pacer(4).waitForSlot('+15551234567')

    expect(redisEval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      smsPaceKey('+15551234567'),
      313,
      30_000,
    )
  })

  it('reserves one slot per message part, and lets a longer message wait longer', async () => {
    redisEval.mockResolvedValue(0)

    await pacer(1).waitForSlot('+15551234567', 4)

    expect(redisEval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      smsPaceKey('+15551234567'),
      5000,
      120_000,
    )
  })

  it('waits until the reserved slot', async () => {
    redisEval.mockResolvedValue(60)
    const started = Date.now()

    await pacer().waitForSlot('+15551234567')

    expect(Date.now() - started).toBeGreaterThanOrEqual(55)
  })

  it('throws a transient pacing error when the next slot is too far off', async () => {
    redisEval.mockResolvedValue(-1)

    const error = await pacer()
      .waitForSlot('+15551234567')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(SmsPacingError)
    expect(error).toBeInstanceOf(TransientDeliveryError)
  })

  it('sends unpaced when Redis fails', async () => {
    redisEval.mockRejectedValue(new Error('Command timed out'))

    await expect(pacer().waitForSlot('+15551234567')).resolves.toBeUndefined()
  })

  it.each([
    ['no rate', { redis, 'awsSms.sendsPerSecondPerNumber': 0 }],
    ['no Redis', { 'awsSms.sendsPerSecondPerNumber': 1 }],
  ])('does not pace with %s', async (_, values) => {
    await new SmsSendPacer(config(values)).waitForSlot('+15551234567')

    expect(redisEval).not.toHaveBeenCalled()
  })
})
