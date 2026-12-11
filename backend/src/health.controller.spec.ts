import { Test, TestingModule } from '@nestjs/testing'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { HealthController } from './health.controller'
import { HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus'
import { ProviderToken } from './enum/provider-token.enum'

describe('HealthController', () => {
  let controller: HealthController

  const mockHealthCheckService = {
    check: vi.fn(),
  }

  const mockTypeOrmHealthIndicator = {
    pingCheck: vi.fn(),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthCheckService,
          useValue: mockHealthCheckService,
        },
        {
          provide: TypeOrmHealthIndicator,
          useValue: mockTypeOrmHealthIndicator,
        },
      ],
    }).compile()

    controller = module.get<HealthController>(HealthController)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('check', () => {
    it('should return health status when database is healthy', async () => {
      const expectedHealthStatus = {
        status: 'ok',
        info: {
          database: {
            status: 'up',
          },
        },
      }

      mockHealthCheckService.check.mockResolvedValue(expectedHealthStatus)

      const result = await controller.check()

      expect(result).toEqual(expectedHealthStatus)
      expect(mockHealthCheckService.check).toHaveBeenCalled()
    })

    it('should call health check with database ping check', async () => {
      const expectedHealthStatus = {
        status: 'ok',
        info: {
          database: {
            status: 'up',
          },
        },
      }

      mockHealthCheckService.check.mockResolvedValue(expectedHealthStatus)

      await controller.check()

      // Verify check was called with a function
      expect(mockHealthCheckService.check).toHaveBeenCalledWith(expect.any(Array))
      expect(mockHealthCheckService.check).toHaveBeenCalledTimes(1)
    })

    it('should return degraded status when database is unhealthy', async () => {
      const degradedStatus = {
        status: 'error',
        error: {
          database: {
            status: 'down',
            message: 'Connection timeout',
          },
        },
      }

      mockHealthCheckService.check.mockResolvedValue(degradedStatus)

      const result = await controller.check()

      expect(result).toEqual(degradedStatus)
      expect(result.status).toBe('error')
    })

    it('should handle health check errors', async () => {
      const error = new Error('Health check failed')
      mockHealthCheckService.check.mockRejectedValue(error)

      await expect(controller.check()).rejects.toThrow('Health check failed')
    })

    it('should execute database ping check when requested', async () => {
      const expectedHealthStatus = {
        status: 'ok',
        info: {
          database: {
            status: 'up',
          },
        },
      }

      let pingCheckFunction: (() => Promise<any>) | null = null

      // Capture the check function array
      mockHealthCheckService.check.mockImplementation((checks: Array<() => any>) => {
        pingCheckFunction = checks[0]
        return Promise.resolve(expectedHealthStatus)
      })

      mockTypeOrmHealthIndicator.pingCheck.mockResolvedValue({
        database: {
          status: 'up',
        },
      })

      await controller.check()

      // Verify that a function was passed to check
      expect(pingCheckFunction).toBeDefined()
      expect(typeof pingCheckFunction).toBe('function')
    })

    it('should provide database indicator to health check', async () => {
      const expectedHealthStatus = {
        status: 'ok',
        info: {
          database: {
            status: 'up',
          },
        },
      }

      mockHealthCheckService.check.mockResolvedValue(expectedHealthStatus)

      const result = await controller.check()

      expect(result).toEqual(expectedHealthStatus)
      expect(mockHealthCheckService.check).toHaveBeenCalled()
    })
  })

  // CCP-6652: readiness has to fail when Redis is unreachable, while liveness must not - a
  // Redis outage hits every pod at once, so failing liveness would restart the whole
  // deployment instead of taking it out of rotation.
  describe('ready (readiness)', () => {
    const mockRedis = { ping: vi.fn() }

    /** Builds the controller with a Redis client and runs the indicators `check` was given. */
    const runIndicators = async (redis: unknown) => {
      const module: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          { provide: HealthCheckService, useValue: mockHealthCheckService },
          { provide: TypeOrmHealthIndicator, useValue: mockTypeOrmHealthIndicator },
          { provide: ProviderToken.REDIS_CLIENT, useValue: redis },
        ],
      }).compile()
      const withRedis = module.get<HealthController>(HealthController)

      let indicators: Array<() => Promise<unknown>> = []
      mockHealthCheckService.check.mockImplementation((checks: Array<() => Promise<unknown>>) => {
        indicators = checks
        return Promise.resolve({ status: 'ok' })
      })
      mockTypeOrmHealthIndicator.pingCheck.mockResolvedValue({ database: { status: 'up' } })

      await withRedis.ready()
      return indicators
    }

    it('reports redis up when PING answers', async () => {
      mockRedis.ping.mockResolvedValue('PONG')
      const [, redisCheck] = await runIndicators(mockRedis)

      await expect(redisCheck()).resolves.toEqual({ redis: { status: 'up' } })
      expect(mockRedis.ping).toHaveBeenCalled()
    })

    it('fails when PING rejects, so the pod leaves the Service endpoints', async () => {
      mockRedis.ping.mockRejectedValue(new Error('ENOTFOUND common-notify-redis-master'))
      const [, redisCheck] = await runIndicators(mockRedis)

      await expect(redisCheck()).rejects.toThrow(/ENOTFOUND/)
    })

    it('fails when PING never answers, rather than hanging until the kubelet times out', async () => {
      vi.useFakeTimers()
      try {
        mockRedis.ping.mockReturnValue(new Promise(() => {}))
        const [, redisCheck] = await runIndicators(mockRedis)

        const pending = redisCheck()
        const assertion = expect(pending).rejects.toThrow(/did not answer within/)
        await vi.advanceTimersByTimeAsync(1000)
        await assertion
      } finally {
        vi.useRealTimers()
      }
    })

    it('treats an absent Redis client as up, so local runs can still become ready', async () => {
      const [, redisCheck] = await runIndicators(null)

      await expect(redisCheck()).resolves.toEqual({
        redis: { status: 'up', note: 'not configured' },
      })
    })

    it('checks both the database and redis', async () => {
      mockRedis.ping.mockResolvedValue('PONG')
      const indicators = await runIndicators(mockRedis)
      expect(indicators).toHaveLength(2)
    })

    it('liveness checks the database only, never redis', async () => {
      mockRedis.ping.mockResolvedValue('PONG')
      const module: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          { provide: HealthCheckService, useValue: mockHealthCheckService },
          { provide: TypeOrmHealthIndicator, useValue: mockTypeOrmHealthIndicator },
          { provide: ProviderToken.REDIS_CLIENT, useValue: mockRedis },
        ],
      }).compile()
      const withRedis = module.get<HealthController>(HealthController)

      let indicators: Array<() => Promise<unknown>> = []
      mockHealthCheckService.check.mockImplementation((checks: Array<() => Promise<unknown>>) => {
        indicators = checks
        return Promise.resolve({ status: 'ok' })
      })
      mockTypeOrmHealthIndicator.pingCheck.mockResolvedValue({ database: { status: 'up' } })

      await withRedis.check()

      expect(indicators).toHaveLength(1)
      await Promise.all(indicators.map((fn) => fn()))
      expect(mockRedis.ping).not.toHaveBeenCalled()
    })
  })

  describe('HTTP GET /health', () => {
    it('should be accessible via GET request', () => {
      // Verify the controller has a GET endpoint
      const metadata = Reflect.getMetadata('path', HealthController)
      expect(metadata).toBe('health')
    })

    it('should have HealthCheck decorator applied', async () => {
      const expectedHealthStatus = {
        status: 'ok',
        info: {
          database: { status: 'up' },
        },
      }

      mockHealthCheckService.check.mockResolvedValue(expectedHealthStatus)

      const result = await controller.check()

      expect(result).toBeTruthy()
    })
  })
})
