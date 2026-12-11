import { ConfigService } from '@nestjs/config'
import { vi } from 'vitest'

const clients = vi.hoisted(() => {
  const make = () => ({
    psubscribe: vi.fn(),
    publish: vi.fn().mockResolvedValue(1),
    on: vi.fn(),
    punsubscribe: vi.fn(),
    quit: vi.fn(),
  })
  return { created: [] as ReturnType<typeof make>[], make }
})

// Mocked so the service can be built without bullmq or a real Redis, and so the test can
// assert it goes through createRedisClient rather than constructing ioredis itself.
vi.mock('../../queue/redis-connection', () => ({
  createRedisClient: vi.fn((_config: unknown, context: string) => {
    const client = clients.make()
    ;(client as unknown as { context: string }).context = context
    clients.created.push(client)
    return client
  }),
}))

describe('NotificationPubSubService channel scoping', () => {
  const mockConfigService = {
    get: vi.fn().mockReturnValue({ host: 'localhost', port: 6379, db: 0 }),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    clients.created.length = 0
    vi.stubEnv('REDIS_KEY_PREFIX', '')
    vi.stubEnv('RELEASE_NAME', '')
  })

  afterEach(() => vi.unstubAllEnvs())

  /** Built here rather than in beforeEach so env stubs are in place before module import. */
  const build = async () => {
    const { NotificationPubSubService } = await import('./notification-pubsub.service.js')
    const service = new NotificationPubSubService(mockConfigService as unknown as ConfigService)
    ;(service as unknown as { onModuleInit: () => void }).onModuleInit()
    return service
  }

  it('subscribes to the prefixed pattern, not the bare one', async () => {
    await build()
    const [subscriber] = clients.created
    const [pattern] = subscriber.psubscribe.mock.calls[0]
    expect(pattern).toBe('notify:notification:changed:*')
    expect(pattern).not.toBe('notification:changed:*')
  })

  it('publishes on the prefixed channel', async () => {
    const service = await build()
    await service.publish('tenant-a', { id: 'n1', status: 'COMPLETED' } as never)
    const publisher = clients.created[1]
    expect(publisher.publish).toHaveBeenCalledWith(
      'notify:notification:changed:tenant-a',
      expect.any(String),
    )
  })

  it('builds both clients through createRedisClient so error logging is attached', async () => {
    const { createRedisClient } = await import('../../queue/redis-connection.js')
    await build()
    expect(createRedisClient).toHaveBeenCalledTimes(2)
    expect(clients.created).toHaveLength(2)
  })

  it('routes a message on its own channel to the tenant subject', async () => {
    const service = await build()
    const seen: unknown[] = []
    service.getObservable('tenant-a').subscribe((dto) => seen.push(dto))

    const subscriber = clients.created[0]
    const handler = subscriber.on.mock.calls.find(([event]) => event === 'pmessage')![1]
    handler(
      'notify:notification:changed:*',
      'notify:notification:changed:tenant-a',
      JSON.stringify({ id: 'n1', status: 'COMPLETED' }),
    )

    expect(seen).toHaveLength(1)
  })
})
