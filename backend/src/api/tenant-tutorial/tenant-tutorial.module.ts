import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CstarModule } from '../../services/cstar/cstar.module'
import { TenantsModule } from '../admin/tenants/tenants.module'
import { TenantTutorial } from './entities/tenant-tutorial.entity'
import { TenantTutorialController } from './tenant-tutorial.controller'
import { TenantTutorialService } from './tenant-tutorial.service'

/**
 * The Homepage setup checklist. Imported by the templates, events and tenant settings modules,
 * which mark their step complete on create or save, so it must not import any of them.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TenantTutorial]), CstarModule, TenantsModule],
  providers: [TenantTutorialService],
  controllers: [TenantTutorialController],
  exports: [TenantTutorialService],
})
export class TenantTutorialModule {}
