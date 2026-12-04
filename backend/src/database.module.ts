import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Tenant } from './api/admin/tenants/entities/tenant.entity'
import { TenantStatusCode } from './api/admin/tenants/entities/tenant-status-code.entity'
import { TenantSendingHistory } from './api/admin/tenants/entities/tenant-sending-history.entity'
import { NotifyUser } from './api/admin/users/entities/notify-user.entity'
import { Template } from './api/templates/entities/template.entity'
import { TemplateVersion } from './api/templates/entities/template-version.entity'
import { TemplatePreviewData } from './api/templates/entities/template-preview-data.entity'
import { TemplateEngineCode } from './api/templates/entities/template-engine-code.entity'
import { TenantTutorial } from './api/tenant-tutorial/entities/tenant-tutorial.entity'
import { NotificationRequest } from './api/notification/entities/notification-request.entity'
import { NotificationRequestDetail } from './api/notification/entities/notification-request-detail.entity'
import { NotificationStatusCode } from './api/notification/entities/notification-status-code.entity'
import { NotificationChannelCode } from './api/notification/entities/notification-channel-code.entity'
import { NotificationEventTypeCode } from './api/notification/entities/notification-event-type-code.entity'
import { MimeTypeCode } from './api/notification/entities/mime-type-code.entity'
import { NotifyConfiguration } from './api/notification/entities/configuration.entity'
import { FeatureFlag } from './api/feature-flag/entities/feature-flag.entity'
import { FeatureFlagCode } from './api/feature-flag/entities/feature-flag-code.entity'
import { FeatureFlagHistory } from './api/feature-flag/entities/feature-flag-history.entity'
import { WebhookConfig } from './api/webhook/entities/webhook-config.entity'
import { WebhookDeliveryLog } from './api/webhook/entities/webhook-delivery-log.entity'
import { WebhookTypeCode } from './api/webhook/entities/webhook-type.entity'
import { ApiKeyConsumer } from './api/api-keys/entities/api-key-consumer.entity'
import { TenantLimit } from './api/usage/entities/tenant-limit.entity'
import { TenantUsage } from './api/usage/entities/tenant-usage.entity'
import { TenantLimitAlert } from './api/usage/entities/tenant-limit-alert.entity'
import { TenantLimitAlertLog } from './api/usage/entities/tenant-limit-alert-log.entity'
import { AttachmentEntity } from './api/attachment/entities/attachment.entity'
import { TenantSettings } from './api/tenant-settings/entities/tenant-settings.entity'
import { NotifyEvent } from './api/events/entities/event.entity'
import { EventChannelSetting } from './api/events/entities/event-channel-setting.entity'
import { EventChannelRecipient } from './api/events/entities/event-channel-recipient.entity'
import { EventChannelCstarGroup } from './api/events/entities/event-channel-cstar-group.entity'
import { EventRecipientKindCode } from './api/events/entities/event-recipient-kind-code.entity'
import { EmailLogo } from './api/tenant-settings/entities/email-logo.entity'
import { RecipientSafelist } from './api/safelist/entities/recipient-safelist.entity'
import { SmsNumber } from './api/sms-numbers/entities/sms-number.entity'
import { TenantSmsNumber } from './api/sms-numbers/entities/tenant-sms-number.entity'
import { TenantRequest } from './api/tenant-requests/entities/tenant-request.entity'
import { TenantRequestHistory } from './api/tenant-requests/entities/tenant-request-history.entity'

const dbHost = process.env.POSTGRES_HOST || 'localhost'
const dbUser = process.env.POSTGRES_USER || 'postgres'
const dbPassword = process.env.POSTGRES_PASSWORD || 'default'
const dbPort = Number.parseInt(process.env.POSTGRES_PORT || '5432', 10)
const dbName = process.env.POSTGRES_DATABASE || 'postgres'
const dbSchema = process.env.POSTGRES_SCHEMA || 'notify'

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: dbHost,
      port: dbPort,
      username: dbUser,
      password: dbPassword,
      database: dbName,
      schema: dbSchema,
      entities: [
        Tenant,
        TenantStatusCode,
        TenantSendingHistory,
        NotifyUser,
        NotificationRequest,
        NotificationRequestDetail,
        NotificationStatusCode,
        NotificationChannelCode,
        NotificationEventTypeCode,
        MimeTypeCode,
        NotifyConfiguration,
        Template,
        TemplateVersion,
        TemplatePreviewData,
        TenantTutorial,
        TemplateEngineCode,
        FeatureFlag,
        FeatureFlagCode,
        FeatureFlagHistory,
        WebhookConfig,
        WebhookDeliveryLog,
        WebhookTypeCode,
        ApiKeyConsumer,
        TenantLimit,
        TenantUsage,
        TenantLimitAlert,
        TenantLimitAlertLog,
        AttachmentEntity,
        TenantSettings,
        NotifyEvent,
        EventChannelSetting,
        EventChannelRecipient,
        EventChannelCstarGroup,
        EventRecipientKindCode,
        EmailLogo,
        RecipientSafelist,
        SmsNumber,
        TenantSmsNumber,
        TenantRequest,
        TenantRequestHistory,
      ],
      synchronize: false, // Use Flyway for migrations
      logging: process.env.NODE_ENV !== 'production' ? ['query', 'error'] : ['error'],
      poolErrorHandler: (error) => console.log('Pool error:', error),
      maxQueryExecutionTime: 1000,
    }),
    TypeOrmModule.forFeature([Tenant]),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
