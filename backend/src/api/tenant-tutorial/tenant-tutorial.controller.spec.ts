import 'reflect-metadata'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { TenantTutorialController } from './tenant-tutorial.controller'
import type { TenantTutorialService } from './tenant-tutorial.service'
import { UpdateTenantTutorialDto } from './schemas/tenant-tutorial.dto'
import { ROLES_KEY } from '../../common/decorators/roles.decorator'
import { CstarRole } from '../../enum/cstar-role.enum'

describe('TenantTutorialController', () => {
  const state = {
    getStartedVisited: false,
    tenantSettingsVisited: false,
    templateCreated: true,
    eventCreated: false,
    dismissed: false,
  }
  const service = { get: vi.fn(), markComplete: vi.fn() }
  const controller = new TenantTutorialController(service as unknown as TenantTutorialService)
  // NotifyFrontendRoleGuard attaches the selected tenant and the user's guid to the request.
  const req = { tenant: { id: 't-1' }, userGuid: 'user-guid' } as never

  beforeEach(() => {
    vi.clearAllMocks()
    service.get.mockResolvedValue(state)
    service.markComplete.mockResolvedValue(state)
  })

  it("returns the selected tenant's progress", async () => {
    await expect(controller.getTutorial(req)).resolves.toBe(state)
    expect(service.get).toHaveBeenCalledWith('t-1')
  })

  it('marks the requested steps complete as the signed-in user', async () => {
    await expect(
      controller.updateTutorial(req, { tenantSettingsVisited: true, dismissed: true }),
    ).resolves.toBe(state)
    expect(service.markComplete).toHaveBeenCalledWith(
      't-1',
      ['tenantSettingsVisited', 'dismissed'],
      'user-guid',
    )
  })

  it('is limited to template editors and operations admins', () => {
    const editors = [CstarRole.NOTIFY_TEMPLATE_EDITOR, CstarRole.NOTIFY_OPERATIONS_ADMIN]
    expect(Reflect.getMetadata(ROLES_KEY, controller.getTutorial)).toEqual(editors)
    expect(Reflect.getMetadata(ROLES_KEY, controller.updateTutorial)).toEqual(editors)
  })

  describe('UpdateTenantTutorialDto', () => {
    const errors = (body: object) => validateSync(plainToInstance(UpdateTenantTutorialDto, body))

    it('accepts true', () => {
      expect(errors({ templateCreated: true, dismissed: true })).toHaveLength(0)
    })

    it('rejects false, so a completed step cannot be cleared', () => {
      expect(errors({ templateCreated: false })).not.toHaveLength(0)
    })
  })
})
