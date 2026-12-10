import 'reflect-metadata'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { ForbiddenException } from '@nestjs/common'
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
  // NotifyFrontendRoleGuard attaches the selected tenant, the user's guid and CSTAR roles.
  const requestAs = (...cstarRoles: CstarRole[]) =>
    ({ tenant: { id: 't-1' }, userGuid: 'user-guid', cstarRoles }) as never
  const req = requestAs(CstarRole.NOTIFY_OPERATIONS_ADMIN)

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

  it('is open to every tenant role', () => {
    const roles = [
      CstarRole.NOTIFY_VIEWER,
      CstarRole.NOTIFY_TEMPLATE_EDITOR,
      CstarRole.NOTIFY_OPERATIONS_ADMIN,
    ]
    expect(Reflect.getMetadata(ROLES_KEY, controller.getTutorial)).toEqual(roles)
    expect(Reflect.getMetadata(ROLES_KEY, controller.updateTutorial)).toEqual(roles)
  })

  it('lets a viewer review Get Started and dismiss, but nothing else', async () => {
    const viewer = requestAs(CstarRole.NOTIFY_VIEWER)
    await controller.updateTutorial(viewer, { getStartedVisited: true, dismissed: true })
    expect(service.markComplete).toHaveBeenCalledWith(
      't-1',
      ['getStartedVisited', 'dismissed'],
      'user-guid',
    )

    for (const flag of ['tenantSettingsVisited', 'templateCreated', 'eventCreated']) {
      await expect(controller.updateTutorial(viewer, { [flag]: true })).rejects.toThrow(
        ForbiddenException,
      )
    }
    expect(service.markComplete).toHaveBeenCalledTimes(1)
  })

  it('lets a template editor complete the template and event steps, but not settings', async () => {
    const editor = requestAs(CstarRole.NOTIFY_TEMPLATE_EDITOR)
    await controller.updateTutorial(editor, { templateCreated: true, eventCreated: true })
    expect(service.markComplete).toHaveBeenCalledWith(
      't-1',
      ['templateCreated', 'eventCreated'],
      'user-guid',
    )

    await expect(
      controller.updateTutorial(editor, { tenantSettingsVisited: true }),
    ).rejects.toThrow(ForbiddenException)
    expect(service.markComplete).toHaveBeenCalledTimes(1)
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
