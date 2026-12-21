import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { NotifyUser } from './entities/notify-user.entity'
import { UsersService } from './users.service'
import { UsersController } from './users.controller'
import { AuthenticatedUserGuard } from '../../../common/guards/authenticated-user.guard'
import { CstarModule } from '../../../services/cstar/cstar.module'
import { TenantsModule } from '../tenants/tenants.module'

@Module({
  imports: [TypeOrmModule.forFeature([NotifyUser]), CstarModule, TenantsModule],
  providers: [UsersService, AuthenticatedUserGuard],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
