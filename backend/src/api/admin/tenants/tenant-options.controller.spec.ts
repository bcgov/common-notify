import { Test } from '@nestjs/testing'
import { ValidationPipe, VersioningType } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TenantsController } from './tenants.controller'
import { TenantsService } from './tenants.service'
import { NotifyAdminGuard } from '../../../common/guards/notify-admin.guard'

describe('Tenant directory HTTP endpoint', () => {
  let app: INestApplication
  const listOptions = vi.fn()
  let allowed = true
  beforeEach(async () => {
    allowed = true
    listOptions.mockReset().mockResolvedValue([])
    const module = await Test.createTestingModule({
      controllers: [TenantsController],
      providers: [{ provide: TenantsService, useValue: { listOptions } }],
    })
      .overrideGuard(NotifyAdminGuard)
      .useValue({ canActivate: () => allowed })
      .compile()
    app = module.createNestApplication()
    app.enableVersioning({ type: VersioningType.URI })
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    )
    await app.init()
  })
  afterEach(async () => {
    await app.close()
  })

  it('returns the lightweight tenant directory', async () => {
    await request(app.getHttpServer()).get('/v1/admin/tenants/options').expect(200, [])
    expect(listOptions).toHaveBeenCalledWith()
  })
  it('enforces the controller guard', async () => {
    allowed = false
    await request(app.getHttpServer()).get('/v1/admin/tenants/options?search=Parks').expect(403)
    expect(listOptions).not.toHaveBeenCalled()
  })
})
