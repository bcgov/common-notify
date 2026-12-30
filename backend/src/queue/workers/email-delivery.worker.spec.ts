import { BadRequestException, Logger } from '@nestjs/common'
import { TransientDeliveryError } from '../../adapters/delivery-errors'
import type { Job } from 'bullmq'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { UnrecoverableError } from 'bullmq'
import { EmailDeliveryWorker } from './email-delivery.worker'
import { DeliveryJobPayload } from '../queue.types'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { NotificationStatus } from '../../enum/notification-status.enum'
import { IEmailTransport } from '../../adapters'
import { AttachmentResolverService } from '../../api/notify/services/attachment-resolver.service'
import { MergeBatchRunner } from './merge-batch-runner'
import { DeliveryFailureHandler } from './delivery-failure-handler'
import { HandlebarsTemplateRenderer } from '../../services/rendering/engines/handlebars-template.renderer'
import type { NotificationService } from '../../api/notification/notification.service'
import type { NotificationRequestDetailService } from '../../api/notification/notification-request-detail.service'
import type { TemplatesRepository } from '../../api/templates/templates.repository'
import type { TemplatesService } from '../../api/templates/templates.service'
import type { TenantSettingsService } from '../../api/tenant-settings/tenant-settings.service'
import type { InlineRenderingService } from '../../services/rendering/inline-rendering.service'
import type { EventNotificationResolver } from '../../api/events/event-notification.resolver'
import type { StructuredLoggerService } from '../../common/logger'
import type { ConfigService } from '@nestjs/config'

describe('EmailDeliveryWorker', () => {
  let mockNotificationService: any
  let mockTemplatesRepository: any
  let mockTemplatesService: any
  let mockInlineRenderingService: any
  let mockAttachmentResolverService: any
  let mockEmailAdapter: IEmailTransport
  let mockRequestDetailService: any
  let mockStructuredLogger: Record<
    | 'logNotificationStart'
    | 'logNotificationSuccess'
    | 'logNotificationFailure'
    | 'logQueueOperation',
    ReturnType<typeof vi.fn>
  >
  let processHandler: (job: Job<DeliveryJobPayload>) => Promise<any>
  let completedCallback: (job: Job<DeliveryJobPayload>) => void
  let failedCallback: (job: Job<DeliveryJobPayload>, err: Error) => void

  /** The worker as QueueModule builds it, with its handlers captured for the tests to call. */
  function initialize(deps: {
    notificationService: NotificationService
    templatesRepository: TemplatesRepository
    templatesService: TemplatesService
    inlineRenderingService: InlineRenderingService
    attachmentResolverService: AttachmentResolverService
    emailAdapter: IEmailTransport
    requestDetailService: NotificationRequestDetailService
    concurrency?: number
    structuredLogger?: StructuredLoggerService
    tenantSettingsService?: TenantSettingsService
    eventNotificationResolver?: EventNotificationResolver
    environmentPrefix?: string
  }) {
    const mergeBatches = new MergeBatchRunner(
      deps.notificationService,
      deps.requestDetailService,
      deps.templatesRepository,
      deps.structuredLogger,
    )
    const worker = new EmailDeliveryWorker(
      deps.notificationService,
      deps.requestDetailService,
      deps.templatesRepository,
      deps.templatesService,
      deps.inlineRenderingService,
      deps.attachmentResolverService,
      deps.emailAdapter,
      mergeBatches,
      new DeliveryFailureHandler(
        deps.notificationService,
        deps.requestDetailService,
        mergeBatches,
        deps.structuredLogger,
      ),
      deps.structuredLogger,
      deps.tenantSettingsService,
      deps.eventNotificationResolver,
      deps.environmentPrefix === undefined
        ? undefined
        : ({ get: () => deps.environmentPrefix } as unknown as ConfigService),
    )
    processHandler = (job) => worker.process(job)
    completedCallback = (job) => worker.onCompleted(job)
    failedCallback = (job, err) => worker.onFailed(job, err)
  }

  beforeEach(() => {
    mockEmailAdapter = {
      name: 'ches',
      send: vi.fn().mockResolvedValue({
        messageId: 'ches-123',
      }),
    }

    // Mock the request detail service
    mockRequestDetailService = {
      createPending: vi.fn().mockResolvedValue(undefined),
      resetForRetry: vi.fn().mockResolvedValue(undefined),
      updateStatus: vi.fn().mockResolvedValue(undefined),
      markSent: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
      markRecipientSent: vi.fn().mockResolvedValue(undefined),
      markRecipientFailed: vi.fn().mockResolvedValue(undefined),
      markBatchUnsentFailed: vi.fn().mockResolvedValue(undefined),
      countByStatuses: vi.fn().mockResolvedValue({}),
      findSentAddresses: vi.fn().mockResolvedValue(new Set()),
      findBatchRecipients: vi.fn().mockResolvedValue([]),
    }

    mockStructuredLogger = {
      logNotificationStart: vi.fn(),
      logNotificationSuccess: vi.fn(),
      logNotificationFailure: vi.fn(),
      logQueueOperation: vi.fn(),
    }

    // Mock the notification service
    mockNotificationService = {
      update: vi.fn().mockResolvedValue({
        id: 'notify-123',
        status: NotificationStatus.COMPLETED,
      }),
    }

    mockTemplatesRepository = {
      findById: vi.fn().mockResolvedValue(null),
    }

    mockTemplatesService = {
      renderTemplateContent: vi.fn(),
      applyEmailLayout: vi.fn((_template, rendered) => Promise.resolve(rendered)),
    }

    mockInlineRenderingService = {
      renderEmail: vi.fn(),
    }

    mockAttachmentResolverService = {
      resolveEmailAttachments: vi.fn().mockResolvedValue(undefined),
    }

    vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => {})
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('initialize', () => {
    it('should process email delivery job successfully', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      const result = await processHandler(job as Job<DeliveryJobPayload>)

      expect(result).toEqual({
        success: true,
        externalId: expect.stringMatching(/^ches-\d+$/),
        provider: 'ches',
      })

      // Verify status updates
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-123',
        'tenant-123',
        expect.objectContaining({
          status: NotificationStatus.SENDING,
        }),
      )
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-123',
        'tenant-123',
        expect.objectContaining({
          status: NotificationStatus.COMPLETED,
        }),
      )
      expect(mockNotificationService.update).toHaveBeenCalledTimes(2)
    })

    it('tags the send with its tenant and notification', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      await processHandler({
        data: {
          notifyId: 'notify-123',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        },
        attemptsMade: 0,
      } as Job<DeliveryJobPayload>)

      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({ tags: { tenantId: 'tenant-123', notifyId: 'notify-123' } }),
      )
    })

    /** One single send, with the tenant's reply-to and (optionally) an event's settings. */
    async function sendWithReplyTo(
      tenantReplyTo: string | null,
      eventSenderEmail?: string | null,
    ): Promise<Record<string, unknown>> {
      const mockTenantSettingsService = {
        getReplyToAddress: vi.fn().mockResolvedValue(tenantReplyTo),
      }
      if (eventSenderEmail !== undefined) {
        mockNotificationService.findOne = vi
          .fn()
          .mockResolvedValue({ id: 'notify-123', eventId: 'event-uuid' })
      }
      const mockEventNotificationResolver = {
        findEmailSendSettings: vi.fn().mockResolvedValue({
          senderEmail: eventSenderEmail ?? null,
          useCustomHeader: false,
        }),
      }

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
        concurrency: 2,
        tenantSettingsService: mockTenantSettingsService as any,
        eventNotificationResolver:
          eventSenderEmail === undefined ? undefined : (mockEventNotificationResolver as any),
      })

      await processHandler({
        data: {
          notifyId: 'notify-123',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        },
        attemptsMade: 0,
      } as Job<DeliveryJobPayload>)

      expect(mockTenantSettingsService.getReplyToAddress).toHaveBeenCalledWith('tenant-123')
      const [sent] = mockEmailAdapter.send.mock.calls.at(-1)
      return sent
    }

    it("never sets a sender, and replies go to the tenant's reply-to", async () => {
      const sent = await sendWithReplyTo('permits@gov.bc.ca')

      // Absent, not undefined: the adapter sends from its default only when the key is missing.
      expect(sent).not.toHaveProperty('from')
      expect(sent).toMatchObject({ replyTo: 'permits@gov.bc.ca' })
    })

    it('sends no reply-to when the tenant has none', async () => {
      const sent = await sendWithReplyTo(null)

      expect(sent).not.toHaveProperty('from')
      expect(sent).not.toHaveProperty('replyTo')
    })

    it("uses an event's old sender address as the reply-to when the tenant has none", async () => {
      const sent = await sendWithReplyTo(null, 'events@gov.bc.ca')

      expect(sent).not.toHaveProperty('from')
      expect(sent).toMatchObject({ replyTo: 'events@gov.bc.ca' })
    })

    it("prefers the tenant's reply-to over an event's old sender address", async () => {
      const sent = await sendWithReplyTo('permits@gov.bc.ca', 'events@gov.bc.ca')

      expect(sent).toMatchObject({ replyTo: 'permits@gov.bc.ca' })
    })

    it('brands inline emails before handing them to the adapter', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })
      mockTemplatesService.applyEmailLayout.mockResolvedValueOnce({
        subject: 'Inline',
        body: '<img src="default-logo"><p>Hello</p>',
        bodyType: 'html',
      })
      await processHandler({
        data: {
          notifyId: 'inline-logo',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Inline', body: 'Hello', bodyType: 'text' },
          },
          attempt: 0,
        },
        attemptsMade: 0,
      } as Job<DeliveryJobPayload>)
      expect(mockTemplatesService.applyEmailLayout).toHaveBeenCalledWith(
        { tenantId: 'tenant-123', channelCode: 'EMAIL' },
        { subject: 'Inline', body: 'Hello', bodyType: 'text' },
        undefined,
      )
      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({
            body: '<img src="default-logo"><p>Hello</p>',
            bodyType: 'html',
          }),
        }),
      )
    })

    it("brands an inline email from an event with the event's header", async () => {
      mockNotificationService.findOne = vi
        .fn()
        .mockResolvedValue({ id: 'inline-event', eventId: 'event-uuid' })
      const mockEventNotificationResolver = {
        findEmailSendSettings: vi.fn().mockResolvedValue({
          senderEmail: null,
          useCustomHeader: true,
          headerLogoId: 'event-logo-id',
          headerTitle: 'Permits',
        }),
      }
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
        concurrency: 2,
        eventNotificationResolver: mockEventNotificationResolver as any,
      })

      await processHandler({
        data: {
          notifyId: 'inline-event',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Inline', body: 'Hello', bodyType: 'text' },
          },
          attempt: 0,
        },
        attemptsMade: 0,
      } as Job<DeliveryJobPayload>)

      expect(mockTemplatesService.applyEmailLayout).toHaveBeenCalledWith(
        { tenantId: 'tenant-123', channelCode: 'EMAIL' },
        { subject: 'Inline', body: 'Hello', bodyType: 'text' },
        { logoId: 'event-logo-id', title: 'Permits' },
      )
    })

    it('should handle multiple recipients', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-456',
          tenantId: 'tenant-456',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test1@example.com', 'test2@example.com', 'test3@example.com'] },
            content: {
              subject: 'Multi-recipient Email',
              body: 'Test for multiple recipients',
              bodyType: 'html',
            },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      const result = await processHandler(job as Job<DeliveryJobPayload>)

      expect(result.success).toBe(true)
      expect(mockNotificationService.update).toHaveBeenCalledTimes(2)
    })

    it('should throw error when email payload is missing', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          payload: undefined,
          attempt: 0,
        } as any as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Invalid delivery job: email payload is missing or invalid',
      )

      // Should mark as FAILED after attempt 2 (final attempt)
      expect(mockNotificationService.update).toHaveBeenCalledTimes(0)
    })

    it('should throw error when recipient email is missing', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            content: { subject: 'Test', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Invalid email payload: recipient email address is missing or invalid',
      )
    })

    it('should throw error when email subject is missing', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Invalid email payload: subject is missing or invalid',
      )
    })

    it('should throw error when email body is missing', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', bodyType: 'html' }, // body is missing
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Invalid email payload: body is missing or invalid',
      )
    })

    it('should resolve a template-only email whose content has no inline subject/body', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const template = {
        id: 'template-uuid',
        channelCode: 'EMAIL',
        name: 'Stored Email Template',
      }
      const renderedTemplate = {
        subject: 'Rendered subject',
        body: 'Rendered body',
        bodyType: 'markdown',
      }
      mockTemplatesRepository.findById.mockResolvedValue(template)
      mockTemplatesService.renderTemplateContent.mockResolvedValue(renderedTemplate)
      mockTemplatesService.applyEmailLayout.mockResolvedValue({
        ...renderedTemplate,
        body: '<img src="https://gateway.example.test/logos/logo-id/image">\n<p>Rendered body</p>',
        bodyType: 'html',
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-tmpl-only',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {
            params: { firstName: 'Test' },
          },
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { templateId: 'template-uuid' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
        } as any,
        attemptsMade: 0,
      }

      const result = await processHandler(job as Job<DeliveryJobPayload>)

      expect(result.success).toBe(true)
      expect(mockTemplatesRepository.findById).toHaveBeenCalledWith('tenant-123', 'template-uuid')
      expect(mockTemplatesService.renderTemplateContent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'template-uuid' }),
        { firstName: 'Test' },
        undefined,
      )
      // No header override: this send did not come from an event, so the tenant's own header
      // applies, which is what the third argument being undefined asks for.
      expect(mockTemplatesService.applyEmailLayout).toHaveBeenCalledWith(
        template,
        renderedTemplate,
        undefined,
      )
      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({
            subject: 'Rendered subject',
            body: '<img src="https://gateway.example.test/logos/logo-id/image">\n<p>Rendered body</p>',
            bodyType: 'html',
          }),
        }),
      )
    })

    it('should merge channel-level params over global params when rendering a template email', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      mockTemplatesRepository.findById.mockResolvedValue({
        id: 'template-uuid',
        channelCode: 'EMAIL',
        name: 'Stored Email Template',
      })
      mockTemplatesService.renderTemplateContent.mockResolvedValue({
        subject: 'Rendered subject',
        body: 'Rendered body',
        bodyType: 'html',
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-tmpl-params',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {
            params: { firstName: 'Global', shared: 'global' },
          },
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { templateId: 'template-uuid' },
            params: { firstName: 'Channel' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
        } as any,
        attemptsMade: 0,
      }

      const result = await processHandler(job as Job<DeliveryJobPayload>)

      expect(result.success).toBe(true)
      // Channel-level param wins per-key; non-overlapping global param is retained.
      expect(mockTemplatesService.renderTemplateContent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'template-uuid' }),
        { firstName: 'Channel', shared: 'global' },
        undefined,
      )
    })

    it('should merge channel-level params over global params when rendering inline content', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      mockInlineRenderingService.renderEmail.mockResolvedValue({
        subject: 'Rendered subject',
        body: 'Rendered body',
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-inline-params',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {
            params: { firstName: 'Global', shared: 'global' },
          },
          payload: {
            recipients: { to: ['test@example.com'] },
            content: {
              renderer: 'handlebars',
              subject: 'Hi {{firstName}}',
              body: 'Dear {{firstName}}',
            },
            params: { firstName: 'Channel' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
        } as any,
        attemptsMade: 0,
      }

      const result = await processHandler(job as Job<DeliveryJobPayload>)

      expect(result.success).toBe(true)
      expect(mockTemplatesService.renderTemplateContent).not.toHaveBeenCalled()
      // Channel-level param wins per-key; non-overlapping global param is retained.
      expect(mockInlineRenderingService.renderEmail).toHaveBeenCalledWith(
        expect.objectContaining({ renderer: 'handlebars' }),
        { firstName: 'Channel', shared: 'global' },
      )
    })

    it('should surface missing personalisation error for template email before raw body validation', async () => {
      mockTemplatesRepository.findById.mockResolvedValue({
        id: 'template-uuid',
        channelCode: 'EMAIL',
        name: 'Stored Email Template',
      })
      mockTemplatesService.renderTemplateContent.mockRejectedValue(
        new BadRequestException('Missing personalisation for template ID template-uuid: firstName'),
      )

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
        structuredLogger: mockStructuredLogger as unknown as StructuredLoggerService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-template-missing',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {
            params: {},
          },
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { templateId: 'template-uuid' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: { attempts: 3 } as any,
        attemptsMade: 0,
      }

      const failure = processHandler(job as Job<DeliveryJobPayload>)
      await expect(failure).rejects.toThrow(
        'Missing personalisation for template ID template-uuid: firstName',
      )

      expect(mockEmailAdapter.send).not.toHaveBeenCalled()
      // Failed outright rather than retried.
      await expect(failure).rejects.toBeInstanceOf(UnrecoverableError)
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-template-missing',
        'tenant-123',
        expect.objectContaining({
          status: NotificationStatus.FAILED,
          errorReason: 'Missing personalisation for template ID template-uuid: firstName',
        }),
      )
      expect(mockRequestDetailService.markFailed).toHaveBeenCalledWith(
        'notify-template-missing',
        'Missing personalisation for template ID template-uuid: firstName',
      )
      expect(mockStructuredLogger.logNotificationFailure).toHaveBeenCalledTimes(1)
      expect(mockStructuredLogger.logNotificationFailure).toHaveBeenCalledWith(
        'notify-template-missing',
        'tenant-123',
        'email',
        expect.any(BadRequestException),
        expect.any(Number),
        'EmailDeliveryWorker',
      )
    })

    it('should fail a template syntax error on the first attempt with a readable reason', async () => {
      // The real renderer, so the error is the one a bad template produces in production.
      const renderer = new HandlebarsTemplateRenderer()
      mockInlineRenderingService.renderEmail.mockImplementation((content, params) =>
        renderer.renderEmail({
          template: { id: 'inline', name: 'inline', type: 'email', active: true, ...content },
          personalisation: params,
        }),
      )

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-bad-syntax',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: { params: {} },
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { renderer: 'handlebars', subject: 'Hello', body: 'Hi {{first name}}' },
            params: { first: 'Bob' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: { attempts: 3 } as any,
        attemptsMade: 0,
      }

      const reason = 'Placeholder {{first name}} in body contains a space — use {{first_name}}'
      const failure = processHandler(job as Job<DeliveryJobPayload>)
      await expect(failure).rejects.toBeInstanceOf(UnrecoverableError)
      await expect(failure).rejects.toThrow(reason)
      expect(mockEmailAdapter.send).not.toHaveBeenCalled()
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-bad-syntax',
        'tenant-123',
        expect.objectContaining({ status: NotificationStatus.FAILED, errorReason: reason }),
      )
    })

    it('should throw error when notifyId is missing', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: undefined as any,

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Invalid delivery job: notifyId is missing or invalid',
      )
    })

    it('should throw error when tenantId is missing', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: null as any,
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Invalid delivery job: tenantId is missing or invalid',
      )
    })

    it('should throw error when attempt is invalid', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Test body', bodyType: 'html' },
          },
          attempt: -1,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      // Note: attempt field in payload is not validated/used by worker
      // Worker uses job.attemptsMade from the job's queue metadata instead
      const result = await processHandler(job as Job<DeliveryJobPayload>)
      expect(result.success).toBe(true)
    })

    it('should mark notification as FAILED on final attempt (attempt 2)', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      // Simulate final attempt
      mockNotificationService.update.mockRejectedValueOnce(new Error('DB Error'))

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-fail',

          tenantId: 'tenant-fail',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Will fail', body: 'Test', bodyType: 'html' },
          },
          attempt: 2, // Final attempt (0, 1, 2 = 3 total)
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow('DB Error')

      // Verify we attempted the first update to SENDING
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-fail',
        'tenant-fail',
        expect.objectContaining({
          status: NotificationStatus.SENDING,
        }),
      )
    })

    it('leaves a plain send owed after a CHES outage outlasts every attempt', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })
      const outage = new TransientDeliveryError('CHES email: upstream 503', 502)
      vi.mocked(mockEmailAdapter.send).mockRejectedValue(outage)
      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-outage',
          tenantId: 'tenant-1',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Hi', body: 'Hello', bodyType: 'html' },
          },
          attempt: 2,
        } as DeliveryJobPayload,
        opts: { attempts: 3 } as any,
        attemptsMade: 2,
      }

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toBe(outage)
      await failedCallback({ ...job, attemptsMade: 3 } as Job<DeliveryJobPayload>, outage)

      expect(mockRequestDetailService.markFailed).not.toHaveBeenCalled()
      expect(mockNotificationService.update).not.toHaveBeenCalledWith(
        'notify-outage',
        'tenant-1',
        expect.objectContaining({ status: NotificationStatus.FAILED }),
      )
    })

    it('should NOT mark notification as FAILED on non-final attempts', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-retry',

          tenantId: 'tenant-retry',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Will retry', body: 'Test', bodyType: 'html' },
          },
          attempt: 0, // First attempt
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      // Mock adapter to throw error
      mockNotificationService.update.mockImplementationOnce(async () => ({
        id: 'notify-retry',
        status: NotificationStatus.SENDING,
      }))
      mockNotificationService.update.mockImplementationOnce(async () => {
        throw new Error('Network error - should retry')
      })

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
        'Network error - should retry',
      )

      // Should only have one SENDING update, not FAILED
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-retry',
        'tenant-retry',
        expect.objectContaining({
          status: NotificationStatus.SENDING,
        }),
      )
      // Should not have FAILED status update on first attempt
      expect(mockNotificationService.update).not.toHaveBeenCalledWith(
        'notify-retry',
        'tenant-retry',
        expect.objectContaining({
          status: NotificationStatus.FAILED,
        }),
      )
    })

    it('should call completed event listener on job success', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Test', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await processHandler(job as Job<DeliveryJobPayload>)

      // Manually trigger the completed event
      completedCallback(job as Job<DeliveryJobPayload>)

      // Just verify the event listener was registered and can be called
      expect(completedCallback).toBeDefined()
    })

    it('should call failed event listener on job failure', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-fail',

          tenantId: 'tenant-fail',
          channel: NotificationChannel.EMAIL,
          payload: undefined,
          attempt: 0,
        } as any as DeliveryJobPayload,
        attemptsMade: 1,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
      }

      const error = new Error('Test error')

      await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow()

      // Manually trigger the failed event
      failedCallback(job as Job<DeliveryJobPayload>, error)

      // Just verify the event listener was registered and can be called
      expect(failedCallback).toBeDefined()
    })

    it('should update status to COMPLETED with correct updatedBy', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Test', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await processHandler(job as Job<DeliveryJobPayload>)

      const completedCall = mockNotificationService.update.mock.calls.find(
        (call: any[]) => call[2]?.status === NotificationStatus.COMPLETED,
      )
      expect(completedCall).toBeDefined()
      expect(completedCall[2].updatedBy).toBe('system')
    })

    it('should log with notifyId for end-to-end tracing', async () => {
      const debugSpy = vi.spyOn(Logger.prototype, 'debug')

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Test', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      await processHandler(job as Job<DeliveryJobPayload>)

      // Verify logs include notifyId prefix
      const logCalls = debugSpy.mock.calls
      const hasNotifyIdLogging = logCalls.some((call) =>
        call[0]?.toString().includes('[notify-123]'),
      )
      expect(hasNotifyIdLogging).toBe(true)

      debugSpy.mockRestore()
    })

    it('should handle email with CC and BCC', async () => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-123',

          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: {
              to: ['recipient@example.com'],
              cc: ['cc@example.com'],
              bcc: ['bcc@example.com'],
            },
            content: { subject: 'Test Email', body: 'Test with CC/BCC', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
        attemptsMade: 0,
      }

      const result = await processHandler(job as Job<DeliveryJobPayload>)

      expect(result.success).toBe(true)
      expect(mockNotificationService.update).toHaveBeenCalledTimes(2)
    })

    it('should resolve stored attachments and pass adapter-ready attachments to the email adapter', async () => {
      const content = Buffer.from('hello world')
      mockAttachmentResolverService.resolveEmailAttachments.mockResolvedValue([
        {
          filename: 'hello.txt',
          content,
          contentType: 'text/plain',
          sendingMethod: 'attach',
        },
      ])

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      const job: Partial<Job<DeliveryJobPayload>> = {
        data: {
          notifyId: 'notify-attachments',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
            attachments: [
              {
                attachmentId: 'attachment-123',
              },
            ],
          },
          attempt: 0,
        } as any,
        opts: { attempts: 3 } as any,
        attemptsMade: 0,
      }

      await processHandler(job as Job<DeliveryJobPayload>)

      expect(mockAttachmentResolverService.resolveEmailAttachments).toHaveBeenCalledTimes(1)
      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({
          attachments: [
            {
              filename: 'hello.txt',
              content,
              contentType: 'text/plain',
              sendingMethod: 'attach',
            },
          ],
        }),
      )
    })

    it('should resolve attachmentId references with tenant-scoped lookups before sending', async () => {
      const content = Buffer.from('hello world')
      mockAttachmentResolverService.resolveEmailAttachments.mockResolvedValue([
        {
          filename: 'hello.txt',
          content,
          contentType: 'text/plain',
          sendingMethod: 'attach',
        },
      ])

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      await processHandler({
        data: {
          notifyId: 'notify-attachments',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
            attachments: [{ attachmentId: 'attachment-123' }],
          },
        },
        opts: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        } as any,
      } as Job<DeliveryJobPayload>)

      expect(mockAttachmentResolverService.resolveEmailAttachments).toHaveBeenCalledWith(
        'tenant-123',
        [{ attachmentId: 'attachment-123' }],
      )
      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({
          attachments: [
            {
              filename: 'hello.txt',
              content,
              contentType: 'text/plain',
              sendingMethod: 'attach',
            },
          ],
        }),
      )
    })

    it('should fail delivery when attachment resolution fails', async () => {
      mockAttachmentResolverService.resolveEmailAttachments.mockRejectedValue(
        new Error('Failed to download attachment'),
      )

      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })

      await expect(
        processHandler({
          data: {
            notifyId: 'notify-missing-file',
            tenantId: 'tenant-123',
            channel: NotificationChannel.EMAIL,
            request: {},
            payload: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
              attachments: [{ attachmentId: 'attachment-404' }],
            },
            attempt: 2,
          } as any,
          opts: { attempts: 3 } as any,
          attemptsMade: 2,
        } as Job<DeliveryJobPayload>),
      ).rejects.toThrow('Failed to download attachment')

      expect(mockEmailAdapter.send).not.toHaveBeenCalled()
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-missing-file',
        'tenant-123',
        expect.objectContaining({
          status: NotificationStatus.FAILED,
        }),
      )
    })

    describe('processBulkBatch', () => {
      const bulkTemplate = {
        id: 'template-uuid',
        channelCode: 'EMAIL',
        name: 'Test Template',
      }

      beforeEach(() => {
        mockTemplatesRepository.findById.mockResolvedValue(bulkTemplate)
        mockTemplatesService.renderTemplateContent.mockReturnValue({
          subject: 'Bulk Subject',
          body: 'Bulk Body',
          bodyType: 'html',
        })
        vi.mocked(mockEmailAdapter.send).mockResolvedValue({ messageId: 'ext-123' })

        initialize({
          notificationService: mockNotificationService,
          templatesRepository: mockTemplatesRepository,
          templatesService: mockTemplatesService,
          inlineRenderingService: mockInlineRenderingService,
          attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
          emailAdapter: mockEmailAdapter,
          requestDetailService: mockRequestDetailService,
          structuredLogger: mockStructuredLogger as unknown as StructuredLoggerService,
        })
      })

      function makeBulkJob(
        addresses: string[],
        overrides: Partial<DeliveryJobPayload> = {},
      ): Partial<Job<DeliveryJobPayload>> {
        return {
          data: {
            notifyId: 'notify-bulk',
            tenantId: 'tenant-bulk',
            mailMerge: true,
            batchId: 'notify-bulk-EMAIL-0',
            mailMergeData: {
              content: { templateId: 'template-uuid' },
              params: {},
              recipients: addresses.map((address) => ({ address, params: {} })),
            },
            channel: NotificationChannel.EMAIL,
            request: {},
            payload: {} as any,
            attempt: 0,
            ...overrides,
          } as DeliveryJobPayload,
          opts: { attempts: 3 } as any,
          attemptsMade: 0,
        }
      }

      it('should send to each address and mark recipients as sent', async () => {
        const job = makeBulkJob(['alice@example.com', 'bob@example.com'])

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(result).toEqual({
          success: true,
          batchId: 'notify-bulk-EMAIL-0',
          sent: 2,
          failed: 0,
        })
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(2)
        expect(mockEmailAdapter.send).toHaveBeenCalledWith(
          expect.objectContaining({ tags: { tenantId: 'tenant-bulk', notifyId: 'notify-bulk' } }),
        )
        expect(mockRequestDetailService.markRecipientSent).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
          'alice@example.com',
          'ext-123',
        )
        expect(mockRequestDetailService.markRecipientSent).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
          'bob@example.com',
          'ext-123',
        )
      })

      it('should report batch progress before the first send and after each recipient', async () => {
        vi.mocked(mockEmailAdapter.send)
          .mockResolvedValueOnce({ messageId: 'ext-1' })
          .mockRejectedValueOnce(new Error('rejected'))
        const progress = vi.fn().mockResolvedValue(undefined)
        const job = {
          ...makeBulkJob(['alice@example.com', 'bob@example.com']),
          updateProgress: progress,
        }

        await processHandler(job as unknown as Job<DeliveryJobPayload>)
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(progress.mock.calls.map(([value]) => value)).toEqual([
          { sent: 0, failed: 0, total: 2 },
          { sent: 1, failed: 0, total: 2 },
          { sent: 1, failed: 1, total: 2 },
        ])
      })

      it('should not re-send to recipients an earlier attempt of the batch delivered', async () => {
        // A pod replaced mid-batch leaves the job to be retried from the top.
        mockRequestDetailService.findSentAddresses.mockResolvedValue(new Set(['alice@example.com']))
        const progress = vi.fn().mockResolvedValue(undefined)
        const job = {
          ...makeBulkJob(['alice@example.com', 'bob@example.com']),
          updateProgress: progress,
        }

        const result = await processHandler(job as unknown as Job<DeliveryJobPayload>)
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(mockRequestDetailService.findSentAddresses).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
        )
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(1)
        expect(mockRequestDetailService.markRecipientSent).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
          'bob@example.com',
          'ext-123',
        )
        expect(result).toMatchObject({ success: true, sent: 1, failed: 0 })
        // The bar resumes where the earlier attempt left off.
        expect(progress.mock.calls.map(([value]) => value)).toEqual([
          { sent: 1, failed: 0, total: 2 },
          { sent: 2, failed: 0, total: 2 },
        ])
      })

      it("reads a batch's recipients and their params from its rows when the job carries none", async () => {
        mockRequestDetailService.findBatchRecipients.mockResolvedValue([
          { address: 'alice@example.com', params: { name: 'Alice' }, status: 'sent' },
          { address: 'bob@example.com', params: { name: 'Bob' }, status: 'pending' },
        ])
        const job = makeBulkJob([])
        delete (job.data!.mailMergeData as { recipients?: unknown }).recipients

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(mockRequestDetailService.findBatchRecipients).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
        )
        // Alice was sent by an earlier attempt; only Bob goes out, rendered with his own params.
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(1)
        expect(mockTemplatesService.renderTemplateContent).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ name: 'Bob' }),
          undefined,
          // A blank cell in a merge row must not fail that recipient.
          { allowEmptyValues: true },
        )
        expect(result).toMatchObject({ success: true, sent: 1, failed: 0 })
      })

      it('should render inline content per recipient when no templateId is given', async () => {
        mockInlineRenderingService.renderEmail.mockResolvedValue({
          subject: 'Hi',
          body: 'Dear Alice',
        })

        const job = makeBulkJob(['alice@example.com'], {
          mailMergeData: {
            content: { subject: 'Hi', body: 'Dear {{firstname}}', bodyType: 'text' },
            params: {},
            recipients: [{ address: 'alice@example.com', params: { firstname: 'Alice' } }],
          },
        } as Partial<DeliveryJobPayload>)

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(result).toMatchObject({ success: true, sent: 1, failed: 0 })
        // Template path not used; inline renderer is invoked with merged params (handlebars default)
        expect(mockTemplatesService.renderTemplateContent).not.toHaveBeenCalled()
        expect(mockInlineRenderingService.renderEmail).toHaveBeenCalledWith(
          expect.objectContaining({ renderer: 'handlebars', body: 'Dear {{firstname}}' }),
          { firstname: 'Alice' },
        )
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(1)
      })

      /** Re-initialise the worker as if this batch came from an event with a custom header. */
      async function initializeForEvent(): Promise<void> {
        mockNotificationService.findOne = vi
          .fn()
          .mockResolvedValue({ id: 'notify-bulk', eventId: 'event-uuid' })
        const mockEventNotificationResolver = {
          findEmailSendSettings: vi.fn().mockResolvedValue({
            senderEmail: 'events@gov.bc.ca',
            useCustomHeader: true,
            headerLogoId: 'event-logo-id',
            headerTitle: 'Permits',
          }),
        }

        initialize({
          notificationService: mockNotificationService,
          templatesRepository: mockTemplatesRepository,
          templatesService: mockTemplatesService,
          inlineRenderingService: mockInlineRenderingService,
          attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
          emailAdapter: mockEmailAdapter,
          requestDetailService: mockRequestDetailService,
          concurrency: 2,
          eventNotificationResolver: mockEventNotificationResolver as any,
        })
      }

      it("applies the event's header and reply-to to every recipient of a merge batch", async () => {
        await initializeForEvent()

        const job = makeBulkJob(['alice@example.com', 'bob@example.com'])

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(result).toMatchObject({ success: true, sent: 2, failed: 0 })
        // An event test send is addressed by merge rows, so the event's own logo and title have
        // to reach this path as well as the single-send one.
        expect(mockTemplatesService.applyEmailLayout).toHaveBeenCalledTimes(2)
        for (const call of mockTemplatesService.applyEmailLayout.mock.calls) {
          expect(call[2]).toEqual({ logoId: 'event-logo-id', title: 'Permits' })
        }
        // ...and the event's old sender address as the reply-to, with no sender of its own.
        for (const [sent] of mockEmailAdapter.send.mock.calls) {
          expect(sent).toMatchObject({ replyTo: 'events@gov.bc.ca' })
          expect(sent).not.toHaveProperty('from')
        }
      })

      it("applies the event's header to an inline-content merge batch", async () => {
        await initializeForEvent()
        mockInlineRenderingService.renderEmail.mockResolvedValue({ subject: 'Hi', body: 'Dear' })

        const job = makeBulkJob(['alice@example.com'], {
          mailMergeData: {
            content: { subject: 'Hi', body: 'Dear {{firstname}}', bodyType: 'text' },
            params: {},
            recipients: [{ address: 'alice@example.com', params: { firstname: 'Alice' } }],
          },
        } as Partial<DeliveryJobPayload>)

        await processHandler(job as Job<DeliveryJobPayload>)

        expect(mockTemplatesService.applyEmailLayout).toHaveBeenCalledWith(
          { tenantId: 'tenant-bulk', channelCode: 'EMAIL' },
          expect.anything(),
          { logoId: 'event-logo-id', title: 'Permits' },
        )
      })

      it('should mark parent COMPLETED when all recipients sent and no pending remain', async () => {
        // pending=0, failed=0, sent=2
        mockRequestDetailService.countByStatuses.mockResolvedValueOnce({
          pending: 0,
          failed: 0,
          sent: 2,
        })

        const job = makeBulkJob(['alice@example.com'])

        await processHandler(job as Job<DeliveryJobPayload>)

        expect(mockNotificationService.update).toHaveBeenCalledWith('notify-bulk', 'tenant-bulk', {
          status: NotificationStatus.COMPLETED,
          updatedBy: 'email-delivery-worker',
        })
        expect(mockStructuredLogger.logNotificationFailure).not.toHaveBeenCalled()
      })

      it('should mark parent PARTIALLY_COMPLETED when some sent and some failed with no pending', async () => {
        vi.mocked(mockEmailAdapter.send)
          .mockResolvedValueOnce({ messageId: 'ext-123' } as any)
          .mockRejectedValueOnce(new Error('SMTP timeout'))

        // pending=0, failed=1, sent=1
        mockRequestDetailService.countByStatuses.mockResolvedValueOnce({
          pending: 0,
          failed: 1,
          sent: 1,
        })

        const job = makeBulkJob(['alice@example.com', 'bob@example.com'])

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(result).toEqual({
          success: false,
          batchId: 'notify-bulk-EMAIL-0',
          sent: 1,
          failed: 1,
        })
        expect(mockRequestDetailService.markRecipientFailed).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
          'bob@example.com',
          'SMTP timeout',
        )
        expect(mockNotificationService.update).toHaveBeenCalledWith('notify-bulk', 'tenant-bulk', {
          status: NotificationStatus.PARTIALLY_COMPLETED,
          updatedBy: 'email-delivery-worker',
        })
        expect(mockStructuredLogger.logNotificationFailure).toHaveBeenCalledWith(
          'notify-bulk',
          'tenant-bulk',
          'email',
          '1 of 2 merge recipients failed',
          undefined,
          'EmailDeliveryWorker',
        )
      })

      it('should mark parent FAILED when all recipients fail and no pending remain', async () => {
        vi.mocked(mockEmailAdapter.send).mockRejectedValue(new Error('SMTP down'))

        // pending=0, failed=2, sent=0
        mockRequestDetailService.countByStatuses.mockResolvedValueOnce({
          pending: 0,
          failed: 2,
          sent: 0,
        })

        const job = makeBulkJob(['alice@example.com', 'bob@example.com'])

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(result).toEqual({
          success: false,
          batchId: 'notify-bulk-EMAIL-0',
          sent: 0,
          failed: 2,
        })
        expect(mockNotificationService.update).toHaveBeenCalledWith('notify-bulk', 'tenant-bulk', {
          status: NotificationStatus.FAILED,
          updatedBy: 'email-delivery-worker',
        })
        // One line for the whole merge, not one per failed recipient.
        expect(mockStructuredLogger.logNotificationFailure).toHaveBeenCalledTimes(1)
        expect(mockStructuredLogger.logNotificationFailure).toHaveBeenCalledWith(
          'notify-bulk',
          'tenant-bulk',
          'email',
          '2 of 2 merge recipients failed',
          undefined,
          'EmailDeliveryWorker',
        )
      })

      it('should not update parent status when other batches are still pending', async () => {
        // pending=1 → other batches still in progress, no final status set
        mockRequestDetailService.countByStatuses.mockResolvedValue({ pending: 1 })

        const job = makeBulkJob(['alice@example.com'])

        await processHandler(job as Job<DeliveryJobPayload>)

        expect(mockNotificationService.update).not.toHaveBeenCalled()
        expect(mockStructuredLogger.logNotificationFailure).not.toHaveBeenCalled()
      })

      it('should throw NotFoundException when template is not found (triggers retry)', async () => {
        mockTemplatesRepository.findById.mockResolvedValue(null)

        const job = makeBulkJob(['alice@example.com'])

        await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
          "Template 'template-uuid' not found for tenant 'tenant-bulk'",
        )
        expect(mockEmailAdapter.send).not.toHaveBeenCalled()
      })

      it('should throw when template channel is not EMAIL (triggers retry)', async () => {
        mockTemplatesRepository.findById.mockResolvedValue({ ...bulkTemplate, channelCode: 'SMS' })

        const job = makeBulkJob(['alice@example.com'])

        await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow(
          "Template 'template-uuid' is not an EMAIL template",
        )
        expect(mockEmailAdapter.send).not.toHaveBeenCalled()
      })

      it('pauses the batch on a CHES outage, leaving unsent recipients owed rather than failed', async () => {
        vi.mocked(mockEmailAdapter.send)
          .mockResolvedValueOnce({ messageId: 'ext-1' } as any)
          .mockRejectedValueOnce(new TransientDeliveryError('CHES email: upstream 503', 502))

        const job = makeBulkJob(['alice@example.com', 'bob@example.com', 'carol@example.com'])

        await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toBeInstanceOf(
          TransientDeliveryError,
        )
        expect(mockRequestDetailService.markRecipientSent).toHaveBeenCalledTimes(1)
        expect(mockRequestDetailService.markRecipientFailed).not.toHaveBeenCalled()
        expect(mockRequestDetailService.markBatchUnsentFailed).not.toHaveBeenCalled()
        // Carol is never tried: the batch stops at the first sign of trouble.
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(2)
        expect(mockNotificationService.update).not.toHaveBeenCalled()
      })

      it('leaves a CHES outage owed even on the final attempt, for the reconciler', async () => {
        vi.mocked(mockEmailAdapter.send).mockRejectedValue(
          new TransientDeliveryError('CHES email: upstream 503', 502),
        )
        const job = { ...makeBulkJob(['alice@example.com']), attemptsMade: 2 }

        await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow('503')
        expect(mockRequestDetailService.markBatchUnsentFailed).not.toHaveBeenCalled()
        expect(mockRequestDetailService.markFailed).not.toHaveBeenCalled()
      })

      it('fails only this batch, never the whole send, once a systemic error exhausts retries', async () => {
        mockTemplatesRepository.findById.mockResolvedValue(null)
        // pending=0, failed=1, sent=24 once this batch is settled
        mockRequestDetailService.countByStatuses.mockResolvedValueOnce({
          pending: 0,
          failed: 1,
          sent: 24,
        })
        const job = { ...makeBulkJob(['alice@example.com']), attemptsMade: 2 }

        await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow('not found')
        expect(mockRequestDetailService.markBatchUnsentFailed).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
          expect.stringContaining('not found'),
        )
        expect(mockRequestDetailService.markFailed).not.toHaveBeenCalled()
        expect(mockNotificationService.update).toHaveBeenCalledWith('notify-bulk', 'tenant-bulk', {
          status: NotificationStatus.PARTIALLY_COMPLETED,
          updatedBy: 'email-delivery-worker',
        })
        expect(mockStructuredLogger.logNotificationFailure).toHaveBeenCalledWith(
          'notify-bulk',
          'tenant-bulk',
          'email',
          '1 of 25 merge recipients failed',
          undefined,
          'EmailDeliveryWorker',
        )
      })

      it('leaves a systemic error to be retried before the final attempt', async () => {
        mockTemplatesRepository.findById.mockResolvedValue(null)
        const job = makeBulkJob(['alice@example.com'])

        await expect(processHandler(job as Job<DeliveryJobPayload>)).rejects.toThrow()
        expect(mockRequestDetailService.markBatchUnsentFailed).not.toHaveBeenCalled()
      })

      it('does not fail the whole send when a batch job is exhausted', async () => {
        const job = { ...makeBulkJob(['alice@example.com']), attemptsMade: 3 }

        await failedCallback(
          job as Job<DeliveryJobPayload>,
          new Error('job stalled more than allowable limit'),
        )

        expect(mockRequestDetailService.markFailed).not.toHaveBeenCalled()
        expect(mockNotificationService.update).not.toHaveBeenCalled()
      })

      it('should resolve template once and render content per recipient', async () => {
        const job = makeBulkJob(['a@example.com', 'b@example.com', 'c@example.com'])

        await processHandler(job as Job<DeliveryJobPayload>)

        expect(mockTemplatesRepository.findById).toHaveBeenCalledTimes(1)
        expect(mockTemplatesService.renderTemplateContent).toHaveBeenCalledTimes(3)
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(3)
      })
      it('skips addresses an earlier run of the batch already delivered', async () => {
        mockRequestDetailService.findSentAddresses.mockResolvedValue(new Set(['alice@example.com']))
        // attemptsMade 0: BullMQ re-runs a stalled job without counting it as a retry.
        const job = makeBulkJob(['alice@example.com', 'bob@example.com'])

        const result = await processHandler(job as Job<DeliveryJobPayload>)

        expect(mockRequestDetailService.findSentAddresses).toHaveBeenCalledWith(
          'notify-bulk',
          'notify-bulk-EMAIL-0',
        )
        expect(mockEmailAdapter.send).toHaveBeenCalledTimes(1)
        expect(mockEmailAdapter.send).toHaveBeenCalledWith(
          expect.objectContaining({ recipients: { to: ['bob@example.com'] } }),
        )
        expect(result).toEqual(expect.objectContaining({ sent: 1, failed: 0 }))
      })
    })
  })
  describe('redelivery', () => {
    beforeEach(() => {
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
      })
    })

    // attemptsMade stays 0 on these jobs: BullMQ re-runs a stalled job (its pod stopped mid-send)
    // without counting it as a retry, so the check cannot depend on the attempt count.
    function makeJob(attemptsMade = 0): Partial<Job<DeliveryJobPayload>> {
      return {
        data: {
          notifyId: 'notify-redelivered',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['a@example.com', 'b@example.com'] },
            content: { subject: 'Subject', body: 'Body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: { attempts: 3 } as any,
        attemptsMade,
      }
    }

    it('does not send again when an earlier run already delivered the email', async () => {
      mockRequestDetailService.findSentAddresses.mockResolvedValue(
        new Set(['a@example.com', 'b@example.com']),
      )

      const result = await processHandler(makeJob() as Job<DeliveryJobPayload>)

      expect(mockEmailAdapter.send).not.toHaveBeenCalled()
      expect(result).toEqual({ success: true, notifyId: 'notify-redelivered' })
      expect(mockNotificationService.update).toHaveBeenCalledWith(
        'notify-redelivered',
        'tenant-123',
        { status: NotificationStatus.COMPLETED, updatedBy: 'system' },
      )
      expect(mockRequestDetailService.markSent).not.toHaveBeenCalled()
    })

    it('sends when nothing was delivered yet, without rewriting delivered rows', async () => {
      const result = await processHandler(makeJob(1) as Job<DeliveryJobPayload>)

      expect(mockRequestDetailService.resetForRetry).toHaveBeenCalledWith('notify-redelivered')
      expect(mockEmailAdapter.send).toHaveBeenCalledTimes(1)
      expect(mockRequestDetailService.updateStatus).toHaveBeenCalledWith(
        'notify-redelivered',
        NotificationStatus.SENDING,
        { preserveCompleted: true },
      )
      expect(result).toEqual(expect.objectContaining({ success: true, provider: 'ches' }))
    })
  })

  describe('environment prefix', () => {
    const init = (environmentPrefix: string) =>
      initialize({
        notificationService: mockNotificationService,
        templatesRepository: mockTemplatesRepository,
        templatesService: mockTemplatesService,
        inlineRenderingService: mockInlineRenderingService,
        attachmentResolverService: mockAttachmentResolverService as AttachmentResolverService,
        emailAdapter: mockEmailAdapter,
        requestDetailService: mockRequestDetailService,
        environmentPrefix,
      })

    const plainJob = () =>
      ({
        data: {
          notifyId: 'notify-123',
          tenantId: 'tenant-123',
          channel: NotificationChannel.EMAIL,
          request: {},
          payload: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test Email', body: 'Test body', bodyType: 'html' },
          },
          attempt: 0,
        } as DeliveryJobPayload,
        opts: { attempts: 3 },
        attemptsMade: 0,
      }) as unknown as Job<DeliveryJobPayload>

    it('starts the subject with the prefix and leaves the body alone', async () => {
      init('[TEST]')

      await processHandler(plainJob())

      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({ subject: '[TEST] Test Email', body: 'Test body' }),
        }),
      )
    })

    it('sends the subject unchanged when the prefix is empty, as in prod', async () => {
      init('')

      await processHandler(plainJob())

      expect(mockEmailAdapter.send).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({ subject: 'Test Email' }),
        }),
      )
    })
  })
})
