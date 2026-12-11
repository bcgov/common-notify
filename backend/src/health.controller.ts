import { Controller, Get, Inject, Optional } from '@nestjs/common'
import { HealthCheck, HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus'
import type { HealthIndicatorResult } from '@nestjs/terminus'
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import type Redis from 'ioredis'
import { Public } from './common/decorators/public.decorator'
import { ProviderToken } from './enum/provider-token.enum'

/**
 * Upper bound on the readiness Redis PING. The REDIS_CLIENT connection keeps ioredis's offline
 * queue, so during an outage a command waits rather than failing, and without this the endpoint
 * would hang until the kubelet's own probe timeout instead of answering 503.
 */
const REDIS_PING_TIMEOUT_MS = Number.parseInt(process.env.HEALTH_REDIS_TIMEOUT_MS || '1000', 10)

@ApiTags('Service')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    @Optional()
    @Inject(ProviderToken.REDIS_CLIENT)
    private readonly redis?: Redis | null,
  ) {}

  /**
   * LIVENESS. Deliberately does not check Redis.
   *
   * A Redis outage affects every pod at once, so failing liveness on it would restart the whole
   * deployment simultaneously - which fixes nothing, because the pods are not the broken part,
   * and throws away in-flight work. Readiness below is the correct lever: it takes pods out of
   * rotation and lets them return by themselves (CCP-6652).
   */
  @Get()
  @ApiOperation({
    summary: 'Service liveness',
    description:
      'Reports whether the service and its database are reachable. Does not check Redis, so a ' +
      'Redis outage does not restart pods. Requires no authentication, so it is safe as a probe.',
  })
  @ApiOkResponse({
    description: 'The service is healthy.',
    schema: {
      example: {
        status: 'ok',
        info: { database: { status: 'up' } },
        error: {},
        details: { database: { status: 'up' } },
      },
    },
  })
  @ApiResponse({ status: 503, description: 'A dependency is unavailable; see `error`.' })
  @HealthCheck()
  @Public()
  check() {
    return this.health.check([() => this.db.pingCheck('database')])
  }

  /**
   * READINESS. Database plus Redis.
   *
   * A backend that cannot reach Redis cannot queue anything, but OpenShift reported every pod
   * Ready regardless - during the CCP-6557 review the DEV backend and four PR backends logged
   * about 9,000 ENOTFOUND in thirty minutes while still taking traffic.
   */
  @Get('ready')
  @ApiOperation({
    summary: 'Service readiness',
    description:
      'Reports whether the service can serve traffic: database and Redis both reachable. A pod ' +
      'that fails this is removed from the Service endpoints but is not restarted.',
  })
  @ApiOkResponse({
    description: 'The service is ready.',
    schema: {
      example: {
        status: 'ok',
        info: { database: { status: 'up' }, redis: { status: 'up' } },
        error: {},
        details: { database: { status: 'up' }, redis: { status: 'up' } },
      },
    },
  })
  @ApiResponse({ status: 503, description: 'A dependency is unavailable; see `error`.' })
  @HealthCheck()
  @Public()
  ready() {
    return this.health.check([() => this.db.pingCheck('database'), () => this.redisCheck()])
  }

  /**
   * Redis reachability. Throwing marks the overall check as errored, which @HealthCheck turns
   * into a 503; a missing client is reported up rather than down, because Redis is optional in
   * local runs and a readiness probe that can never pass there would be worse than no check.
   */
  private async redisCheck(): Promise<HealthIndicatorResult> {
    if (!this.redis) {
      return { redis: { status: 'up', note: 'not configured' } }
    }
    try {
      await this.pingWithTimeout(this.redis)
      return { redis: { status: 'up' } }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new Error(`redis: ${message}`, { cause: err })
    }
  }

  private async pingWithTimeout(redis: Redis): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        redis.ping(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`PING did not answer within ${REDIS_PING_TIMEOUT_MS}ms`)),
            REDIS_PING_TIMEOUT_MS,
          )
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
