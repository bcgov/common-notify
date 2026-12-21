import { Module } from '@nestjs/common'
import { NotifyAdminGuard } from '../../../common/guards/notify-admin.guard'
import { McpConsoleController } from './mcp-console.controller'
import { McpConsoleService } from './mcp-console.service'
import { McpClientModule } from '../../../services/mcp/mcp-client.module'

@Module({
  imports: [McpClientModule],
  controllers: [McpConsoleController],
  providers: [McpConsoleService, NotifyAdminGuard],
})
export class McpConsoleModule {}
