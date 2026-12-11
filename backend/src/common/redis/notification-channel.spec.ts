import { vi } from 'vitest'

/**
 * REDIS_KEY_PREFIX is resolved once at import time, so each case re-imports the module with
 * the environment it is asserting about.
 */
const load = async () => {
  vi.resetModules()
  return import('./notification-channel.js')
}

describe('notification channel names', () => {
  const env = { ...process.env }

  beforeEach(() => {
    delete process.env.REDIS_KEY_PREFIX
    delete process.env.RELEASE_NAME
  })

  afterAll(() => {
    process.env = env
  })

  it('prefixes the channel so pub/sub is scoped to this deployment', async () => {
    process.env.RELEASE_NAME = 'common-notify-dev'
    const { notificationChangedChannel, NOTIFICATION_CHANGED_PATTERN } = await load()

    expect(notificationChangedChannel('tenant-a')).toBe(
      'common-notify-dev:notification:changed:tenant-a',
    )
    expect(NOTIFICATION_CHANGED_PATTERN).toBe('common-notify-dev:notification:changed:*')
  })

  it('keeps two deployments on the same Redis apart', async () => {
    process.env.RELEASE_NAME = 'common-notify-123'
    const a = await load()
    process.env.RELEASE_NAME = 'common-notify-456'
    const b = await load()

    // The bug this fixes: both sides used `notification:changed:tenant-a` and each received
    // the other's messages, because pub/sub ignores the Redis `db`.
    expect(a.notificationChangedChannel('tenant-a')).not.toBe(
      b.notificationChangedChannel('tenant-a'),
    )
    // And neither deployment's pattern matches the other's channel.
    expect(a.notificationChangedChannel('tenant-a')).not.toMatch(/^common-notify-456:/)
    expect(b.NOTIFICATION_CHANGED_PATTERN.startsWith('common-notify-456:')).toBe(true)
  })

  it('recovers the tenant id from its own channel name', async () => {
    process.env.RELEASE_NAME = 'common-notify-prod'
    const { notificationChangedChannel, tenantIdFromChannel } = await load()

    for (const tenantId of ['tenant-a', 'a:b', '']) {
      expect(tenantIdFromChannel(notificationChangedChannel(tenantId))).toBe(tenantId)
    }
  })

  it('falls back to "notify" when no release name is set, as it is locally', async () => {
    const { notificationChangedChannel } = await load()
    expect(notificationChangedChannel('tenant-a')).toBe('notify:notification:changed:tenant-a')
  })

  it('prefers REDIS_KEY_PREFIX over RELEASE_NAME', async () => {
    process.env.RELEASE_NAME = 'from-release'
    process.env.REDIS_KEY_PREFIX = 'from-explicit'
    const { notificationChangedChannel } = await load()
    expect(notificationChangedChannel('t')).toBe('from-explicit:notification:changed:t')
  })
})
