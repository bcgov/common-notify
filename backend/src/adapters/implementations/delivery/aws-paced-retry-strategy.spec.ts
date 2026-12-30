import { describe, it, expect } from 'vitest'
import { AwsPacedRetryStrategy } from './aws-paced-retry-strategy'

type ErrorType = 'THROTTLING' | 'TRANSIENT' | 'SERVER_ERROR' | 'CLIENT_ERROR'

describe('AwsPacedRetryStrategy', () => {
  const strategy = new AwsPacedRetryStrategy()
  const refresh = async (errorType: ErrorType, retryCount = 0) =>
    strategy.refreshRetryTokenForRetry(
      { getRetryCount: () => retryCount, getRetryDelay: () => 0 },
      { errorType },
    )

  it('does not retry throttling, so the pacer decides when to send again', async () => {
    await expect(refresh('THROTTLING')).rejects.toThrow()
  })

  it('does not retry a client error', async () => {
    await expect(refresh('CLIENT_ERROR')).rejects.toThrow()
  })

  it.each<ErrorType>(['SERVER_ERROR', 'TRANSIENT'])('retries a %s', async (errorType) => {
    const token = await refresh(errorType)

    expect(token.getRetryCount()).toBe(1)
    expect(token.getRetryDelay()).toBe(0)
  })

  it('stops after three attempts in all', async () => {
    await expect(refresh('SERVER_ERROR', 1)).resolves.toBeDefined()
    await expect(refresh('SERVER_ERROR', 2)).rejects.toThrow()
  })
})
