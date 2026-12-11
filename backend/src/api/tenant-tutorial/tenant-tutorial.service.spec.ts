import { vi, describe, it, expect, beforeEach } from 'vitest'
import type { Repository } from 'typeorm'
import { TenantTutorialService } from './tenant-tutorial.service'
import type { TenantTutorial } from './entities/tenant-tutorial.entity'

describe('TenantTutorialService', () => {
  const columns: Record<string, string> = {
    tenantSettingsVisited: 'tenant_settings_visited',
    templateCreated: 'template_created',
    eventCreated: 'event_created',
    dismissed: 'dismissed',
  }
  const builder = {
    insert: vi.fn(),
    values: vi.fn(),
    orUpdate: vi.fn(),
    execute: vi.fn(),
  }
  const repository = {
    findOne: vi.fn(),
    createQueryBuilder: vi.fn(() => builder),
    metadata: {
      findColumnWithPropertyName: (name: string) => ({ databaseName: columns[name] }),
    },
  }
  const service = new TenantTutorialService(repository as unknown as Repository<TenantTutorial>)

  beforeEach(() => {
    vi.clearAllMocks()
    builder.insert.mockReturnValue(builder)
    builder.values.mockReturnValue(builder)
    builder.orUpdate.mockReturnValue(builder)
    builder.execute.mockResolvedValue(undefined)
    repository.findOne.mockResolvedValue(null)
  })

  it('reports nothing done for a tenant with no row', async () => {
    await expect(service.get('t-1')).resolves.toEqual({
      getStartedVisited: false,
      tenantSettingsVisited: false,
      templateCreated: false,
      eventCreated: false,
      dismissed: false,
    })
    expect(repository.findOne).toHaveBeenCalledWith({ where: { tenantId: 't-1' } })
  })

  it("returns the tenant's stored flags", async () => {
    repository.findOne.mockResolvedValue({
      getStartedVisited: true,
      tenantSettingsVisited: true,
      templateCreated: false,
      eventCreated: true,
      dismissed: false,
    })

    await expect(service.get('t-1')).resolves.toEqual({
      getStartedVisited: true,
      tenantSettingsVisited: true,
      templateCreated: false,
      eventCreated: true,
      dismissed: false,
    })
  })

  it('upserts only the given flags, so others are left as they are', async () => {
    await service.markComplete('t-1', ['templateCreated', 'dismissed'], 'user-guid')

    expect(builder.values).toHaveBeenCalledWith({
      tenantId: 't-1',
      templateCreated: true,
      dismissed: true,
      createdBy: 'user-guid',
      updatedBy: 'user-guid',
    })
    expect(builder.orUpdate).toHaveBeenCalledWith(
      ['template_created', 'dismissed', 'updated_by'],
      ['tenant_id'],
    )
  })

  it('writes nothing when no flags are given', async () => {
    await service.markComplete('t-1', [])

    expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    expect(repository.findOne).toHaveBeenCalled()
  })

  it('records a step from another action', async () => {
    await service.recordStep('t-1', 'eventCreated', 'user-guid')

    expect(builder.values).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't-1', eventCreated: true }),
    )
  })

  it('does not throw when recording a step fails', async () => {
    builder.execute.mockRejectedValue(new Error('db down'))

    await expect(service.recordStep('t-1', 'eventCreated')).resolves.toBeUndefined()
  })
})
