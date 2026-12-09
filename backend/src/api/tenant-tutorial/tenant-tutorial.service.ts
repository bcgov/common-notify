import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { TenantTutorial } from './entities/tenant-tutorial.entity'
import type { TenantTutorialDto, TutorialFlag } from './schemas/tenant-tutorial.dto'

@Injectable()
export class TenantTutorialService {
  private readonly logger = new Logger(TenantTutorialService.name)

  constructor(
    @InjectRepository(TenantTutorial)
    private readonly tenantTutorialRepository: Repository<TenantTutorial>,
  ) {}

  /** The tenant's progress. A tenant with no row has completed nothing. */
  async get(tenantId: string): Promise<TenantTutorialDto> {
    const row = await this.tenantTutorialRepository.findOne({ where: { tenantId } })
    return {
      getStartedVisited: row?.getStartedVisited ?? false,
      tenantSettingsVisited: row?.tenantSettingsVisited ?? false,
      templateCreated: row?.templateCreated ?? false,
      eventCreated: row?.eventCreated ?? false,
      dismissed: row?.dismissed ?? false,
    }
  }

  /**
   * Sets the given flags to true, creating the tenant's row on first use. Only the given columns
   * are written, so flags already set stay set and repeating a call changes nothing.
   */
  async markComplete(
    tenantId: string,
    flags: TutorialFlag[],
    userId?: string,
  ): Promise<TenantTutorialDto> {
    if (flags.length > 0) {
      const { metadata } = this.tenantTutorialRepository
      const columns = flags.map((flag) => metadata.findColumnWithPropertyName(flag)!.databaseName)

      await this.tenantTutorialRepository
        .createQueryBuilder()
        .insert()
        .values({
          tenantId,
          ...Object.fromEntries(flags.map((flag) => [flag, true])),
          createdBy: userId ?? null,
          updatedBy: userId ?? null,
        })
        .orUpdate([...columns, 'updated_by'], ['tenant_id'])
        .execute()
    }

    return this.get(tenantId)
  }

  /**
   * Marks a step complete as a side effect of another action, e.g. creating a template. A
   * failure is logged rather than thrown: the action itself has already succeeded.
   */
  async recordStep(tenantId: string, flag: TutorialFlag, userId?: string): Promise<void> {
    try {
      await this.markComplete(tenantId, [flag], userId)
    } catch (error) {
      this.logger.warn(`Could not record tutorial step ${flag} for tenant ${tenantId}: ${error}`)
    }
  }
}
