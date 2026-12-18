import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseBoolPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { NotifyAdminGuard } from '../../../common/guards/notify-admin.guard'
import { Roles } from '../../../common/decorators/roles.decorator'
import { SsoRole } from '../../../enum/sso-role.enum'
import { McpConsoleService } from './mcp-console.service'
import { SaveMcpServerDto } from './mcp-console.dto'

@ApiExcludeController()
@Controller({ path: 'frontend/admin/mcp-servers', version: '1' })
@UseGuards(NotifyAdminGuard)
@Roles(SsoRole.NOTIFY_ADMIN)
export class McpConsoleController {
  constructor(private readonly console: McpConsoleService) {}

  @Get('status')
  status() {
    return this.console.status()
  }

  @Get()
  list() {
    return this.console.list()
  }

  @Post()
  create(@Body() input: SaveMcpServerDto) {
    return this.console.save(input)
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() input: SaveMcpServerDto) {
    return this.console.save(input, id)
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.console.remove(id)
  }

  @Get(':id/tools')
  tools(@Param('id') id: string) {
    return this.console.tools(id)
  }

  @Post(':id/tools/:toolId/state')
  setToolState(
    @Param('id') id: string,
    @Param('toolId') toolId: string,
    @Query('activate', ParseBoolPipe) activate: boolean,
  ) {
    return this.console.setToolState(id, toolId, activate)
  }
}
