import { Test, TestingModule } from '@nestjs/testing'
import { GUARDS_METADATA } from '@nestjs/common/constants'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { UsersController } from './users.controller'
import { UsersService } from './users.service'
import { ConfigService } from '@nestjs/config'
import { AuthenticatedUserGuard } from '../../../common/guards/authenticated-user.guard'
import { NotifyFrontendRoleGuard } from '../../../common/guards/notify-frontend-role.guard'
import { ROLES_KEY } from '../../../common/decorators/roles.decorator'
import { CstarRole } from '../../../enum/cstar-role.enum'
import { CstarApiClient } from '../../../services/cstar/cstar-api.client'

describe('UsersController', () => {
  let controller: UsersController
  let usersService: { upsertUser: ReturnType<typeof vi.fn> }
  let cstarApiClient: { getTenantUsers: ReturnType<typeof vi.fn> }

  beforeEach(async () => {
    usersService = {
      upsertUser: vi.fn().mockResolvedValue({ user: {}, isNew: true, message: 'ok' }),
    }
    cstarApiClient = {
      getTenantUsers: vi.fn().mockResolvedValue([
        {
          id: 'tenant-user-1',
          createdDateTime: '2026-01-01T00:00:00Z',
          updatedDateTime: '2026-01-01T00:00:00Z',
          ssoUser: {
            ssoUserId: 'sso-1',
            firstName: 'Ada',
            lastName: 'Lovelace',
            displayName: 'Lovelace, Ada CITZ:EX',
            userName: 'ALOVELACE',
            email: 'ada.lovelace@gov.bc.ca',
            idpType: 'idir',
          },
        },
      ]),
    }

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: usersService },
        { provide: CstarApiClient, useValue: cstarApiClient },
      ],
    })
      // The guards' own behaviour is covered by their specs; here they are only wired up.
      .overrideGuard(AuthenticatedUserGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(NotifyFrontendRoleGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(ConfigService)
      .useValue({ getOrThrow: vi.fn() })
      .compile()

    controller = module.get<UsersController>(UsersController)
  })

  describe('guards', () => {
    it('has no controller-level guard, so each route chooses its own', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, UsersController)).toBeUndefined()
    })

    it('lets the login-time upsert through without a tenant', () => {
      expect(
        Reflect.getMetadata(GUARDS_METADATA, UsersController.prototype.upsertCurrentUser),
      ).toEqual([AuthenticatedUserGuard])
    })

    it('scopes the directory to a tenant the caller belongs to, with a Notify role', () => {
      const handler = UsersController.prototype.getAllUsers
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([NotifyFrontendRoleGuard])
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
        CstarRole.NOTIFY_VIEWER,
        CstarRole.NOTIFY_TEMPLATE_EDITOR,
        CstarRole.NOTIFY_OPERATIONS_ADMIN,
      ])
    })
  })

  describe('upsertCurrentUser', () => {
    it('derives identity from verified JWT claims, not the request body', async () => {
      const req: any = {
        // A malicious body attempting to upsert a different identity.
        body: { id: 'victim-guid', email: 'victim@gov.bc.ca', displayName: 'Victim' },
        user: {
          idir_user_guid: 'attacker-guid',
          email: 'attacker@gov.bc.ca',
          display_name: 'Attacker',
          idir_username: 'attacker@idir',
          given_name: 'Att',
          family_name: 'Acker',
          sub: 'sub-123',
        },
      }

      await controller.upsertCurrentUser(req)

      expect(usersService.upsertUser).toHaveBeenCalledTimes(1)
      const [dto, createdBy] = usersService.upsertUser.mock.calls[0]
      expect(dto).toEqual({
        id: 'attacker-guid',
        email: 'attacker@gov.bc.ca',
        displayName: 'Attacker',
        username: 'attacker@idir',
        givenName: 'Att',
        familyName: 'Acker',
      })
      // Never the body-supplied victim identity.
      expect(dto.id).not.toBe('victim-guid')
      expect(createdBy).toBe('attacker@idir')
    })

    it('falls back to sub when idir_user_guid is absent', async () => {
      const req: any = { user: { sub: 'sub-only' } }
      await controller.upsertCurrentUser(req)
      const [dto, createdBy] = usersService.upsertUser.mock.calls[0]
      expect(dto.id).toBe('sub-only')
      expect(createdBy).toBe('sub-only')
    })
  })

  describe('getAllUsers', () => {
    const req: any = {
      // Set by NotifyFrontendRoleGuard after it has validated x-tenant-id.
      tenant: { id: 'notify-tenant-uuid', externalId: 'cstar-tenant-1' },
      headers: { authorization: 'Bearer user-token', 'x-tenant-id': 'cstar-tenant-1' },
    }

    it("lists the guard-validated tenant's members from CSTAR with the caller's token", async () => {
      await controller.getAllUsers(req)

      expect(cstarApiClient.getTenantUsers).toHaveBeenCalledWith(
        'cstar-tenant-1',
        'Bearer user-token',
      )
    })

    it('reads the tenant from the guard, not the raw x-tenant-id header', async () => {
      await controller.getAllUsers({
        ...req,
        headers: { ...req.headers, 'x-tenant-id': 'some-other-tenant' },
      })

      expect(cstarApiClient.getTenantUsers).toHaveBeenCalledWith(
        'cstar-tenant-1',
        'Bearer user-token',
      )
    })

    it('returns only externalId and displayName (no contact details)', async () => {
      const result = await controller.getAllUsers(req)

      expect(result).toEqual({
        users: [{ externalId: 'sso-1', displayName: 'Lovelace, Ada CITZ:EX' }],
        count: 1,
      })
    })

    it('passes a CSTAR failure through rather than returning an empty directory', async () => {
      cstarApiClient.getTenantUsers.mockRejectedValueOnce(new Error('CSTAR unavailable'))

      await expect(controller.getAllUsers(req)).rejects.toThrow('CSTAR unavailable')
    })
  })
})
