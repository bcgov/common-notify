import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { McpClientModule } from '../../services/mcp/mcp-client.module'
import { CstarModule } from '../../services/cstar/cstar.module'
import { TenantsModule } from '../admin/tenants/tenants.module'
import { EmailLogoModule } from '../email-logo/email-logo.module'
import { FeatureFlagModule } from '../feature-flag/feature-flag.module'
import { TemplatesModule } from '../templates/templates.module'
import { TenantSettingsModule } from '../tenant-settings/tenant-settings.module'
import { SmsNumbersModule } from '../sms-numbers/sms-numbers.module'
import { TenantTutorialModule } from '../tenant-tutorial/tenant-tutorial.module'
import { NotifyFrontendRoleGuard } from '../../common/guards/notify-frontend-role.guard'
import { FeatureFlagGuard } from '../../common/guards/feature-flag.guard'
import { PhoneNumberService } from '../notify/services/phone-number.service'
import { NotifyConfiguration } from '../notification/entities/configuration.entity'
import { NotifyEvent } from './entities/event.entity'
import { EventChannelSetting } from './entities/event-channel-setting.entity'
import { EventChannelRecipient } from './entities/event-channel-recipient.entity'
import { EventChannelCstarGroup } from './entities/event-channel-cstar-group.entity'
import { EventsFrontendController } from './events-frontend.controller'
import { EventsService } from './events.service'
import { EventNotificationResolver } from './event-notification.resolver'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      NotifyEvent,
      EventChannelSetting,
      EventChannelRecipient,
      EventChannelCstarGroup,
      NotifyConfiguration,
    ]),
    TenantsModule,
    CstarModule,
    McpClientModule,
    FeatureFlagModule,
    EmailLogoModule,
    TemplatesModule,
    TenantSettingsModule,
    SmsNumbersModule,
    TenantTutorialModule,
  ],
  controllers: [EventsFrontendController],
  providers: [
    EventsService,
    EventNotificationResolver,
    NotifyFrontendRoleGuard,
    FeatureFlagGuard,
    PhoneNumberService,
  ],
  exports: [EventsService, EventNotificationResolver],
})
export class EventsModule {}
