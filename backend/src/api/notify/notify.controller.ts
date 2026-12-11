import {
  Controller,
  Post,
  Delete,
  Patch,
  Param,
  Body,
  HttpCode,
  Version,
  UseGuards,
  UseInterceptors,
  SetMetadata,
  Inject,
  BadRequestException,
  Logger,
  Request,
  Req,
} from '@nestjs/common'
import type { Queue } from 'bullmq'
import { FeatureFlagGuard } from '../../common/guards/feature-flag.guard'
import { SmsChannelFeatureFlagGuard } from '../../common/guards/sms-channel-feature-flag.guard'
import { HtmlBodyTypeFeatureFlagGuard } from '../../common/guards/html-body-type-feature-flag.guard'
import { NotifyServiceGuard } from '../../common/guards/notify-service.guard'
import { NotifyFrontendRoleGuard } from '../../common/guards/notify-frontend-role.guard'
import { MailMergeUiLimitsGuard } from '../../common/guards/mail-merge-ui-limits.guard'
import { FeatureFlag } from '../../common/decorators/feature-flag.decorator'
import { Tenant } from '../admin/tenants/entities/tenant.entity'
import { NotifyService } from './notify.service'
import { NOTIFY_PREVIEW_BODY, NotifyPreviewInterceptor } from './notify-preview.interceptor'
import { NotifySimpleRequest } from './schemas/notify-simple-request'
import { NotifyEmailChannel } from './schemas/notify-email-channel'
import {
  NotifyEventApiSendRequest,
  NotifyEventSendRequest,
  NotifyEventSmsTestSendRequest,
  NotifyEventTestSendRequest,
} from './schemas/notify-event-send-request'
import { NotificationAcceptanceResponse } from './schemas/notification-acceptance-response.dto'
import { MAIL_MERGE_MAX_RECIPIENTS } from './schemas/mail-merge.constants'
import {
  CancelNotificationDto,
  RescheduleNotificationDto,
} from './schemas/cancel-or-reschedule.dto'
import { QueueName } from '../../enum/queue-name.enum'
import { INGESTION_JOB_OPTIONS } from '../../queue/job-options'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { FeatureFlagCode } from '../../enum/feature-flag-code.enum'
import { NotificationService } from '../notification/notification.service'
import { NotifySubmissionService } from './services/notify-submission.service'
import { NotificationRequestDto } from '../notification/schemas/notification-request'
import { Roles } from '../../common/decorators/roles.decorator'
import { CstarRole as CstarRoleEnum } from '../../enum/cstar-role.enum'
import { WebhookService } from '../webhook/webhook.service'
import {
  ApiBody,
  ApiExcludeController,
  ApiExtraModels,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import {
  CallbackRegistrationRequest,
  CallbackRegistrationResponse,
  CallbackRegistrationUpdateRequest,
} from '../webhook/schemas/callback-registration.dto'

// Send routes delegate to NotifySubmissionService, which owns dedup, limits, the safelist and
// queueing. ChesEmailController is a placeholder that returns 501.
//
// Uses NotifyServiceGuard for service-to-service calls that require x-tenant-id header
// and valid client_id + tenant_id mapping in the database.
@ApiTags('Send')
@ApiSecurity('api-key')
@Controller('notifysimple')
@UseGuards(NotifyServiceGuard, HtmlBodyTypeFeatureFlagGuard)
export class NotifySimpleController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly submissionService: NotifySubmissionService,
    @Inject(QueueName.INGESTION) private readonly ingestionQueue: Queue,
  ) {}

  @Version('1')
  @Post()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send a notification',
    description:
      'Accepts a notification for delivery on one or more channels and returns immediately with a ' +
      'notifyId; delivery happens asynchronously, so a 202 means accepted, not sent. Track the ' +
      'outcome with GET /api/v1/notification_request/{id}/request_details.\n\n' +
      'Supply at least one channel (`email`, `sms` or `msgApp`). Within a channel, give either a ' +
      '`content.templateId` or inline `content` - not both. Top-level `params` apply to every ' +
      "channel and are overridden by a channel's own `params`.",
  })
  @ApiBody({
    type: NotifySimpleRequest,
    examples: {
      inline: {
        summary: 'Email with inline content',
        value: {
          email: {
            recipients: { to: ['citizen@example.com'] },
            content: {
              subject: 'Your permit application',
              body: '# Hello {{firstName}}\n\nYour application has been received.',
              bodyType: 'markdown',
              renderer: 'handlebars',
            },
          },
          params: { firstName: 'Alice' },
        },
      },
      template: {
        summary: 'Email from a stored template',
        value: {
          email: {
            recipients: { to: ['citizen@example.com'], cc: ['caseworker@example.com'] },
            content: { templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33' },
          },
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
        },
      },
      multiChannel: {
        summary: 'Email and SMS in one request',
        value: {
          email: {
            recipients: { to: ['citizen@example.com'] },
            content: { subject: 'Appointment reminder', body: 'See you tomorrow at 09:00.' },
          },
          sms: {
            recipients: { to: ['+12505550123'] },
            content: { body: 'Reminder: your appointment is tomorrow at 09:00.' },
          },
        },
      },
      scheduled: {
        summary: 'Scheduled for later delivery',
        value: {
          email: {
            recipients: { to: ['citizen@example.com'] },
            content: { subject: 'Renewal due', body: 'Your permit expires next week.' },
            delayedSend: '2026-06-01T16:00:00Z',
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description: 'Accepted for delivery. The notifyId identifies this request from here on.',
    type: NotificationAcceptanceResponse,
  })
  @ApiResponse({ status: 400, description: 'Malformed request, or no channel supplied.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @ApiResponse({ status: 403, description: 'The API key is not bound to the requested tenant.' })
  @ApiResponse({
    status: 422,
    description:
      'The request is well formed but cannot be accepted - for example both a templateId and ' +
      'inline content, an unknown templateId, or a recipient blocked by the safelist.',
  })
  @UseGuards(SmsChannelFeatureFlagGuard)
  @SetMetadata(NOTIFY_PREVIEW_BODY, NotifySimpleRequest)
  @UseInterceptors(NotifyPreviewInterceptor)
  @ApiQuery({
    name: 'preview',
    required: false,
    type: Boolean,
    description:
      'set to true to enable a preview of what would be sent, including template rendering, parameter substitution and recipients. No messages are sent. Attachments and mergearrays are not supported',
  })
  @ApiResponse({
    status: 200,
    description: 'Preview: rendered content and unchanged recipients, keyed by channel.',
  })
  simpleSend(
    @Req() req: any,
    @Body() body: NotifySimpleRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body)
  }

  @Version('1')
  @Post('email')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send an email',
    description:
      'Email-only shorthand for POST /api/v1/notifysimple: the body is the email channel object ' +
      'itself rather than being nested under `email`. Use `recipients.mergeArray` to send a ' +
      'personalised message per row in one request (mail merge).',
  })
  @ApiBody({
    type: NotifyEmailChannel,
    examples: {
      simple: {
        summary: 'One message to several recipients',
        value: {
          recipients: { to: ['citizen@example.com'], bcc: ['records@example.com'] },
          content: {
            subject: 'Your permit application',
            body: 'Your application has been received.',
            bodyType: 'markdown',
          },
        },
      },
      template: {
        summary: 'From a stored template, with placeholder values',
        description:
          'The template supplies the subject and body, so no inline `content` is sent - give a ' +
          '`templateId` or inline content, never both. Each `{{placeholder}}` in the template is ' +
          'filled from the matching key in `params`; a placeholder with no matching key is ' +
          'rejected. Every recipient receives the same rendered message.',
        value: {
          recipients: { to: ['citizen@example.com'], cc: ['caseworker@example.com'] },
          content: { templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33' },
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
        },
      },
      templateMailMerge: {
        summary: 'Mail merge from a stored template - a different message per row',
        description:
          'A stored template rendered once per recipient. The first row of `mergeArray` is the ' +
          'header and must contain a "to" column; every other column supplies that recipient\'s ' +
          'own value for the matching template placeholder. Top-level `params` fill placeholders ' +
          'the header does not cover, and are overridden by a row where both supply the same key.',
        value: {
          recipients: {
            mergeArray: [
              ['to', 'firstName', 'permitNumber'],
              ['alice@example.com', 'Alice', 'BC-2026-00417'],
              ['bob@example.com', 'Bob', 'BC-2026-00418'],
            ],
          },
          content: { templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33' },
          params: { officeName: 'Victoria permit office' },
        },
      },
      mailMerge: {
        summary: 'Mail merge with inline content - one personalised message per row',
        description:
          'The first row is the header and must contain a "to" column. Every other column ' +
          'becomes a template parameter for that recipient only.',
        value: {
          recipients: {
            mergeArray: [
              ['to', 'firstName', 'permitNumber'],
              ['alice@example.com', 'Alice', 'BC-2026-00417'],
              ['bob@example.com', 'Bob', 'BC-2026-00418'],
            ],
          },
          content: {
            subject: 'Permit {{permitNumber}}',
            body: 'Hello {{firstName}}, permit {{permitNumber}} is ready.',
            bodyType: 'markdown',
            renderer: 'handlebars',
          },
        },
      },
      withAttachment: {
        summary: 'With an attachment',
        value: {
          recipients: { to: ['citizen@example.com'] },
          content: { subject: 'Your permit', body: 'The permit is attached.' },
          attachments: [
            {
              filename: 'permit.pdf',
              mimeType: 'application/pdf',
              content: 'JVBERi0xLjQKJcfsj6IK...',
            },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description:
      'Accepted for delivery. For a mail merge, recipientCount reports how many recipients were ' +
      'accepted.',
    type: NotificationAcceptanceResponse,
  })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @ApiResponse({ status: 422, description: 'Valid JSON that cannot be accepted; see the message.' })
  @SetMetadata(NOTIFY_PREVIEW_BODY, NotifyEmailChannel)
  @UseInterceptors(NotifyPreviewInterceptor)
  @ApiQuery({
    name: 'preview',
    required: false,
    type: Boolean,
    description:
      'set to true to enable a preview of what would be sent, including template rendering, parameter substitution and recipients. No messages are sent. Attachments and mergearrays are not supported',
  })
  @ApiResponse({
    status: 200,
    description: 'Preview: rendered content and unchanged recipients in an email entry.',
  })
  simpleSendEmail(
    @Req() req: any,
    @Body() body: NotifyEmailChannel,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body, { channel: NotificationChannel.EMAIL })
  }

  @Version('1')
  @Post('sms')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send an SMS',
    description:
      'Sends the `sms` channel of the request. Recipient numbers are normalised to E.164, so ' +
      '"250 555 0123" and "+12505550123" are equivalent. Long messages are split into multiple ' +
      'segments and billed per segment.\n\n' +
      'SMS must be enabled for the tenant; without it this returns 403.',
  })
  @ApiBody({
    type: NotifySimpleRequest,
    examples: {
      sms: {
        summary: 'Plain SMS',
        value: {
          sms: {
            recipients: { to: ['+12505550123'] },
            content: { body: 'Your appointment is confirmed for 09:00 tomorrow.' },
          },
        },
      },
      templated: {
        summary: 'SMS from a template',
        value: {
          sms: {
            recipients: { to: ['+12505550123', '2505550124'] },
            content: { templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33' },
          },
          params: { appointmentTime: '09:00' },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description: 'Accepted for delivery.',
    type: NotificationAcceptanceResponse,
  })
  @ApiResponse({ status: 400, description: 'Malformed request, or an unusable phone number.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @ApiResponse({ status: 403, description: 'SMS is not enabled for this tenant.' })
  @UseGuards(FeatureFlagGuard)
  @FeatureFlag(FeatureFlagCode.SMS_NOTIFICATIONS)
  @SetMetadata(NOTIFY_PREVIEW_BODY, NotifySimpleRequest)
  @UseInterceptors(NotifyPreviewInterceptor)
  @ApiOperation({
    summary: 'Send an SMS notification, to one list of recipients or as a mail merge',
    description: [
      'Accepts an SMS send and returns immediately. Delivery happens asynchronously, so a 202 means',
      'the request was accepted and persisted - not that any message has been sent. Track delivery',
      'with the returned notifyId via GET /api/v1/notify/status/{notifyId}.',
      '',
      'Two shapes of send are supported, chosen by what `sms.recipients` contains:',
      '',
      '- `to`: a list of phone numbers. Every recipient receives the same body.',
      '- `mergeArray`: a mail merge. The first row is a header whose first column must be `to`;',
      "  every following row is one recipient, and the remaining columns become that recipient's",
      '  template params. Each recipient therefore receives a different message.',
      '',
      'Exactly one of the two must be present. Phone numbers may be given in any format that',
      'normalises to E.164 (Canadian numbers are assumed when no country code is supplied); a number',
      'that cannot be normalised is rejected with the row it appeared on.',
      '',
      'Billing note: SMS is charged in segments, and a body longer than a single segment is sent as',
      'several concatenated messages. For a merge, every row is rendered and costed individually, so',
      'the accepted request can consume more of the tenant allowance than it has recipients. The',
      'response reports both numbers.',
      '',
      `Limits: at most ${MAIL_MERGE_MAX_RECIPIENTS.toLocaleString()} recipients per merge. Daily and`,
      'annual send limits are enforced per API key before the request is accepted. This route is',
      'only available when SMS is enabled for the tenant, and returns 403 otherwise.',
    ].join('\n'),
  })
  @ApiResponse({
    status: 202,
    description:
      'Request accepted for delivery. `recipientCount` is the number of accepted recipients; for a merge, `billableMessageCount` is the total SMS segments those recipients will consume.',
    type: NotificationAcceptanceResponse,
  })
  @ApiResponse({
    status: 400,
    description:
      'The request body failed validation - for example both `to` and `mergeArray` were supplied, a phone number could not be normalised to E.164, or a merge row had a different column count to its header.',
  })
  @ApiResponse({
    status: 403,
    description: 'SMS is not enabled for this tenant.',
  })
  @ApiResponse({
    status: 422,
    description:
      'The request was well-formed but its contents were rejected. The body carries an `errors` array naming each problem, row by row for a merge (missing number, invalid number, duplicate).',
  })
  @ApiResponse({
    status: 429,
    description: 'This send would exceed the daily or annual SMS limit for the calling API key.',
  })
  @ApiQuery({
    name: 'preview',
    required: false,
    type: Boolean,
    description:
      'Set to true to render without sending, persisting or consuming limits. SMS recipients are normalised to E.164. Attachments and mergeArray are not supported.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Preview: sms contains recipients.to (E.164 numbers), content ({ body }) and segmentsPerRecipient (billable segments of the rendered body for each recipient).',
    schema: {
      example: {
        sms: {
          recipients: { to: ['+12505550123'] },
          content: { body: 'Your appointment is confirmed.' },
          segmentsPerRecipient: 1,
        },
      },
    },
  })
  simpleSendSms(
    @Req() req: any,
    @Body() body: NotifySimpleRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body)
  }

  @Version('1')
  @Patch(':notificationId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel or reschedule a scheduled notification',
    description:
      'Only a notification that has not been sent yet can be changed. Send `{"action":"cancel"}` ' +
      'to cancel it, or `{"scheduledTime":"..."}` with a future timestamp to move it. A request ' +
      'that has already been picked up for delivery returns 422.',
  })
  @ApiParam({
    name: 'notificationId',
    format: 'uuid',
    description: 'The notifyId returned when the notification was accepted.',
    example: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  })
  @ApiExtraModels(CancelNotificationDto, RescheduleNotificationDto)
  @ApiBody({
    schema: {
      oneOf: [
        { $ref: '#/components/schemas/CancelNotificationDto' },
        { $ref: '#/components/schemas/RescheduleNotificationDto' },
      ],
    },
    examples: {
      cancel: { summary: 'Cancel', value: { action: 'cancel' } },
      reschedule: { summary: 'Reschedule', value: { scheduledTime: '2026-06-01T16:00:00Z' } },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'The updated notification request.',
    type: NotificationRequestDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @ApiResponse({ status: 404, description: 'No such notification for this tenant.' })
  @ApiResponse({ status: 422, description: 'Already sent, or the new time is in the past.' })
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN)
  async cancelOrRescheduleNotification(
    @Req() req: Request,
    @Param('notificationId') notificationId: string,
    @Body() body: CancelNotificationDto | RescheduleNotificationDto,
  ): Promise<NotificationRequestDto> {
    const tenant = (req as any).tenant as Tenant
    return this.doCancelOrReschedule(
      tenant.id,
      tenant.id, // For service-to-service, use tenantId as updatedBy
      notificationId,
      body,
    )
  }

  /**
   * The request's ingestion job while it has not started - waiting (prioritized, as every job
   * now has a priority), or delayed until its send time - and only if it belongs to this tenant.
   * Null once it is running or done.
   */
  private async pendingIngestionJob(notificationId: string, tenantId: string) {
    const job = await this.ingestionQueue.getJob(notificationId)
    if (!job || job.data?.tenantId !== tenantId) return null
    const state = await job.getState()
    return state === 'delayed' || state === 'waiting' || state === 'prioritized' ? job : null
  }

  private async doCancelOrReschedule(
    tenantId: string,
    updatedBy: string,
    notificationId: string,
    body: CancelNotificationDto | RescheduleNotificationDto,
  ): Promise<NotificationRequestDto> {
    const logger = new Logger(NotifySimpleController.name)

    try {
      // Determine action and scheduledTime from body
      const action = (body as any).action
      const scheduledTime = (body as any).scheduledTime

      // Validate that one of action or scheduledTime is provided
      if (!action && !scheduledTime) {
        throw new BadRequestException(
          "Either 'action' (set to 'cancel') or 'scheduledTime' must be provided",
        )
      }

      if (action && action !== 'cancel') {
        throw new BadRequestException("Action must be 'cancel' if provided")
      }

      // Update the notification in the database
      const updated = await this.notificationService.cancelOrRescheduleNotification(
        notificationId,
        tenantId,
        updatedBy,
        action as 'cancel',
        scheduledTime,
      )

      // If cancelling, attempt to remove from queue (non-fatal if it fails)
      if (action === 'cancel') {
        try {
          // The ingestion job is keyed by the notifyId.
          const jobToRemove = await this.pendingIngestionJob(notificationId, tenantId)

          if (jobToRemove) {
            await jobToRemove.remove()
            logger.log(`Removed job from queue for cancelled notification: ${notificationId}`, {
              tenantId,
              jobId: jobToRemove.id,
            })
          }
        } catch (error) {
          logger.error(
            `Failed to remove job from queue for notification ${notificationId}: ${error}`,
            { tenantId },
          )
        }
      } else if (scheduledTime) {
        // If rescheduling, attempt to update the job delay (non-fatal if it fails)
        try {
          const sendAt = new Date(scheduledTime)
          const newDelay = sendAt.getTime() - Date.now()
          const jobToUpdate = await this.pendingIngestionJob(notificationId, tenantId)

          if (jobToUpdate) {
            await jobToUpdate.remove()
            // Same id, so dedup and the reconciler still find it. scheduledFor moves too: ingestion
            // delays the delivery jobs until it, so a send moved earlier would otherwise wait.
            await this.ingestionQueue.add(
              this.ingestionQueue.name,
              { ...jobToUpdate.data, scheduledFor: sendAt.toISOString() },
              {
                jobId: notificationId,
                ...INGESTION_JOB_OPTIONS,
                // A job queued before priorities has none, and would otherwise jump the queue.
                priority:
                  jobToUpdate.opts.priority ||
                  (await this.submissionService.ingestionPriority(
                    tenantId,
                    jobToUpdate.data.request,
                    !!jobToUpdate.data.mailMerge,
                  )),
                delay: Math.max(0, newDelay),
              },
            )
            logger.log(`Updated queue job delay for rescheduled notification: ${notificationId}`, {
              tenantId,
              newDelay,
            })
          }
        } catch (error) {
          logger.error(`Failed to update queue job for notification ${notificationId}: ${error}`, {
            tenantId,
          })
        }
      }

      // Return the updated notification DTO
      return this.notificationService.mapToDto(updated)
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error
      }

      logger.error(`Error in cancelOrRescheduleNotification: ${error}`, {
        tenantId,
        notificationId,
      })
      throw new BadRequestException(error instanceof Error ? error.message : String(error))
    }
  }
}

/**
 * Frontend Notification Simple API Controller
 *
 * ARCHITECTURAL NOTE: This controller is separate from NotifySimpleController
 * because the API Gateway requires separate routing:
 * - NotifySimpleController: /api/v1/notifysimple (service-to-service auth)
 * - NotifySimpleFrontendController: /api/v1/frontend/notifysimple (frontend auth)
 *
 * The different route prefixes enable the gateway to apply different authentication
 * rules based on client type (internal service vs frontend application).
 * Both controllers delegate to the same service for consistency.
 */
// Not part of the service API; kept out of the published spec.
@ApiExcludeController()
@Controller('frontend/notifysimple')
@UseGuards(NotifyFrontendRoleGuard, HtmlBodyTypeFeatureFlagGuard)
export class NotifySimpleFrontendController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly submissionService: NotifySubmissionService,
    @Inject(QueueName.INGESTION) private readonly ingestionQueue: Queue,
  ) {}

  /**
   * Ad-hoc email send from the UI, used by the mail merge screen: the recipient list and the
   * per-recipient template values both come from `recipients.mergeArray`.
   *
   * The bare email-channel body is wrapped into a NotifySimpleRequest by the submission service, so this shares
   * the merge validation, safelist filtering and fan-out with NotifySimpleController.simpleSendEmail.
   * Open to template editors as well as operations admins — the same pair as `canEdit` on the
   * frontend, which gates the Send button on the Bulk Notifications screen.
   *
   * Guarded by the same BULK_NOTIFICATIONS flag the frontend hides the screen behind, so a tenant
   * without the feature cannot reach the send by calling the API directly. FeatureFlagGuard is
   * listed first so a disabled tenant is refused before the row cap is even measured; it reads the
   * tenant from `request.tenant`, which the controller-level NotifyFrontendRoleGuard has already
   * set by the time route guards run.
   */
  @Version('1')
  @Post()
  @HttpCode(202)
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN, CstarRoleEnum.NOTIFY_TEMPLATE_EDITOR)
  @UseGuards(FeatureFlagGuard, MailMergeUiLimitsGuard)
  @FeatureFlag(FeatureFlagCode.BULK_NOTIFICATIONS)
  sendEmail(
    @Req() req: any,
    @Body() body: NotifyEmailChannel,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body, { channel: NotificationChannel.EMAIL })
  }

  /**
   * The SMS counterpart of sendEmail, gated on both flags: BULK_NOTIFICATIONS for the screen and
   * SMS_NOTIFICATIONS for the channel, so a tenant needs the channel as well as the feature.
   *
   * Takes a full NotifySimpleRequest rather than a bare channel body, matching the service SMS
   * route so the two request shapes stay identical.
   */
  @Version('1')
  @Post('sms')
  @HttpCode(202)
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN, CstarRoleEnum.NOTIFY_TEMPLATE_EDITOR)
  @UseGuards(FeatureFlagGuard, SmsChannelFeatureFlagGuard, MailMergeUiLimitsGuard)
  @FeatureFlag(FeatureFlagCode.BULK_NOTIFICATIONS)
  sendSms(
    @Req() req: any,
    @Body() body: NotifySimpleRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body)
  }

  @Version('1')
  @Post('event')
  @HttpCode(202)
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN, CstarRoleEnum.NOTIFY_TEMPLATE_EDITOR)
  @UseGuards(FeatureFlagGuard)
  @FeatureFlag(FeatureFlagCode.EVENTS)
  sendEventNotification(
    @Req() req: any,
    @Body() body: NotifyEventSendRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body, { eventSend: 'full' })
  }

  /** Tests the event's email only; its SMS, if any, is not sent. */
  @Version('1')
  @Post('event/test/email')
  @HttpCode(202)
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN, CstarRoleEnum.NOTIFY_TEMPLATE_EDITOR)
  @UseGuards(FeatureFlagGuard)
  @FeatureFlag(FeatureFlagCode.EVENTS)
  sendEventEmailTest(
    @Req() req: any,
    @Body() body: NotifyEventTestSendRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body, { eventSend: 'emailTest' })
  }

  /**
   * Tests the event's SMS only; its email, if any, is not sent. The resolver refuses it when the
   * tenant does not have SMS turned on - SmsChannelFeatureFlagGuard looks for an `sms` section in
   * the body, which this request does not have.
   */
  @Version('1')
  @Post('event/test/sms')
  @HttpCode(202)
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN, CstarRoleEnum.NOTIFY_TEMPLATE_EDITOR)
  @UseGuards(FeatureFlagGuard)
  @FeatureFlag(FeatureFlagCode.EVENTS)
  sendEventSmsTest(
    @Req() req: any,
    @Body() body: NotifyEventSmsTestSendRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body, { eventSend: 'smsTest' })
  }

  @Version('1')
  @Patch(':notificationId')
  @HttpCode(200)
  @Roles(CstarRoleEnum.NOTIFY_OPERATIONS_ADMIN)
  async cancelOrRescheduleNotification(
    @Request() req: any,
    @Param('notificationId') notificationId: string,
    @Body() body: CancelNotificationDto | RescheduleNotificationDto,
  ): Promise<NotificationRequestDto> {
    // Extract tenantId and userId from JWT token
    const tenantId = req.user?.tenantId
    const userId = req.user?.sub // 'sub' is the standard JWT claim for user ID

    if (!tenantId) {
      throw new BadRequestException('Tenant ID not found in token')
    }

    if (!userId) {
      throw new BadRequestException('User ID not found in token')
    }

    // Use the shared logic from NotifySimpleController
    const simpleController = new NotifySimpleController(
      this.notificationService,
      this.submissionService,
      this.ingestionQueue,
    )
    return (simpleController as any).doCancelOrReschedule(tenantId, userId, notificationId, body)
  }
}

// Kept out of the published spec while events are experimental: the send and its preview are
// live behind the EVENTS flag. Remove this when events are published.
// @ApiExcludeController()
@ApiTags('Send')
@ApiSecurity('api-key')
@Controller('notifyevent')
@UseGuards(NotifyServiceGuard)
export class NotifyEventController {
  constructor(private readonly submissionService: NotifySubmissionService) {}

  /**
   * Send an event notification. The API-key counterpart of
   * NotifySimpleFrontendController.sendEventNotification: the template, sender, header and
   * recipients all come from the event's active channel settings.
   */
  @Version('1')
  @Post()
  @HttpCode(202)
  @UseGuards(FeatureFlagGuard)
  @FeatureFlag(FeatureFlagCode.EVENTS)
  @ApiOperation({ summary: 'Send or preview an event notification' })
  @ApiBody({
    type: NotifyEventApiSendRequest,
    examples: {
      send: {
        summary: 'Send or preview an event',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
        },
      },
      overrideTemplate: {
        summary: 'Send with a different template',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          overrides: {
            email: { content: { templateId: '3f1a7c2e-9b45-4d10-8e21-6c0f5a9b7d33' } },
          },
        },
      },
      overrideTo: {
        summary: 'Override the recipient',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          overrides: { email: { recipients: { to: ['applicant@example.com'] } } },
        },
      },
      augmentCc: {
        summary: 'Copy an extra recipient',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          augments: { email: { recipients: { cc: ['caseworker@gov.bc.ca'] } } },
        },
      },
      inlineContent: {
        summary: 'Send different wording, without a stored template',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          overrides: {
            email: {
              content: {
                subject: 'Permit {{permitNumber}} is ready',
                body: 'Hi {{firstName}},\n\nPermit {{permitNumber}} is ready for collection.',
              },
            },
          },
        },
      },
      delayedSend: {
        summary: 'Schedule for later delivery',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          overrides: { email: { delayedSend: '2027-06-01T16:00:00Z' } },
        },
      },
      overrideAndAugmentTo: {
        summary: 'Override the recipient and augment another recipient',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          overrides: { email: { recipients: { to: ['applicant@example.com'] } } },
          augments: { email: { recipients: { to: ['caseworker@gov.bc.ca'] } } },
        },
      },
      smsOnly: {
        summary: 'Send the SMS only, to a given number',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          overrides: { email: {}, sms: { recipients: { to: ['+12505550123'] } } },
        },
      },
      channelParams: {
        summary: 'Give the email its own values',
        value: {
          notificationEventType: 'permit-approved',
          params: { firstName: 'Alice', permitNumber: 'BC-2026-00417' },
          email: { params: { firstName: 'Dr. Alice' } },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description: 'Accepted for delivery.',
    type: NotificationAcceptanceResponse,
  })
  @ApiResponse({ status: 400, description: 'Malformed request.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @SetMetadata(NOTIFY_PREVIEW_BODY, NotifyEventApiSendRequest)
  @UseInterceptors(NotifyPreviewInterceptor)
  @ApiQuery({
    name: 'preview',
    required: false,
    type: Boolean,
    // TEMP: prefills "Try it out" with preview=true for stepping through the examples.
    // Remove before merging.
    schema: { type: 'boolean', default: true },
    example: true,
    description:
      'set to true to enable a preview of what would be sent, including template rendering, parameter substitution and recipients. No messages are sent.',
  })
  @ApiResponse({
    status: 200,
    description:
      "Preview: rendered content and the event's recipients, keyed by channel, each an array " +
      'with one entry per message.',
  })
  eventSend(
    @Req() req: any,
    @Body() body: NotifyEventApiSendRequest,
  ): Promise<NotificationAcceptanceResponse> {
    return this.submissionService.submit(req, body, { eventSend: 'full' })
  }
}

@ApiTags('Webhooks')
@ApiSecurity('api-key')
@Controller('notify')
@UseGuards(NotifyServiceGuard)
export class NotifyController {
  constructor(private readonly webhookService: WebhookService) {}

  @Version('1')
  @Post('registerCallback')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Register a delivery webhook',
    description:
      'Registers a URL that Notify calls when a notification changes state, so you do not have to ' +
      'poll for status. Deliveries are retried with exponential backoff. If a signing secret is ' +
      'supplied it is used to sign each call, letting you verify the request came from Notify.',
  })
  @ApiResponse({
    status: 201,
    description: 'The registered callback.',
    type: CallbackRegistrationResponse,
  })
  @ApiResponse({ status: 400, description: 'Malformed request, or an unreachable URL.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  registerCallback(
    @Req() _req: any,
    @Body() body: CallbackRegistrationRequest,
  ): Promise<CallbackRegistrationResponse> {
    const tenantId = _req?.tenant?.id || null
    if (!tenantId) {
      throw new BadRequestException('Tenant ID not found')
    }
    return this.webhookService.create(tenantId, body)
  }

  @Version('1')
  @Patch('registerCallback/:callbackId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Update a registered webhook',
    description:
      'Changes the URL, the events subscribed to, the signing secret, or its enabled state.',
  })
  @ApiParam({
    name: 'callbackId',
    format: 'uuid',
    description: 'ID returned when the webhook was registered.',
  })
  @ApiResponse({
    status: 200,
    description: 'The updated callback.',
    type: CallbackRegistrationResponse,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @ApiResponse({ status: 404, description: 'No such callback for this tenant.' })
  updateCallback(
    @Req() _req: any,
    @Param('callbackId') callbackId: string,
    @Body() body: CallbackRegistrationUpdateRequest,
  ): Promise<CallbackRegistrationResponse> {
    const tenantId = _req?.tenant?.id || null
    if (!tenantId) {
      throw new BadRequestException('Tenant ID not found')
    }
    return this.webhookService.update(tenantId, callbackId, body)
  }

  @Version('1')
  @Delete('registerCallback/:callbackId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a registered webhook',
    description: 'Stops delivery callbacks for this tenant. Notifications are unaffected.',
  })
  @ApiParam({
    name: 'callbackId',
    format: 'uuid',
    description: 'ID returned when the webhook was registered.',
  })
  @ApiResponse({ status: 204, description: 'Deleted.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key.' })
  @ApiResponse({ status: 404, description: 'No such callback for this tenant.' })
  deleteCallback(@Req() _req: any, @Param('callbackId') callbackId: string): Promise<void> {
    const tenantId = _req?.tenant?.id || null
    if (!tenantId) {
      throw new BadRequestException('Tenant ID not found')
    }
    return this.webhookService.delete(tenantId, callbackId)
  }
}

// Not part of the service API; kept out of the published spec.
@ApiExcludeController()
@Controller('ches/api/v1/email')
@UseGuards(NotifyServiceGuard)
export class ChesEmailController {
  constructor(private readonly notifyService: NotifyService) {}

  @Post()
  @HttpCode(501)
  chesEmail(@Body() _body: any) {
    return this.notifyService.notImplemented()
  }
}
