import { Test, TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { vi } from 'vitest'
import { TenantsService, sendingDisabledMessage } from './tenants.service'
import { TenantSendingHistory } from './entities/tenant-sending-history.entity'
import { Tenant } from './entities/tenant.entity'
import { seedTenantLimitDefaults } from '../../usage/tenant-limit-defaults'

vi.mock('../../usage/tenant-limit-defaults', () => ({ seedTenantLimitDefaults: vi.fn() }))

describe('TenantsService', () => {
  let service: TenantsService

  const mockTenant: Tenant = {
    id: 'uuid-1',
    externalId: 'ext-123',
    name: 'test-tenant',
    ministryName: null,
    description: null,
    slug: 'test-tenant',
    status: 'active',
    statusCode: {
      code: 'ACTIVE',
      description: 'Active tenant',
      createdAt: new Date(),
      createdBy: 'system',
      updatedAt: new Date(),
      updatedBy: 'system',
    } as any,
    createdAt: new Date(),
    createdBy: 'user@example.com',
    updatedAt: new Date(),
    updatedBy: 'user@example.com',
    isDeleted: false,
    disabledReason: null,
    disabledBy: null,
    disabledByName: null,
    disabledAt: null,
  }

  const mockRepository = {
    createQueryBuilder: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    update: vi.fn(),
    manager: {} as unknown,
  }

  // New tenants are saved through a transaction; its save delegates to the repository mock so
  // tests can stub and assert one save.
  const txManager = {
    save: (_entity: unknown, value: Tenant) => mockRepository.save(value),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantsService,
        {
          provide: getRepositoryToken(Tenant),
          useValue: mockRepository,
        },
      ],
    }).compile()

    service = module.get<TenantsService>(TenantsService)
    vi.clearAllMocks()
    mockRepository.manager = {
      transaction: (work: (m: typeof txManager) => unknown) => work(txManager),
    }
  })

  describe('create', () => {
    it('should create a new tenant with externalId', async () => {
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockResolvedValue(mockTenant)

      const result = await service.create({
        name: 'test-tenant',
        externalId: 'ext-123',
        slug: 'test-tenant',
        createdBy: 'user@example.com',
      })

      expect(result.tenant).toEqual(mockTenant)
      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { name: 'test-tenant' },
      })
      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'test-tenant',
          slug: 'test-tenant',
          externalId: 'ext-123',
        }),
      )
      expect(mockRepository.save).toHaveBeenCalled()
      expect(seedTenantLimitDefaults).toHaveBeenCalledWith(txManager, mockTenant.id)
    })

    it('fails the create when the default limits cannot be seeded', async () => {
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockResolvedValue(mockTenant)
      vi.mocked(seedTenantLimitDefaults).mockRejectedValueOnce(new Error('insert failed'))

      await expect(
        service.create({
          name: 'test-tenant',
          externalId: 'ext-123',
          createdBy: 'user@example.com',
        }),
      ).rejects.toThrow('insert failed')
    })

    it('should auto-generate slug from name if not provided', async () => {
      const tenantWithAutoSlug = { ...mockTenant, slug: 'test-tenant' }
      mockRepository.findOne.mockResolvedValueOnce(null) // findByName
      mockRepository.findOne.mockResolvedValueOnce(null) // findBySlug
      mockRepository.create.mockReturnValue(tenantWithAutoSlug)
      mockRepository.save.mockResolvedValue(tenantWithAutoSlug)

      const result = await service.create({
        name: 'Test Tenant',
        externalId: 'ext-456',
      })

      expect(result.tenant.slug).toBe('test-tenant')
    })

    it('should throw BadRequestException if tenant already exists', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)

      await expect(service.create({ name: 'test-tenant' })).rejects.toThrow(BadRequestException)
    })

    it('should throw BadRequestException if slug already exists', async () => {
      mockRepository.findOne.mockResolvedValueOnce(null) // findByName returns null
      mockRepository.findOne.mockResolvedValueOnce(mockTenant) // findBySlug returns tenant

      await expect(service.create({ name: 'new-name', slug: 'test-tenant' })).rejects.toThrow(
        BadRequestException,
      )
    })

    it('should handle database errors during creation', async () => {
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockRejectedValue(new Error('Database error'))

      await expect(service.create({ name: 'test-tenant' })).rejects.toThrow(Error)
    })

    it('should create tenant with minimal required data', async () => {
      mockRepository.findOne.mockResolvedValueOnce(null) // findByName
      mockRepository.findOne.mockResolvedValueOnce(null) // findBySlug
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockResolvedValue(mockTenant)

      const result = await service.create({ name: 'minimal-tenant' })

      expect(result.tenant).toEqual(mockTenant)
    })
  })

  it('lists only tenant IDs and names in alphabetical order, excluding deleted tenants', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      addOrderBy: vi.fn().mockReturnThis(),
      getMany: vi.fn().mockResolvedValue([{ id: 'tenant', name: 'Test tenant' }]),
    }
    mockRepository.createQueryBuilder.mockReturnValue(query)
    expect(await service.listOptions()).toEqual([{ id: 'tenant', name: 'Test tenant' }])
    expect(query.select).toHaveBeenCalledWith(['tenant.id', 'tenant.name'])
    expect(query.where).toHaveBeenCalledWith('tenant.isDeleted = :deleted', { deleted: false })
    expect(query.orderBy).toHaveBeenCalledWith('LOWER(tenant.name)', 'ASC')
  })

  describe('findAll', () => {
    it('should return all tenants', async () => {
      const allTenants = [mockTenant, { ...mockTenant, id: 2, name: 'tenant-2' }]
      mockRepository.find.mockResolvedValue(allTenants)

      const result = await service.findAll()

      expect(result).toEqual(allTenants)
      expect(mockRepository.find).toHaveBeenCalled()
    })

    it('should return empty array if no tenants exist', async () => {
      mockRepository.find.mockResolvedValue([])

      const result = await service.findAll()

      expect(result).toEqual([])
    })
  })

  describe('findOne', () => {
    it('should find a tenant by ID', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)

      const result = await service.findOne('uuid-1')

      expect(result).toEqual(mockTenant)
      expect(mockRepository.findOne).toHaveBeenCalledWith({ where: { id: 'uuid-1' } })
    })

    it('should return null if tenant not found', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      const result = await service.findOne('nonexistent-uuid')

      expect(result).toBeNull()
    })
  })

  describe('findByName', () => {
    it('should find a tenant by name', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)

      const result = await service.findByName('test-tenant')

      expect(result).toEqual(mockTenant)
      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { name: 'test-tenant' },
      })
    })

    it('should return null if tenant not found by name', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      const result = await service.findByName('nonexistent')

      expect(result).toBeNull()
    })
  })

  describe('findBySlug', () => {
    it('should find a tenant by slug', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)

      const result = await service.findBySlug('test-tenant')

      expect(result).toEqual(mockTenant)
      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { slug: 'test-tenant' },
      })
    })

    it('should return null if tenant not found by slug', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      const result = await service.findBySlug('nonexistent-slug')

      expect(result).toBeNull()
    })
  })

  describe('findByExternalId', () => {
    it('should find a tenant by external ID', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)

      const result = await service.findByExternalId('ext-123')

      expect(result).toEqual(mockTenant)
      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { externalId: 'ext-123' },
      })
    })

    it('should return null if tenant not found by external ID', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      const result = await service.findByExternalId('nonexistent-ext')

      expect(result).toBeNull()
    })
  })

  describe('update', () => {
    it('should update a tenant', async () => {
      const updatedTenant = { ...mockTenant, name: 'updated-tenant' }
      mockRepository.findOne.mockResolvedValue(mockTenant)
      mockRepository.save.mockResolvedValue(updatedTenant)

      const result = await service.update('uuid-1', { name: 'updated-tenant' })

      expect(result).toEqual(updatedTenant)
      expect(mockRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'updated-tenant',
        }),
      )
    })

    it('should throw NotFoundException if tenant does not exist', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      await expect(service.update('nonexistent-uuid', {})).rejects.toThrow(NotFoundException)
    })

    it('should update multiple fields', async () => {
      const updateData = {
        name: 'new-name',
        status: 'disabled' as const,
      }
      const updatedTenant = { ...mockTenant, ...updateData }
      mockRepository.findOne.mockResolvedValue(mockTenant)
      mockRepository.save.mockResolvedValue(updatedTenant)

      const result = await service.update('uuid-1', updateData)

      expect(result).toEqual(updatedTenant)
      expect(mockRepository.save).toHaveBeenCalledWith(expect.objectContaining(updateData))
    })
  })

  describe('delete', () => {
    it('should soft delete a tenant', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)
      mockRepository.update.mockResolvedValue({ affected: 1 })

      await service.delete('uuid-1')

      expect(mockRepository.update).toHaveBeenCalledWith('uuid-1', { isDeleted: true })
    })

    it('should throw NotFoundException if tenant does not exist', async () => {
      mockRepository.findOne.mockResolvedValue(null)

      await expect(service.delete('nonexistent-uuid')).rejects.toThrow(NotFoundException)
    })

    it('should handle database errors during deletion', async () => {
      mockRepository.findOne.mockResolvedValue(mockTenant)
      mockRepository.update.mockRejectedValue(new Error('Database error'))

      await expect(service.delete('uuid-1')).rejects.toThrow(Error)
    })
  })

  describe('sending controls', () => {
    const actor = { id: 'padmin', name: 'Pat Admin' }
    const tenantRow = (status: string, disabledReason: string | null = null) => {
      const qb = {
        select: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        getOne: vi.fn().mockResolvedValue({ id: 'uuid-1', status, disabledReason }),
      }
      ;(mockRepository as Record<string, unknown>).createQueryBuilder = vi.fn(() => qb)
    }

    describe('assertCanSend', () => {
      it('rejects a disabled tenant with the reason the admin gave', async () => {
        tenantRow('disabled', 'Unpaid invoice')

        await expect(service.assertCanSend('uuid-1')).rejects.toThrow(
          new ForbiddenException(
            'Sending is disabled for this tenant by the Notify team: Unpaid invoice',
          ),
        )
      })

      it('lets an active tenant send', async () => {
        tenantRow('active')

        await expect(service.assertCanSend('uuid-1')).resolves.toBeUndefined()
      })
    })

    it('words the rejection without a reason when none was recorded', () => {
      expect(sendingDisabledMessage(null)).toBe(
        'Sending is disabled for this tenant by the Notify team.',
      )
    })

    describe('setSending', () => {
      function withTransaction(current: { status: string } | null) {
        const manager = {
          findOne: vi.fn().mockResolvedValue(current && { id: 'uuid-1', ...current }),
          query: vi.fn().mockResolvedValue(undefined),
          create: vi.fn((_entity, values) => values),
          save: vi.fn().mockResolvedValue(undefined),
        }
        ;(mockRepository as Record<string, unknown>).manager = {
          transaction: (work: (m: typeof manager) => unknown) => work(manager),
        }
        return manager
      }

      it('requires a reason to disable, before touching the database', async () => {
        const manager = withTransaction({ status: 'active' })

        await expect(service.setSending('uuid-1', false, '   ', actor)).rejects.toBeInstanceOf(
          BadRequestException,
        )
        expect(manager.findOne).not.toHaveBeenCalled()
      })

      it('disables under a row lock, recording who, why and the history row', async () => {
        const manager = withTransaction({ status: 'active' })

        await expect(service.setSending('uuid-1', false, ' Unpaid invoice ', actor)).resolves.toBe(
          false,
        )

        expect(manager.findOne).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
        )
        const [, params] = manager.query.mock.calls[0]
        expect(params).toEqual([
          'uuid-1',
          'disabled',
          'Unpaid invoice',
          'padmin',
          'Pat Admin',
          expect.any(Date),
          'padmin',
        ])
        expect(manager.create).toHaveBeenCalledWith(TenantSendingHistory, {
          tenantId: 'uuid-1',
          enabled: false,
          reason: 'Unpaid invoice',
          createdBy: 'padmin',
          createdByName: 'Pat Admin',
        })
      })

      it('enables, clearing the disabled details but keeping them in the history', async () => {
        const manager = withTransaction({ status: 'disabled' })

        await service.setSending('uuid-1', true, 'ignored', actor)

        const [, params] = manager.query.mock.calls[0]
        expect(params).toEqual(['uuid-1', 'active', null, null, null, null, 'padmin'])
        expect(manager.create).toHaveBeenCalledWith(
          TenantSendingHistory,
          expect.objectContaining({ enabled: true, reason: null }),
        )
      })

      it('changes and records nothing when the tenant is already in that state', async () => {
        const manager = withTransaction({ status: 'disabled' })

        await service.setSending('uuid-1', false, 'Again', actor)

        expect(manager.query).not.toHaveBeenCalled()
        expect(manager.save).not.toHaveBeenCalled()
      })

      it('reports a tenant that does not exist', async () => {
        withTransaction(null)

        await expect(service.setSending('missing', true, undefined, actor)).rejects.toBeInstanceOf(
          NotFoundException,
        )
      })
    })

    it('gives a tenant first synced from CSTAR the default limits', async () => {
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockResolvedValue(mockTenant)

      await service.upsertFromCstar({ id: 'ext-123', name: 'test-tenant' })

      expect(seedTenantLimitDefaults).toHaveBeenCalledWith(txManager, mockTenant.id)
    })

    it.each([
      { ministryName: 'Environment', description: 'Park notifications' },
      { ministryName: null, description: null },
    ])('persists CSTAR metadata on insert: %j', async (metadata) => {
      mockRepository.findOne.mockResolvedValue(null)
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockResolvedValue(mockTenant)

      await service.upsertFromCstar({ id: 'ext-123', name: 'test-tenant', ...metadata })

      expect(mockRepository.create).toHaveBeenCalledWith(expect.objectContaining(metadata))
    })

    it.each([
      { ministryName: 'Environment', description: 'Park notifications' },
      { ministryName: null, description: null },
    ])('replaces existing CSTAR metadata on update: %j', async (metadata) => {
      mockRepository.findOne.mockResolvedValueOnce({
        ...mockTenant,
        ministryName: 'Old ministry',
        description: 'Old description',
      })
      mockRepository.update.mockResolvedValueOnce({ affected: 1 })

      const result = await service.upsertFromCstar({
        id: 'ext-123',
        name: 'test-tenant',
        ...metadata,
      })

      expect(mockRepository.update).toHaveBeenCalledWith(
        'uuid-1',
        expect.objectContaining(metadata),
      )
      expect(result).toMatchObject(metadata)
    })

    it('preserves CSTAR metadata when retrying a conflicting slug', async () => {
      mockRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...mockTenant, externalId: 'another-tenant' })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
      mockRepository.create.mockReturnValue(mockTenant)
      mockRepository.save.mockResolvedValue(mockTenant)
      const metadata = { ministryName: 'Environment', description: 'Park notifications' }

      await service.upsertFromCstar({ id: 'ext-123', name: 'test-tenant', ...metadata })

      expect(mockRepository.create).toHaveBeenCalledWith(expect.objectContaining(metadata))
    })

    it("updates only CSTAR's fields on sync, so it can't undo a disable", async () => {
      mockRepository.findOne.mockResolvedValueOnce({ ...mockTenant, status: 'disabled' })
      mockRepository.update.mockResolvedValueOnce({ affected: 1 })

      await service.upsertFromCstar({ id: 'ext-123', name: 'Renamed' })

      expect(mockRepository.update).toHaveBeenCalledWith('uuid-1', {
        name: 'Renamed',
        ministryName: null,
        description: null,
        slug: 'test-tenant',
        updatedAt: expect.any(Date),
      })
      expect(mockRepository.save).not.toHaveBeenCalled()
    })
  })
})
