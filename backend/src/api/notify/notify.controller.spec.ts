import type { TestingModule } from '@nestjs/testing'
import { Test } from '@nestjs/testing'
import type { INestApplication } from '@nestjs/common'
import {
  VersioningType,
  CanActivate,
  ExecutionContext,
  ValidationPipe,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common'
import { vi } from 'vitest'
import request from 'supertest'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import {
  NotifySimpleController,
  NotifySimpleFrontendController,
  NotifyEventController,
  NotifyController,
  ChesEmailController,
} from './notify.controller'
import { NotifyService } from './notify.service'
import { NotifyPreviewService } from './services/notify-preview.service'
import { NotificationService } from '../../api/notification/notification.service'
import { NotifyServiceGuard } from '../../common/guards/notify-service.guard'
import { NotifyFrontendRoleGuard } from '../../common/guards/notify-frontend-role.guard'
import { FeatureFlagGuard } from '../../common/guards/feature-flag.guard'
import { SmsChannelFeatureFlagGuard } from '../../common/guards/sms-channel-feature-flag.guard'
import { ConfigService } from '@nestjs/config'
import { QueueName } from '../../enum/queue-name.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { EMAIL_ADAPTER } from '../../adapters/tokens'
import { RenderingModule } from '../../services/rendering/rendering.module'
import { AttachmentProcessingService } from './services/attachment-processing.service'
import { AttachmentValidationService } from './services/attachment-validation.service'
import { TenantUsageService } from '../usage/tenant-usage.service'
import { FeatureFlagService } from '../../api/feature-flag/feature-flag.service'
import { TenantsService } from '../../api/admin/tenants/tenants.service'
import { WebhookService } from '../../api/webhook/webhook.service'
import { ValidationExceptionFilter } from '../../common/filters/validation.filter'
import { NotificationRequestDetailService } from '../../api/notification/notification-request-detail.service'
import { LimitAlertNotificationService } from './services/limit-alert-notification.service'
import { SafelistService } from '../safelist/safelist.service'
import { SmsSegmentService } from './services/sms-segment.service'
import { NotificationDedupService } from './services/notification-dedup.service'
import { NotifySubmissionService } from './services/notify-submission.service'
import { EventNotificationResolver } from '../events/event-notification.resolver'
import { UsagePeriodType } from '../../enum/usage-period-type.enum'

// Mock AuthGuard to bypass authentication in tests
const mockAuthGuard: CanActivate = {
  canActivate: (context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest()
    // Attach a mock tenant to the request
    request.tenant = { id: 'test-tenant-id', name: 'test-tenant' }
    return true
  },
}

const mockConfigService = {
  get: vi.fn().mockReturnValue(undefined),
}

const mockEmailAdapter = {
  name: 'mock',
  send: vi.fn(),
}

const mockNotificationService = {
  getNotifications: vi.fn(),
  getNotificationStatus: vi.fn(),
  createNotification: vi.fn(),
  create: vi.fn().mockResolvedValue({ id: 'mock-notification-id' }),
  update: vi.fn().mockResolvedValue(undefined),
  validateBusinessRules: vi.fn().mockResolvedValue([]),
  validateBulkRules: vi.fn().mockResolvedValue([]),
  parseBulkRecipients: vi.fn().mockReturnValue([
    { address: 'alice@example.com', params: {} },
    { address: 'bob@example.com', params: {} },
  ]),
  parseMailMergeRecipients: vi.fn().mockReturnValue([
    { address: 'alice@example.com', params: {} },
    { address: 'bob@example.com', params: {} },
  ]),
  validateMailMergeRules: vi.fn().mockResolvedValue([]),
  cancelOrRescheduleNotification: vi.fn(),
  mapToDto: vi.fn((notification) => notification),
}

const mockAttachmentValidationService = {
  validateAttachments: vi.fn().mockResolvedValue(undefined),
}

const mockAttachmentProcessingService = {
  processAttachments: vi.fn((request) => Promise.resolve(request)),
}

const mockIngestionQueue = {
  name: 'notification-ingestion',
  add: vi.fn(),
  getJob: vi.fn(),
}

const mockFeatureFlagService = {
  getFlagsForTenant: vi.fn().mockResolvedValue({
    sms_notifications: true,
  }),
  isEnabled: vi.fn(),
}

const mockTenantsService = {
  assertCanSend: vi.fn().mockResolvedValue(undefined),
  findById: vi.fn().mockResolvedValue({
    id: 'test-tenant-id',
    name: 'test-tenant',
  }),
}

const mockWebhookService = {
  create: vi.fn().mockResolvedValue({ id: 'cb-1' }),
  update: vi.fn().mockResolvedValue({ id: 'cb-1' }),
  delete: vi.fn().mockResolvedValue(undefined),
}

const mockNotificationRequestDetailService = {
  createPending: vi.fn().mockResolvedValue(undefined),
  createBlocked: vi.fn().mockResolvedValue(undefined),
}

// Safelist enforcement is off unless a test opts in, matching PROD and keeping every existing
// send test unaffected by the guardrail.
const mockSafelistService = {
  isEnforced: vi.fn().mockResolvedValue(false),
  findBlocked: vi.fn().mockResolvedValue([]),
  appliesTo: (channel: string) => channel === 'EMAIL' || channel === 'SMS',
}

const mockTenantUsageService = {
  recordUsage: vi.fn().mockResolvedValue([]),
  assertWithinLimits: vi.fn().mockResolvedValue(undefined),
}

const mockLimitAlertNotificationService = {
  processAcceptedUsage: vi.fn().mockResolvedValue(undefined),
}

const mockSmsSegmentService = {
  countSegmentsPerRecipient: vi.fn().mockResolvedValue(1),
  // One segment per row unless a test says otherwise.
  countMergeSegments: vi.fn((_tenantId: string, _request: unknown, rows: unknown[]) =>
    Promise.resolve(rows.length),
  ),
}

// Disabled unless a test opts in, so every other send test runs the undeduplicated path.
const mockNotificationDedupService = {
  enabled: false,
  fingerprint: vi.fn().mockReturnValue('fingerprint-1'),
  findDuplicate: vi.fn().mockResolvedValue(null),
  claim: vi.fn(),
}

const mockEventNotificationResolver = {
  resolveEventId: vi.fn(),
  resolveSend: vi.fn(),
  resolveEmailTestSend: vi.fn(),
  resolveSmsTestSend: vi.fn(),
}

describe('Notify Controllers', () => {
  let service: NotifyService
  let app: INestApplication

  beforeEach(async () => {
    mockNotificationService.validateBusinessRules.mockResolvedValue([])
    mockNotificationService.validateMailMergeRules.mockResolvedValue([])
    mockNotificationService.parseMailMergeRecipients.mockReturnValue(
      ['alice@example.com', 'bob@example.com'].map((address) => ({ address, params: {} })),
    )
    mockNotificationService.create.mockResolvedValue({ id: 'mock-notification-id' })
    mockNotificationService.update.mockResolvedValue(undefined)
    mockFeatureFlagService.isEnabled.mockResolvedValue(true)
    mockTenantUsageService.recordUsage.mockResolvedValue([])
    mockTenantUsageService.assertWithinLimits.mockResolvedValue(undefined)
    mockLimitAlertNotificationService.processAcceptedUsage.mockResolvedValue(undefined)
    mockSafelistService.isEnforced.mockResolvedValue(false)
    mockSafelistService.findBlocked.mockResolvedValue([])
    mockSmsSegmentService.countSegmentsPerRecipient.mockResolvedValue(1)
    mockSmsSegmentService.countMergeSegments.mockImplementation((_tenantId, _request, rows) =>
      Promise.resolve(rows.length),
    )
    mockNotificationDedupService.enabled = false
    mockNotificationDedupService.fingerprint.mockReturnValue('fingerprint-1')
    mockNotificationDedupService.findDuplicate.mockResolvedValue(null)

    const module: TestingModule = await Test.createTestingModule({
      imports: [RenderingModule],
      controllers: [
        NotifySimpleController,
        NotifySimpleFrontendController,
        NotifyEventController,
        NotifyController,
        ChesEmailController,
      ],
      providers: [
        { provide: NotifyPreviewService, useValue: {} },
        NotifyService,
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: AttachmentValidationService, useValue: mockAttachmentValidationService },
        { provide: AttachmentProcessingService, useValue: mockAttachmentProcessingService },
        {
          provide: NotificationRequestDetailService,
          useValue: mockNotificationRequestDetailService,
        },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: QueueName.INGESTION, useValue: mockIngestionQueue },
        { provide: EMAIL_ADAPTER, useValue: mockEmailAdapter },
        { provide: FeatureFlagService, useValue: mockFeatureFlagService },
        { provide: TenantsService, useValue: mockTenantsService },
        { provide: WebhookService, useValue: mockWebhookService },
        {
          provide: TenantUsageService,
          useValue: mockTenantUsageService,
        },
        {
          provide: LimitAlertNotificationService,
          useValue: mockLimitAlertNotificationService,
        },
        {
          provide: SafelistService,
          useValue: mockSafelistService,
        },
        {
          provide: SmsSegmentService,
          useValue: mockSmsSegmentService,
        },
        { provide: NotificationDedupService, useValue: mockNotificationDedupService },
        { provide: EventNotificationResolver, useValue: mockEventNotificationResolver },
        NotifySubmissionService,
      ],
    })
      .overrideGuard(NotifyServiceGuard)
      .useValue(mockAuthGuard)
      .overrideGuard(NotifyFrontendRoleGuard)
      .useValue(mockAuthGuard)
      .overrideGuard(FeatureFlagGuard)
      .useValue(mockAuthGuard)
      .overrideGuard(SmsChannelFeatureFlagGuard)
      .useValue(mockAuthGuard)
      .compile()

    service = module.get<NotifyService>(NotifyService)
    app = module.createNestApplication()
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    )
    app.useGlobalFilters(new ValidationExceptionFilter())
    app.enableVersioning({
      type: VersioningType.URI,
      prefix: 'api/v',
    })
    await app.init()
  })

  afterEach(async () => {
    if (app) {
      await app.close()
    }
    vi.clearAllMocks()
    mockEmailAdapter.send.mockReset()
  })

  describe('NotifySimpleController', () => {
    it.each([
      ['', ''],
      ['', '?preview=false'],
      ['', '?preview=TRUE'],
      ['/email', ''],
      ['/email', '?preview=false'],
      ['/email', '?preview=1'],
    ])('keeps real sends active on %s%s', async (path, query) => {
      const channel = {
        recipients: { to: ['test@example.com'] },
        content: { subject: 'Test', body: 'Hello' },
      }
      await request(app.getHttpServer())
        .post(`/api/v1/notifysimple${path}${query}`)
        .send(path ? channel : { email: channel })
        .expect(202)
      expect(mockNotificationService.create).toHaveBeenCalledTimes(1)
      expect(mockIngestionQueue.add).toHaveBeenCalledTimes(1)
      expect(mockTenantUsageService.recordUsage).toHaveBeenCalledTimes(1)
    })

    it('should be defined', () => {
      const controller = app.get(NotifySimpleController)
      expect(controller).toBeDefined()
    })

    it('receives the limit-alert provider through Nest injection', () => {
      const submission = app.get(NotifySubmissionService)
      expect((submission as any).limitAlertNotificationService).toBe(
        mockLimitAlertNotificationService,
      )
    })

    it('passes the same provider to the manually constructed frontend delegate', async () => {
      const frontendController = app.get(NotifySimpleFrontendController)
      const delegate = vi
        .spyOn(NotifySimpleController.prototype as any, 'doCancelOrReschedule')
        .mockResolvedValue({ id: 'notification-1' })

      try {
        await frontendController.cancelOrRescheduleNotification(
          { user: { tenantId: 'tenant-1', sub: 'user-1' } },
          'notification-1',
          { action: 'cancel' },
        )

        expect((delegate.mock.instances[0] as any).submissionService).toBe(
          app.get(NotifySubmissionService),
        )
      } finally {
        delegate.mockRestore()
      }
    })

    describe('cancel and reschedule', () => {
      const cancelOrReschedule = (body: object, tenantId = 'tenant-1') =>
        (app.get(NotifySimpleController) as any).doCancelOrReschedule(
          tenantId,
          'user-1',
          'notification-1',
          body,
        )

      function queuedJob(state: string, tenantId = 'tenant-1') {
        return {
          id: 'notification-1',
          data: { notifyId: 'notification-1', tenantId, scheduledFor: '2026-11-01T12:00:00.000Z' },
          opts: { priority: 1 },
          getState: vi.fn().mockResolvedValue(state),
          remove: vi.fn().mockResolvedValue(undefined),
        }
      }

      beforeEach(() => {
        mockNotificationService.cancelOrRescheduleNotification.mockResolvedValue({
          id: 'notification-1',
        })
      })

      it('removes a cancelled send’s ingestion job, found by its id', async () => {
        const job = queuedJob('delayed')
        mockIngestionQueue.getJob.mockResolvedValue(job)

        await cancelOrReschedule({ action: 'cancel' })

        expect(mockIngestionQueue.getJob).toHaveBeenCalledWith('notification-1')
        expect(job.remove).toHaveBeenCalled()
      })

      it('removes a cancelled send’s job that is waiting with a priority', async () => {
        const job = queuedJob('prioritized')
        mockIngestionQueue.getJob.mockResolvedValue(job)

        await cancelOrReschedule({ action: 'cancel' })

        expect(job.remove).toHaveBeenCalled()
      })

      it('re-queues a rescheduled send under the same id, due at the new time', async () => {
        const job = queuedJob('delayed')
        mockIngestionQueue.getJob.mockResolvedValue(job)
        const sendAt = new Date(Date.now() + 2 * 60 * 60_000)

        await cancelOrReschedule({ scheduledTime: sendAt.toISOString() })

        expect(job.remove).toHaveBeenCalled()
        const [name, data, options] = mockIngestionQueue.add.mock.calls[0]
        expect(name).toBe('notification-ingestion')
        // Ingestion delays the delivery jobs until scheduledFor, so it moves with the job.
        expect(data).toMatchObject({
          notifyId: 'notification-1',
          scheduledFor: sendAt.toISOString(),
        })
        // A high-priority send stays high priority.
        expect(options).toMatchObject({ jobId: 'notification-1', attempts: 3, priority: 1 })
        expect(options.delay).toBeGreaterThan(119 * 60_000)
        expect(options.delay).toBeLessThanOrEqual(120 * 60_000)
      })

      it('gives a rescheduled job queued before priorities the default for its send', async () => {
        const job = { ...queuedJob('delayed'), opts: {} }
        job.data = { ...job.data, mailMerge: true } as typeof job.data
        mockIngestionQueue.getJob.mockResolvedValue(job)

        await cancelOrReschedule({ scheduledTime: new Date(Date.now() + 60_000).toISOString() })

        // Priority lanes are on in this suite, so a merge is low priority.
        const [, , options] = mockIngestionQueue.add.mock.calls[0]
        expect(options).toMatchObject({ priority: 15 })
        expect(mockFeatureFlagService.isEnabled).toHaveBeenCalledWith(
          'notification_priority',
          'tenant-1',
        )
      })

      it.each(['active', 'completed'])('leaves a job that is already %s alone', async (state) => {
        const job = queuedJob(state)
        mockIngestionQueue.getJob.mockResolvedValue(job)

        await cancelOrReschedule({ action: 'cancel' })

        expect(job.remove).not.toHaveBeenCalled()
      })

      it('never touches another tenant’s job', async () => {
        const job = queuedJob('delayed', 'tenant-2')
        mockIngestionQueue.getJob.mockResolvedValue(job)

        await cancelOrReschedule({ scheduledTime: new Date(Date.now() + 60_000).toISOString() })

        expect(job.remove).not.toHaveBeenCalled()
        expect(mockIngestionQueue.add).not.toHaveBeenCalled()
      })

      it('still returns the updated request when there is no job to change', async () => {
        mockIngestionQueue.getJob.mockResolvedValue(undefined)

        await expect(cancelOrReschedule({ action: 'cancel' })).resolves.toEqual({
          id: 'notification-1',
        })
      })
    })

    describe('accepted usage limit-alert wiring', () => {
      const dayPeriodStart = new Date('2026-07-29T00:00:00.000Z')
      const yearPeriodStart = new Date('2026-04-01T00:00:00.000Z')
      const standardBody = {
        email: {
          recipients: { to: ['test@example.com'] },
          content: { subject: 'Test', body: 'Hello' },
        },
      }

      it('forwards exact standard-send usage results and the tenant ID', async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([
          {
            periodTypeCode: UsagePeriodType.DAY,
            periodStart: dayPeriodStart,
            sentCount: 81,
          },
          {
            periodTypeCode: UsagePeriodType.YEAR,
            periodStart: yearPeriodStart,
            sentCount: 901,
          },
        ])

        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(standardBody)
          .expect(202)

        expect(response.body.status).toBe('accepted')
        expect(mockLimitAlertNotificationService.processAcceptedUsage).toHaveBeenCalledWith({
          tenantId: 'test-tenant-id',
          usageResults: [
            {
              channelCode: 'EMAIL',
              periodTypeCode: UsagePeriodType.DAY,
              periodStart: dayPeriodStart,
              sentCount: 81,
            },
            {
              channelCode: 'EMAIL',
              periodTypeCode: UsagePeriodType.YEAR,
              periodStart: yearPeriodStart,
              sentCount: 901,
            },
          ],
        })
      })

      it('forwards exact email-merge usage results', async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([
          {
            periodTypeCode: UsagePeriodType.DAY,
            periodStart: dayPeriodStart,
            sentCount: 102,
          },
        ])

        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple/email')
          .send({
            content: { templateId: '12345678-1234-4234-8234-123456789012' },
            recipients: {
              mergeArray: [['to'], ['alice@example.com'], ['bob@example.com']],
            },
          })
          .expect(202)

        expect(response.body.status).toBe('accepted')
        expect(mockLimitAlertNotificationService.processAcceptedUsage).toHaveBeenCalledWith({
          tenantId: 'test-tenant-id',
          usageResults: [
            {
              channelCode: 'EMAIL',
              periodTypeCode: UsagePeriodType.DAY,
              periodStart: dayPeriodStart,
              sentCount: 102,
            },
          ],
        })
      })

      describe('SMS segment billing', () => {
        const smsBody = {
          sms: {
            recipients: { to: ['+12505550123', '+12505550124'] },
            content: { body: 'Hello' },
          },
        }

        it('bills each recipient for every segment of a multi-segment SMS', async () => {
          mockSmsSegmentService.countSegmentsPerRecipient.mockResolvedValue(3)

          await request(app.getHttpServer()).post('/api/v1/notifysimple').send(smsBody).expect(202)

          // 2 recipients x 3 segments = 6 billable messages, enforced and recorded.
          expect(mockTenantUsageService.assertWithinLimits).toHaveBeenCalledWith('test-tenant-id', [
            { channel: NotificationChannel.EMAIL, count: 0 },
            {
              channel: NotificationChannel.SMS,
              count: 6,
              // Explains the 429 a caller would otherwise find baffling.
              countExplanation: expect.stringContaining('2 recipient(s) x 3 segments'),
            },
          ])
          expect(mockTenantUsageService.recordUsage).toHaveBeenCalledWith(
            'test-tenant-id',
            NotificationChannel.SMS,
            6,
          )
        })

        it('bills a single segment when segment counting fails', async () => {
          mockSmsSegmentService.countSegmentsPerRecipient.mockRejectedValue(
            new Error('render blew up'),
          )

          await request(app.getHttpServer()).post('/api/v1/notifysimple').send(smsBody).expect(202)

          expect(mockTenantUsageService.recordUsage).toHaveBeenCalledWith(
            'test-tenant-id',
            NotificationChannel.SMS,
            2,
          )
        })

        it('does not count segments for a request with no SMS recipients', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send(standardBody)
            .expect(202)

          expect(mockSmsSegmentService.countSegmentsPerRecipient).not.toHaveBeenCalled()
        })
      })

      it('does not process alerts when recorded usage is empty', async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([])

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(standardBody)
          .expect(202)

        expect(mockLimitAlertNotificationService.processAcceptedUsage).not.toHaveBeenCalled()
      })

      it('counts usage and processes alerts against the tenant when there is no API key', async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([
          { periodTypeCode: UsagePeriodType.DAY, periodStart: dayPeriodStart, sentCount: 7 },
        ])

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(standardBody)
          .expect(202)

        expect(mockTenantUsageService.assertWithinLimits).toHaveBeenCalledWith(
          'test-tenant-id',
          expect.any(Array),
        )
        expect(mockTenantUsageService.recordUsage).toHaveBeenCalledWith(
          'test-tenant-id',
          NotificationChannel.EMAIL,
          1,
        )
        expect(mockLimitAlertNotificationService.processAcceptedUsage).toHaveBeenCalledWith(
          expect.objectContaining({ tenantId: 'test-tenant-id' }),
        )
      })

      it('does not fail the original response when orchestration rejects', async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([
          {
            periodTypeCode: UsagePeriodType.DAY,
            periodStart: dayPeriodStart,
            sentCount: 85,
          },
        ])
        mockLimitAlertNotificationService.processAcceptedUsage.mockRejectedValue(
          new Error('alert orchestration failed'),
        )

        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(standardBody)
          .expect(202)

        expect(response.body.status).toBe('accepted')
      })

      it('does not fail when the optional orchestration service is unavailable', async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([
          {
            periodTypeCode: UsagePeriodType.DAY,
            periodStart: dayPeriodStart,
            sentCount: 85,
          },
        ])
        const submission = app.get(NotifySubmissionService) as any
        const provider = submission.limitAlertNotificationService
        submission.limitAlertNotificationService = undefined

        try {
          const response = await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send(standardBody)
            .expect(202)
          expect(response.body.status).toBe('accepted')
        } finally {
          submission.limitAlertNotificationService = provider
        }
      })

      it('processes a successful channel when another usage write fails', async () => {
        mockTenantUsageService.recordUsage.mockImplementation((_tenantId, channel) => {
          if (channel === NotificationChannel.EMAIL) {
            return Promise.reject(new Error('email usage write failed'))
          }
          return Promise.resolve([
            {
              periodTypeCode: UsagePeriodType.DAY,
              periodStart: dayPeriodStart,
              sentCount: 44,
            },
          ])
        })

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            ...standardBody,
            sms: {
              recipients: { to: ['+12505550123'] },
              content: { body: 'Hello' },
            },
          })
          .expect(202)

        expect(mockLimitAlertNotificationService.processAcceptedUsage).toHaveBeenCalledWith({
          tenantId: 'test-tenant-id',
          usageResults: [
            {
              channelCode: 'SMS',
              periodTypeCode: UsagePeriodType.DAY,
              periodStart: dayPeriodStart,
              sentCount: 44,
            },
          ],
        })
      })
    })

    describe('deduplication', () => {
      const CLAIMED_ID = '0b7c6f1e-2d4a-4c8e-9f10-3a5b7c9d1e2f'
      const ORIGINAL_ID = '6f1e0b7c-4a2d-4e8c-8f10-9d1e2f3a5b7c'
      const originalCreatedAt = '2026-09-25T10:00:00.000Z'
      const body = {
        email: {
          recipients: { to: ['test@example.com'] },
          content: { subject: 'Test', body: 'Hello' },
        },
      }
      const mergeBody = {
        content: { templateId: '12345678-1234-4234-8234-123456789012' },
        recipients: { mergeArray: [['to'], ['alice@example.com'], ['bob@example.com']] },
      }
      const original = {
        notifyId: ORIGINAL_ID,
        status: 'completed',
        channels: ['email'],
        createdAt: new Date(originalCreatedAt),
      }
      const release = vi.fn().mockResolvedValue(undefined)

      beforeEach(() => {
        mockNotificationDedupService.enabled = true
        mockNotificationDedupService.claim.mockResolvedValue({
          kind: 'proceed',
          notifyId: CLAIMED_ID,
          release,
        })
        mockNotificationService.create.mockImplementation(async (dto: { id?: string }) => ({
          id: dto.id ?? 'db-generated-id',
        }))
      })

      const expectNothingAccepted = () => {
        expect(mockNotificationService.create).not.toHaveBeenCalled()
        expect(mockTenantUsageService.recordUsage).not.toHaveBeenCalled()
        expect(mockIngestionQueue.add).not.toHaveBeenCalled()
      }

      it('creates the row with the claimed notifyId', async () => {
        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(body)
          .expect(202)

        expect(mockNotificationDedupService.claim).toHaveBeenCalledWith(
          'test-tenant-id',
          'fingerprint-1',
        )
        expect(mockNotificationService.create).toHaveBeenCalledWith(
          expect.objectContaining({ id: CLAIMED_ID }),
        )
        expect(response.body.notifyId).toBe(CLAIMED_ID)
        expect(response.body.duplicate).toBeUndefined()
      })

      it('answers a known duplicate with the original before uploading or counting anything', async () => {
        mockNotificationDedupService.findDuplicate.mockResolvedValue(original)

        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(body)
          .expect(202)

        expect(response.body).toMatchObject({
          notifyId: ORIGINAL_ID,
          status: 'completed',
          channels: ['email'],
          createdAt: originalCreatedAt,
          duplicate: true,
        })
        expect(mockAttachmentProcessingService.processAttachments).not.toHaveBeenCalled()
        expect(mockTenantUsageService.assertWithinLimits).not.toHaveBeenCalled()
        expect(mockNotificationDedupService.claim).not.toHaveBeenCalled()
        expectNothingAccepted()
      })

      it('answers a duplicate that won the claim race with the original', async () => {
        mockNotificationDedupService.claim.mockResolvedValue({ kind: 'duplicate', original })

        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send(body)
          .expect(202)

        expect(response.body.notifyId).toBe(ORIGINAL_ID)
        expect(response.body.duplicate).toBe(true)
        expectNothingAccepted()
      })

      it('claims only after the limit check, so a rejected send holds no claim', async () => {
        mockTenantUsageService.assertWithinLimits.mockRejectedValueOnce(
          new BadRequestException('over limit'),
        )

        await request(app.getHttpServer()).post('/api/v1/notifysimple').send(body).expect(400)

        expect(mockNotificationDedupService.claim).not.toHaveBeenCalled()
      })

      it('releases the claim when the row cannot be created', async () => {
        mockNotificationService.create.mockRejectedValueOnce(new Error('database down'))

        await request(app.getHttpServer()).post('/api/v1/notifysimple').send(body).expect(500)

        expect(release).toHaveBeenCalledTimes(1)
      })

      it('fingerprints the same shape whether the email is posted wrapped or bare', async () => {
        await request(app.getHttpServer()).post('/api/v1/notifysimple').send(body).expect(202)
        await request(app.getHttpServer())
          .post('/api/v1/notifysimple/email')
          .send(body.email)
          .expect(202)

        const [wrapped, bare] = mockNotificationDedupService.fingerprint.mock.calls.map(
          ([payload]) => JSON.parse(JSON.stringify(payload)),
        )
        expect(bare).toEqual(wrapped)
      })

      it('answers a duplicate mail merge before validating or rendering its rows', async () => {
        mockNotificationDedupService.findDuplicate.mockResolvedValue(original)

        const response = await request(app.getHttpServer())
          .post('/api/v1/notifysimple/email')
          .send(mergeBody)
          .expect(202)

        expect(response.body).toMatchObject({ notifyId: ORIGINAL_ID, duplicate: true })
        expect(mockNotificationService.validateMailMergeRules).not.toHaveBeenCalled()
        expectNothingAccepted()
      })

      it('creates a mail merge with the claimed notifyId and releases it on failure', async () => {
        const accepted = await request(app.getHttpServer())
          .post('/api/v1/notifysimple/email')
          .send(mergeBody)
          .expect(202)
        expect(accepted.body.notifyId).toBe(CLAIMED_ID)

        mockNotificationService.create.mockRejectedValueOnce(new Error('database down'))
        await request(app.getHttpServer())
          .post('/api/v1/notifysimple/email')
          .send(mergeBody)
          .expect(500)
        expect(release).toHaveBeenCalledTimes(1)
      })

      it('deduplicates frontend sends through the same path', async () => {
        mockNotificationDedupService.claim.mockResolvedValue({ kind: 'duplicate', original })

        const response = await request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(mergeBody)
          .expect(202)

        expect(response.body).toMatchObject({ notifyId: ORIGINAL_ID, duplicate: true })
        expectNothingAccepted()
      })

      describe('event sends', () => {
        const eventId = '12345678-1234-4234-8234-123456789012'
        const resolved = {
          email: {
            recipients: { to: ['test@example.com'] },
            content: { templateId: eventId },
          },
        }

        const resolvedSms = {
          sms: {
            recipients: { to: ['+12505550123'] },
            content: { templateId: eventId },
          },
        }

        /** What each test route needs in its body to get past validation. */
        const testRecipients: Record<string, object> = {
          event: {},
          'event/test/email': { to: ['test@example.com'] },
          'event/test/sms': { to: ['+12505550123'] },
        }

        beforeEach(() => {
          mockEventNotificationResolver.resolveEventId.mockResolvedValue(eventId)
          mockEventNotificationResolver.resolveSend.mockResolvedValue(resolved)
          mockEventNotificationResolver.resolveEmailTestSend.mockResolvedValue(resolved)
          mockEventNotificationResolver.resolveSmsTestSend.mockResolvedValue(resolvedSms)
          mockNotificationDedupService.findDuplicate.mockResolvedValue(original)
        })

        it.each([
          ['event', mockEventNotificationResolver.resolveSend],
          ['event/test/email', mockEventNotificationResolver.resolveEmailTestSend],
          ['event/test/sms', mockEventNotificationResolver.resolveSmsTestSend],
        ])('accepts a short name on %s', async (route, resolve) => {
          await request(app.getHttpServer())
            .post(`/api/v1/frontend/notifysimple/${route}`)
            .send({ notificationEventType: '  Permit-Approved  ', ...testRecipients[route] })
            .expect(202)
          expect(mockEventNotificationResolver.resolveEventId).toHaveBeenCalledWith(
            expect.any(String),
            'permit-approved',
          )
          expect(resolve.mock.calls[0][1]).toBe(eventId)
          if (route !== 'event') {
            expect(mockNotificationService.create).toHaveBeenCalledWith(
              expect.objectContaining({ eventId }),
            )
          }
        })

        it('sends an SMS test through the SMS test resolver only', async () => {
          const response = await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/sms')
            .send({ eventId, to: ['250 555 0123'], params: { name: 'Ada' } })
            .expect(202)

          expect(mockEventNotificationResolver.resolveSmsTestSend).toHaveBeenCalledWith(
            expect.any(String),
            eventId,
            { name: 'Ada' },
            { to: ['250 555 0123'] },
          )
          expect(mockEventNotificationResolver.resolveEmailTestSend).not.toHaveBeenCalled()
          expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
          expect(response.body.channels).toEqual(['sms'])
          // Repeated on purpose while the event is adjusted, like the email test.
          expect(mockNotificationDedupService.findDuplicate).not.toHaveBeenCalled()
        })

        it('passes SMS test merge rows to the SMS test resolver', async () => {
          const mergeArray = [
            ['to', 'name'],
            ['+12505550123', 'Ada'],
          ]
          mockEventNotificationResolver.resolveSmsTestSend.mockResolvedValue({
            sms: { recipients: { mergeArray }, content: { templateId: eventId } },
          })

          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/sms')
            .send({ eventId, mergeArray })
            .expect(202)

          expect(mockEventNotificationResolver.resolveSmsTestSend).toHaveBeenCalledWith(
            expect.any(String),
            eventId,
            undefined,
            { mergeArray },
          )
        })

        it.each([
          ['no numbers', {}, 'to'],
          ['an empty list', { to: [] }, 'to'],
          ['an invalid number', { to: ['not-a-phone'] }, 'to[0]'],
          ['an email address', { to: ['test@example.com'] }, 'to[0]'],
          [
            'too many numbers',
            { to: Array.from({ length: 6 }, (_, i) => `+1250555010${i}`) },
            'to',
          ],
          ['merge rows without a "to" column', { mergeArray: [['name'], ['Ada']] }, 'mergeArray'],
        ])('rejects an SMS test with %s', async (_case, recipients, field) => {
          const response = await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/sms')
            .send({ eventId, ...recipients })
            .expect(400)

          expect(Object.keys(response.body.fieldErrors ?? {})).toContain(field)
          expect(mockEventNotificationResolver.resolveSmsTestSend).not.toHaveBeenCalled()
        })

        it('no longer serves the old test route', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test')
            .send({ eventId, to: ['test@example.com'] })
            .expect(404)
        })

        it.each([
          {},
          { eventId, notificationEventType: 'permit-approved' },
          { eventId: 'invalid' },
          { notificationEventType: 'invalid name' },
        ])('rejects invalid event identifiers %j', async (body) => {
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event')
            .send(body)
            .expect(400)
          expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
        })

        it('sends every test, even one identical to an earlier send', async () => {
          const response = await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/email')
            .send({ eventId, to: ['test@example.com'] })
            .expect(202)

          expect(mockNotificationDedupService.findDuplicate).not.toHaveBeenCalled()
          expect(mockNotificationDedupService.claim).not.toHaveBeenCalled()
          expect(mockNotificationService.create).toHaveBeenCalled()
          expect(response.body.duplicate).toBeUndefined()
        })

        it('sends every merge test, even one identical to an earlier send', async () => {
          mockEventNotificationResolver.resolveEmailTestSend.mockResolvedValue({
            email: {
              content: { templateId: eventId },
              recipients: { mergeArray: [['to'], ['test@example.com']] },
            },
          })

          const response = await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/email')
            .send({
              notificationEventType: 'permit-approved',
              mergeArray: [['to'], ['test@example.com']],
            })
            .expect(202)

          expect(mockNotificationDedupService.findDuplicate).not.toHaveBeenCalled()
          expect(mockNotificationDedupService.claim).not.toHaveBeenCalled()
          expect(response.body.duplicate).toBeUndefined()
          expect(mockNotificationService.create).toHaveBeenCalledWith(
            expect.objectContaining({ eventId }),
          )
        })

        it('sends an event by short name through the API-key route, POST /api/v1/notifyevent', async () => {
          mockNotificationDedupService.findDuplicate.mockResolvedValue(null)

          const response = await request(app.getHttpServer())
            .post('/api/v1/notifyevent')
            .send({ notificationEventType: 'Permit-Approved', params: { firstName: 'Alice' } })
            .expect(202)

          expect(mockEventNotificationResolver.resolveEventId).toHaveBeenCalledWith(
            'test-tenant-id',
            'permit-approved',
          )
          expect(mockEventNotificationResolver.resolveSend.mock.calls[0][1]).toBe(eventId)
          expect(mockNotificationService.create).toHaveBeenCalledWith(
            expect.objectContaining({ eventId }),
          )
          expect(response.body.notifyId).toBeDefined()
        })

        it('accepts an event send that resolves to email and SMS as one notification', async () => {
          mockNotificationDedupService.findDuplicate.mockResolvedValue(null)
          mockEventNotificationResolver.resolveSend.mockResolvedValue({
            ...resolved,
            sms: { recipients: { to: ['+12505550123'] }, content: { templateId: eventId } },
          })

          const response = await request(app.getHttpServer())
            .post('/api/v1/notifyevent')
            .send({ notificationEventType: 'permit-approved' })
            .expect(202)

          expect(response.body.channels).toEqual(['email', 'sms'])
          expect(mockNotificationService.create).toHaveBeenCalledTimes(1)
          expect(mockNotificationService.create).toHaveBeenCalledWith(
            expect.objectContaining({ eventId }),
          )
        })

        it('passes overrides and augments on POST /api/v1/notifyevent to the resolver', async () => {
          mockNotificationDedupService.findDuplicate.mockResolvedValue(null)
          const overrides = {
            email: {
              recipients: { cc: ['override@example.com'] },
              content: { templateId: eventId },
              delayedSend: '2099-01-01T00:00:00Z',
            },
          }
          const augments = { email: { recipients: { bcc: ['extra@example.com'] } } }

          await request(app.getHttpServer())
            .post('/api/v1/notifyevent')
            .send({ notificationEventType: 'permit-approved', overrides, augments })
            .expect(202)

          expect(mockEventNotificationResolver.resolveSend.mock.calls[0][4]).toEqual({
            overrides,
            augments,
          })
        })

        it('passes SMS overrides and augments, and an empty override, to the resolver', async () => {
          mockNotificationDedupService.findDuplicate.mockResolvedValue(null)
          const overrides = {
            email: {},
            sms: {
              recipients: { to: ['+12505550123'] },
              content: { body: 'Hi {{firstName}}' },
              delayedSend: '2099-01-01T00:00:00Z',
            },
          }
          const augments = { sms: { recipients: { to: ['+16045550147'] } } }

          await request(app.getHttpServer())
            .post('/api/v1/notifyevent')
            .send({ notificationEventType: 'permit-approved', overrides, augments })
            .expect(202)

          expect(mockEventNotificationResolver.resolveSend.mock.calls[0][4]).toEqual({
            overrides,
            augments,
          })
        })

        it('passes channel params on POST /api/v1/notifyevent to the resolver', async () => {
          mockNotificationDedupService.findDuplicate.mockResolvedValue(null)
          const email = { params: { greeting: 'Dear' } }
          const sms = { params: { greeting: 'Hey' } }

          await request(app.getHttpServer())
            .post('/api/v1/notifyevent')
            .send({ notificationEventType: 'permit-approved', params: { a: 1 }, email, sms })
            .expect(202)

          expect(mockEventNotificationResolver.resolveSend.mock.calls[0][2]).toEqual({ a: 1 })
          expect(mockEventNotificationResolver.resolveSend.mock.calls[0][4]).toEqual({
            email,
            sms,
          })
        })

        it.each([
          [
            'sms augment without recipients',
            { augments: { sms: {} } },
            'augments.sms.recipients',
            'should not be null or undefined',
          ],
          [
            'invalid sms number',
            { overrides: { sms: { recipients: { to: ['not-a-number'] } } } },
            'overrides.sms.recipients.to[0]',
            'is not a valid phone number',
          ],
          [
            'sms override mergeArray',
            { overrides: { sms: { recipients: { mergeArray: [['to'], ['+12505550123']] } } } },
            'overrides.sms.recipients.mergeArray',
            'is not supported on event sends',
          ],
          [
            'sms augment mergeArray',
            { augments: { sms: { recipients: { mergeArray: [['to'], ['+12505550123']] } } } },
            'augments.sms.recipients.mergeArray',
            'is not supported on event sends',
          ],
          [
            'sms override attachments',
            { overrides: { sms: { attachments: [] } } },
            'overrides.sms.attachments',
            'are not supported on event sends',
          ],
          [
            'sms subject',
            { overrides: { sms: { content: { subject: 'Hi', body: 'Hi' } } } },
            'overrides.sms.content.property',
            'subject should not exist',
          ],
          [
            'sms templateId with inline body',
            { overrides: { sms: { content: { templateId: eventId, body: 'Hi' } } } },
            'overrides.sms.content.templateId',
            'cannot be combined',
          ],
          [
            'sms content that renders nothing',
            { overrides: { sms: { content: {} } } },
            'overrides.sms.content',
            'must provide a templateId or inline content',
          ],
          [
            'sms delayedSend in the past',
            { overrides: { sms: { delayedSend: '2000-01-01T00:00:00Z' } } },
            'overrides.sms.delayedSend',
            'future',
          ],
          [
            'override mergeArray',
            { overrides: { email: { recipients: { mergeArray: [['to'], ['a@example.com']] } } } },
            'overrides.email.recipients.mergeArray',
            'is not supported on event sends',
          ],
          [
            'augment mergeArray',
            { augments: { email: { recipients: { mergeArray: [['to'], ['a@example.com']] } } } },
            'augments.email.recipients.mergeArray',
            'is not supported on event sends',
          ],
          [
            'override params',
            { overrides: { email: { params: { firstName: 'Bob' } } } },
            'overrides.email.property',
            'params should not exist',
          ],
          [
            'email channel content',
            { email: { content: { templateId: eventId } } },
            'email.property',
            'content should not exist',
          ],
          [
            'sms channel recipients',
            { sms: { recipients: { to: ['+12505550123'] } } },
            'sms.property',
            'recipients should not exist',
          ],
          [
            'email params that are not an object',
            { email: { params: 'Dear' } },
            'email.params',
            'must be an object',
          ],
          [
            'override attachments',
            { overrides: { email: { attachments: [] } } },
            'overrides.email.attachments',
            'are not supported on event sends',
          ],
          [
            'invalid address',
            { overrides: { email: { recipients: { to: ['not-an-address'] } } } },
            'overrides.email.recipients.each',
            'value in to must be an email',
          ],
          [
            'templateId with inline content',
            { overrides: { email: { content: { templateId: eventId, body: 'Hi' } } } },
            'overrides.email.content.templateId',
            'cannot be combined',
          ],
          [
            'content that renders nothing',
            { overrides: { email: { content: {} } } },
            'overrides.email.content',
            'must provide a templateId or inline content',
          ],
          [
            'augment without recipients',
            { augments: { email: {} } },
            'augments.email.recipients',
            'should not be null or undefined',
          ],
          [
            'delayedSend in the past',
            { overrides: { email: { delayedSend: '2000-01-01T00:00:00Z' } } },
            'overrides.email.delayedSend',
            'future',
          ],
        ])('rejects an API-key event send with %s', async (_case, adjustments, field, message) => {
          const response = await request(app.getHttpServer())
            .post('/api/v1/notifyevent')
            .send({ notificationEventType: 'permit-approved', ...adjustments })
            .expect(400)

          expect(String(response.body.fieldErrors?.[field])).toContain(message)
          expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
        })

        it('does not accept overrides on the frontend full send', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event')
            .send({ eventId, overrides: { email: { delayedSend: '2099-01-01T00:00:00Z' } } })
            .expect(400)
          expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
        })

        it.each([
          { params: { firstName: 'Alice' } },
          { eventId },
          { eventId, notificationEventType: 'permit-approved' },
          { notificationEventType: 'invalid name' },
        ])('rejects an API-key event send without a valid short name %j', async (body) => {
          await request(app.getHttpServer()).post('/api/v1/notifyevent').send(body).expect(400)

          expect(mockEventNotificationResolver.resolveEventId).not.toHaveBeenCalled()
          expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
        })

        it('still deduplicates a full event send', async () => {
          const response = await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event')
            .send({ eventId })
            .expect(202)

          expect(response.body).toMatchObject({ notifyId: ORIGINAL_ID, duplicate: true })
          expectNothingAccepted()
        })

        it('persists the resolved UUID for a full short-name send', async () => {
          mockNotificationDedupService.enabled = false
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event')
            .send({ notificationEventType: 'permit-approved' })
            .expect(202)
          expect(mockNotificationService.create).toHaveBeenCalledWith(
            expect.objectContaining({ eventId }),
          )
        })

        it.each(['event', 'event/test/email', 'event/test/sms'])(
          'returns 404 for an unavailable short name on %s',
          async (route) => {
            mockEventNotificationResolver.resolveEventId.mockRejectedValueOnce(
              new HttpException('Event not found', HttpStatus.NOT_FOUND),
            )
            await request(app.getHttpServer())
              .post(`/api/v1/frontend/notifysimple/${route}`)
              .send({ notificationEventType: 'unavailable', ...testRecipients[route] })
              .expect(404)
            expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
            expect(mockEventNotificationResolver.resolveEmailTestSend).not.toHaveBeenCalled()
            expect(mockEventNotificationResolver.resolveSmsTestSend).not.toHaveBeenCalled()
            expect(mockNotificationService.create).not.toHaveBeenCalled()
          },
        )

        it.each([
          [undefined, 10],
          ['high', 5],
        ])('queues a full event send asking for priority %s at %d', async (priority, expected) => {
          mockNotificationDedupService.findDuplicate.mockResolvedValue(null)

          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event')
            .send({ eventId, priority })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.any(Object),
              expect.objectContaining({ priority: expected }),
            )
          })
        })

        it('queues a test send at the priority it asks for', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/email')
            .send({ eventId, to: ['test@example.com'], priority: 'high' })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.any(Object),
              expect.objectContaining({ priority: 5 }),
            )
          })
        })

        it('queues a test send asking for high at normal priority when the flag is off', async () => {
          mockFeatureFlagService.isEnabled.mockResolvedValue(false)

          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event/test/email')
            .send({ eventId, to: ['test@example.com'], priority: 'high' })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.any(Object),
              expect.objectContaining({ priority: 10 }),
            )
          })
        })

        it('rejects an unknown priority on an event send', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple/event')
            .send({ eventId, priority: 'urgent' })
            .expect(400)

          expect(mockEventNotificationResolver.resolveSend).not.toHaveBeenCalled()
        })
      })
    })

    describe('POST /api/v1/notifysimple', () => {
      it('returns a 400 identifying an unresolvable SMS recipient index and value', async () => {
        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            sms: {
              recipients: { to: ['+12505550123', '12345', '+12505550124'] },
              content: { body: 'Hello' },
            },
          })
          .expect(400)
          .expect((res) => {
            expect(res.body).toEqual({
              statusCode: 400,
              message: 'Validation failed',
              errors: ["'12345' is not a valid phone number"],
              fieldErrors: {
                'sms.recipients.to[1]': "'12345' is not a valid phone number",
              },
            })
          })

        expect(mockNotificationService.create).not.toHaveBeenCalled()
        expect(mockIngestionQueue.add).not.toHaveBeenCalled()
      })

      it('accepts a normalizable SMS recipient for downstream ingestion normalization', async () => {
        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            sms: {
              recipients: { to: ['250-555-1234'] },
              content: { body: 'Hello' },
            },
          })
          .expect(202)

        await vi.waitFor(() => {
          expect(mockIngestionQueue.add).toHaveBeenCalledWith(
            'notification-ingestion',
            expect.objectContaining({
              request: expect.objectContaining({
                sms: expect.objectContaining({
                  recipients: { to: ['250-555-1234'] },
                }),
              }),
            }),
            expect.any(Object),
          )
        })
      })

      describe('priority', () => {
        const emailSend = {
          email: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Hello' },
          },
        }

        it('queues a simple send at normal priority by default', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send(emailSend)
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.any(Object),
              expect.objectContaining({ priority: 10 }),
            )
          })
        })

        it('queues a send at the priority it asks for', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send({ ...emailSend, priority: 'high' })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.any(Object),
              expect.objectContaining({ priority: 5 }),
            )
          })
        })

        it('queues a merge at low priority by default', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({
              content: { templateId: '12345678-1234-4234-8234-123456789012' },
              recipients: { mergeArray: [['to'], ['alice@example.com']] },
            })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.objectContaining({ mailMerge: true }),
              expect.objectContaining({ priority: 15 }),
            )
          })
        })

        it('queues an email-only send at the priority its body asks for', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({ ...emailSend.email, priority: 'high' })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.any(Object),
              expect.objectContaining({ priority: 5 }),
            )
          })
        })

        it('queues a frontend merge at the priority it asks for', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/frontend/notifysimple')
            .send({
              content: { templateId: '12345678-1234-4234-8234-123456789012' },
              recipients: { mergeArray: [['to'], ['alice@example.com']] },
              priority: 'high',
            })
            .expect(202)

          await vi.waitFor(() => {
            expect(mockIngestionQueue.add).toHaveBeenCalledWith(
              'notification-ingestion',
              expect.objectContaining({ mailMerge: true }),
              expect.objectContaining({ priority: 5 }),
            )
          })
        })

        it('rejects an unknown priority on an email-only body', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({ ...emailSend.email, priority: 'urgent' })
            .expect(400)

          expect(mockIngestionQueue.add).not.toHaveBeenCalled()
        })

        it('rejects an unknown priority', async () => {
          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send({ ...emailSend, priority: 'urgent' })
            .expect(400)

          expect(mockIngestionQueue.add).not.toHaveBeenCalled()
        })

        describe('with the notification_priority flag off', () => {
          beforeEach(() => {
            mockFeatureFlagService.isEnabled.mockResolvedValue(false)
          })

          const expectQueuedAt = async (priority: number) => {
            await vi.waitFor(() => {
              expect(mockIngestionQueue.add).toHaveBeenCalledWith(
                'notification-ingestion',
                expect.any(Object),
                expect.objectContaining({ priority }),
              )
            })
          }

          it('checks the flag for the sending tenant', async () => {
            await request(app.getHttpServer())
              .post('/api/v1/notifysimple')
              .send({ ...emailSend, priority: 'high' })
              .expect(202)

            expect(mockFeatureFlagService.isEnabled).toHaveBeenCalledWith(
              'notification_priority',
              'test-tenant-id',
            )
          })

          it('queues a send asking for high at normal priority', async () => {
            await request(app.getHttpServer())
              .post('/api/v1/notifysimple')
              .send({ ...emailSend, priority: 'high' })
              .expect(202)

            await expectQueuedAt(10)
          })

          it('stores the request without its priority, so the reconciler cannot restore it', async () => {
            await request(app.getHttpServer())
              .post('/api/v1/notifysimple/email')
              .send({ ...emailSend.email, priority: 'high' })
              .expect(202)

            const { payload } = mockNotificationService.create.mock.calls[0][0]
            expect(payload).not.toHaveProperty('priority')
            expect(payload.email).not.toHaveProperty('priority')
          })

          it('queues an email-only send asking for high at normal priority', async () => {
            await request(app.getHttpServer())
              .post('/api/v1/notifysimple/email')
              .send({ ...emailSend.email, priority: 'high' })
              .expect(202)

            await expectQueuedAt(10)
          })

          it('queues a merge at normal priority, not behind single sends', async () => {
            await request(app.getHttpServer())
              .post('/api/v1/frontend/notifysimple')
              .send({
                content: { templateId: '12345678-1234-4234-8234-123456789012' },
                recipients: { mergeArray: [['to'], ['alice@example.com']] },
                priority: 'high',
              })
              .expect(202)

            await expectQueuedAt(10)
          })

          it('still rejects an unknown priority', async () => {
            await request(app.getHttpServer())
              .post('/api/v1/notifysimple')
              .send({ ...emailSend, priority: 'urgent' })
              .expect(400)

            expect(mockIngestionQueue.add).not.toHaveBeenCalled()
          })
        })
      })

      it('should return 201 status with a valid email payload', async () => {
        mockEmailAdapter.send.mockResolvedValue({
          messageId: 'ches-123456',
        })

        return request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
            },
          })
          .expect(202)
          .expect((res) => {
            expect(res.body.notifyId).toBeDefined()
            expect(res.body.status).toBeDefined()
            expect(res.body.message).toBeDefined()
          })
      })

      // An empty body fails DTO validation now that ValidateTemplateOrContent actually runs, so it
      // is rejected at the pipe with a 400 rather than reaching the business-rule check. 400 for a
      // malformed request and 422 for a business-rule failure is the split ValidationExceptionFilter
      // already assumes.
      it('should return 400 when no channel is provided', async () => {
        return request(app.getHttpServer()).post('/api/v1/notifysimple').send({}).expect(400)
      })

      it('should return 422 when a well-formed request fails a business rule', async () => {
        mockNotificationService.validateBusinessRules.mockResolvedValueOnce([
          'At least one recipient is required (email, SMS, or msgApp)',
        ])
        return request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
            },
          })
          .expect(422)
      })

      it('should return 202 with status "accepted" for immediate send', async () => {
        return request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
            },
          })
          .expect(202)
          .expect((res) => {
            expect(res.body.status).toBe('accepted')
            expect(res.body.message).toContain('Notification accepted')
          })
      })

      it('should return 202 with status "scheduled" when delayedSend is provided', async () => {
        const futureDate = new Date(Date.now() + 3600000).toISOString() // 1 hour from now (ISO format with Z)
        return request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              delayedSend: futureDate,
            },
          })
          .expect(202)
          .expect((res) => {
            expect(res.body.status).toBe('scheduled')
            expect(res.body.message).toContain('Notification scheduled for delivery')
          })
      })

      // A past delayedSend used to be accepted and sent immediately, because the delay is computed
      // as Math.max(0, when - now). Scheduling into the past is never what a caller meant, so it is
      // rejected now.
      it('should return 400 for a delayedSend in the past', async () => {
        const pastDate = new Date(Date.now() - 3600000).toISOString()
        return request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              delayedSend: pastDate,
            },
          })
          .expect(400)
      })

      it('should return 400 and not persist when attachment validation fails', async () => {
        mockAttachmentValidationService.validateAttachments.mockRejectedValueOnce(
          new BadRequestException('Invalid attachment'),
        )

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              attachments: [
                {
                  filename: '../bad.txt',
                  mimeType: 'text/plain',
                  content: 'SGVsbG8=',
                },
              ],
            },
          })
          .expect(400)

        expect(mockNotificationService.create).not.toHaveBeenCalled()
        expect(mockNotificationService.validateBusinessRules).not.toHaveBeenCalled()
        expect(mockAttachmentProcessingService.processAttachments).not.toHaveBeenCalled()
      })

      it('should return 400 and not create or queue when template params are invalid', async () => {
        const templateId = '12345678-1234-4234-8234-123456789012'
        mockNotificationService.validateBusinessRules.mockRejectedValueOnce(
          new BadRequestException(
            `Missing personalisation for template ID ${templateId}: firstName`,
          ),
        )

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { templateId },
            },
            params: {},
          })
          .expect(400)
          .expect((res) => {
            expect(res.body.statusCode).toBe(400)
            expect(res.body.message).toBe(
              `Missing personalisation for template ID ${templateId}: firstName`,
            )
          })

        expect(mockNotificationService.create).not.toHaveBeenCalled()
        expect(mockIngestionQueue.add).not.toHaveBeenCalled()
      })

      it('hands the email shorthand params to validation under the channel, not top level', async () => {
        // /notifysimple/email posts a bare channel, which the submission service wraps as { email: body }.
        // Everything the caller sent lands under email — so validateBusinessRules sees no
        // top-level params and must read the channel's own params to resolve placeholders.
        const templateId = '12345678-1234-4234-8234-123456789012'

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple/email')
          .send({
            recipients: { to: ['test@example.com'] },
            content: { templateId },
            params: { firstName: 'Alice' },
          })
          .expect(202)

        const [, validatedPayload] =
          mockNotificationService.validateBusinessRules.mock.calls.at(-1)!
        expect(validatedPayload.params).toBeUndefined()
        expect(validatedPayload.email.params).toEqual({ firstName: 'Alice' })
      })

      it('should return a clear DTO error when attachment content is missing', async () => {
        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              attachments: [
                {
                  filename: 'hello.txt',
                  mimeType: 'text/plain',
                },
              ],
            },
          })
          .expect(400)
          .expect((res) => {
            expect(res.body).toEqual({
              statusCode: 400,
              message: 'Validation failed',
              errors: ['Attachment content is required and must be a base64-encoded string.'],
              fieldErrors: {
                'email.attachments.0.content':
                  'Attachment content is required and must be a base64-encoded string.',
              },
            })
          })

        expect(mockAttachmentValidationService.validateAttachments).not.toHaveBeenCalled()
        expect(mockNotificationService.create).not.toHaveBeenCalled()
      })

      it("should map the legacy attachment 'data' field to a clearer validation error", async () => {
        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              attachments: [
                {
                  filename: 'hello.txt',
                  mimeType: 'text/plain',
                  data: 'SGVsbG8=',
                },
              ],
            },
          })
          .expect(400)
          .expect((res) => {
            expect(res.body).toEqual({
              statusCode: 400,
              message: 'Validation failed',
              errors: [
                "The attachment field 'data' is not supported. Use 'content' instead.",
                'Attachment content is required and must be a base64-encoded string.',
              ],
              fieldErrors: {
                'email.attachments.0.data':
                  "The attachment field 'data' is not supported. Use 'content' instead.",
                'email.attachments.0.content':
                  'Attachment content is required and must be a base64-encoded string.',
              },
            })
          })

        expect(mockAttachmentValidationService.validateAttachments).not.toHaveBeenCalled()
        expect(mockNotificationService.create).not.toHaveBeenCalled()
      })

      describe('recipient safelist enforcement (non-production environments)', () => {
        const standardBody = {
          email: {
            recipients: { to: ['stranger@example.com'] },
            content: { subject: 'Test', body: 'Hello' },
          },
        }

        it('rejects a send to a non-safelisted recipient with 400 and persists nothing', async () => {
          mockSafelistService.findBlocked.mockResolvedValue(['stranger@example.com'])

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send(standardBody)
            .expect(400)
            .expect((res) => {
              expect(JSON.stringify(res.body)).toContain('stranger@example.com')
              expect(JSON.stringify(res.body)).toContain('safelist')
            })

          expect(mockNotificationService.create).not.toHaveBeenCalled()
          expect(mockTenantUsageService.recordUsage).not.toHaveBeenCalled()
          expect(mockIngestionQueue.add).not.toHaveBeenCalled()
        })

        it('checks cc and bcc, not just to', async () => {
          mockSafelistService.findBlocked.mockResolvedValue([])

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send({
              email: {
                recipients: {
                  to: ['allowed@gov.bc.ca'],
                  cc: ['cc@example.com'],
                  bcc: ['bcc@example.com'],
                },
                content: { subject: 'Test', body: 'Hello' },
              },
            })
            .expect(202)

          expect(mockSafelistService.findBlocked).toHaveBeenCalledWith(
            expect.any(String),
            expect.arrayContaining([
              { address: 'allowed@gov.bc.ca', channel: 'EMAIL' },
              { address: 'cc@example.com', channel: 'EMAIL' },
              { address: 'bcc@example.com', channel: 'EMAIL' },
            ]),
          )
        })

        it('accepts the send when every recipient is safelisted', async () => {
          mockSafelistService.findBlocked.mockResolvedValue([])

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple')
            .send(standardBody)
            .expect(202)

          expect(mockNotificationService.create).toHaveBeenCalled()
        })

        it('drops blocked recipients from a mail merge and records them as blocked', async () => {
          mockSafelistService.findBlocked.mockResolvedValue(['bob@example.com'])

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({
              content: { templateId: '12345678-1234-4234-8234-123456789012' },
              recipients: {
                mergeArray: [['to'], ['alice@example.com'], ['bob@example.com']],
              },
            })
            .expect(202)
            .expect((res) => {
              expect(res.body.message).toContain('1 recipient(s)')
              expect(res.body.blockedRecipientCount).toBe(1)
            })

          expect(mockNotificationRequestDetailService.createBlocked).toHaveBeenCalledWith(
            'mock-notification-id',
            [{ address: 'bob@example.com', channel: 'EMAIL' }],
            expect.stringContaining('safelist'),
            expect.any(String),
          )
        })

        it('records a repeated blocked address once', async () => {
          // findBlocked echoes one entry per candidate, so a merge listing the same address on
          // two rows reports it twice; only one detail row may be written for it.
          mockSafelistService.findBlocked.mockResolvedValue(['bob@example.com', 'bob@example.com'])
          mockNotificationService.parseMailMergeRecipients.mockReturnValue(
            ['alice@example.com', 'bob@example.com', 'bob@example.com'].map((address) => ({
              address,
              params: {},
            })),
          )

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({
              content: { templateId: '12345678-1234-4234-8234-123456789012' },
              recipients: {
                mergeArray: [
                  ['to'],
                  ['alice@example.com'],
                  ['bob@example.com'],
                  ['bob@example.com'],
                ],
              },
            })
            .expect(202)
            .expect((res) => expect(res.body.blockedRecipientCount).toBe(1))

          expect(mockNotificationRequestDetailService.createBlocked).toHaveBeenCalledWith(
            'mock-notification-id',
            [{ address: 'bob@example.com', channel: 'EMAIL' }],
            expect.stringContaining('safelist'),
            expect.any(String),
          )
        })

        it('rejects a mail merge whose every recipient is blocked', async () => {
          mockSafelistService.findBlocked.mockResolvedValue([
            'alice@example.com',
            'bob@example.com',
          ])

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({
              content: { templateId: '12345678-1234-4234-8234-123456789012' },
              recipients: {
                mergeArray: [['to'], ['alice@example.com'], ['bob@example.com']],
              },
            })
            .expect(400)

          expect(mockNotificationService.create).not.toHaveBeenCalled()
        })
      })

      describe('POST /api/v1/notifysimple/sms (mail-merge)', () => {
        it.each(['', '?preview=false'])(
          'keeps ordinary SMS sends unchanged with query %s',
          async (query) => {
            const body = {
              sms: { recipients: { to: ['250 555 0123'] }, content: { body: 'Hello' } },
            }
            await request(app.getHttpServer())
              .post(`/api/v1/notifysimple/sms${query}`)
              .send(body)
              .expect(202)
              .expect((res) => {
                expect(res.body.notifyId).toBeDefined()
                expect(res.body.status).toBe('accepted')
                expect(res.body.channels).toEqual(['sms'])
                expect(res.body.sms).toBeUndefined()
              })
            expect(mockNotificationService.create).toHaveBeenCalled()
            expect(mockIngestionQueue.add).toHaveBeenCalled()
            expect(mockNotificationService.validateBusinessRules).toHaveBeenCalled()
          },
        )

        // An SMS merge is a full NotifySimpleRequest whose sms.recipients use mergeArray.
        const validSmsMerge = {
          sms: {
            content: { templateId: '12345678-1234-4234-8234-123456789012' },
            recipients: {
              mergeArray: [
                ['to', 'firstName'],
                ['+12505550123', 'Alice'],
                ['+16045550147', 'Bob'],
              ],
            },
          },
        }

        it('should accept an SMS merge and report the recipient count', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/sms')
            .send(validSmsMerge)
            .expect(202)
            .expect((res) => {
              expect(res.body.notifyId).toBeDefined()
              expect(res.body.status).toBe('accepted')
              expect(res.body.channels).toEqual(['sms'])
              expect(res.body.recipientCount).toBe(2)
              expect(res.body.message).toContain('SMS merge send accepted with 2 recipient(s)')
            })
        })

        it('should bill each recipient on its own body rather than assuming a uniform one', async () => {
          // Rows spanning 3 and 1 segments; the per-row sum is covered in sms-segment.service.spec.
          mockSmsSegmentService.countMergeSegments.mockResolvedValue(4)

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/sms')
            .send(validSmsMerge)
            .expect(202)
            .expect((res) => {
              expect(res.body.recipientCount).toBe(2)
              expect(res.body.billableMessageCount).toBe(4)
            })
          // Each row's own params, so each recipient's body is rendered separately.
          expect(mockSmsSegmentService.countMergeSegments).toHaveBeenCalledWith(
            'test-tenant-id',
            expect.anything(),
            [{}, {}],
          )
        })

        it('should enforce limits on segments, not on recipients', async () => {
          mockSmsSegmentService.countMergeSegments.mockResolvedValue(8)

          await request(app.getHttpServer())
            .post('/api/v1/notifysimple/sms')
            .send(validSmsMerge)
            .expect(202)

          expect(mockTenantUsageService.assertWithinLimits).toHaveBeenCalledWith('test-tenant-id', [
            { channel: 'SMS', count: 8 },
          ])
        })

        it('should return 422 with the row that failed validation', async () => {
          mockNotificationService.validateMailMergeRules.mockResolvedValueOnce([
            'Row 2: "not-a-number" is not a valid phone number',
          ])

          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/sms')
            .send(validSmsMerge)
            .expect(422)
            .expect((res) => {
              expect(res.body.errors).toContain('Row 2: "not-a-number" is not a valid phone number')
            })
        })

        it('should return 400 when both to and mergeArray are given', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/sms')
            .send({
              sms: {
                ...validSmsMerge.sms,
                recipients: {
                  to: ['+12505550123'],
                  mergeArray: [['to'], ['+16045550147']],
                },
              },
            })
            .expect(400)
        })

        it('should still reject an empty to list', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/sms')
            .send({ sms: { ...validSmsMerge.sms, recipients: { to: [] } } })
            .expect(400)
        })
      })

      describe('POST /api/v1/notifysimple/email (mail-merge)', () => {
        // A mail-merge is a bare email channel whose recipients use mergeArray, posted to /email.
        const validMergeBody = {
          content: { templateId: '12345678-1234-4234-8234-123456789012' },
          recipients: {
            mergeArray: [['to'], ['alice@example.com'], ['bob@example.com']],
          },
        }

        it('should return 202 with status "accepted" for an immediate merge (templateId)', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send(validMergeBody)
            .expect(202)
            .expect((res) => {
              expect(res.body.notifyId).toBeDefined()
              expect(res.body.status).toBe('accepted')
              expect(res.body.message).toContain('Email merge send accepted with 2 recipient(s)')
              expect(res.body.channels).toEqual(['email'])
            })
        })

        it('should accept an inline-content merge (no templateId)', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({
              recipients: {
                mergeArray: [
                  ['to', 'firstname'],
                  ['alice@example.com', 'Alice'],
                  ['bob@example.com', 'Bob'],
                ],
              },
              content: { subject: 'Hi', body: 'Dear {{firstname}}', bodyType: 'text' },
            })
            .expect(202)
            .expect((res) => {
              expect(res.body.status).toBe('accepted')
              expect(res.body.message).toContain('Email merge send accepted with 2 recipient(s)')
            })
        })

        it('should return 202 with status "scheduled" when delayedSend is provided', async () => {
          const futureDate = new Date(Date.now() + 3600000).toISOString()
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({ ...validMergeBody, delayedSend: futureDate })
            .expect(202)
            .expect((res) => {
              expect(res.body.status).toBe('scheduled')
              expect(res.body.message).toContain('Email merge send scheduled for delivery at')
            })
        })

        it('should return 422 when validateBulkRules returns errors', async () => {
          mockNotificationService.validateMailMergeRules.mockResolvedValueOnce([
            'Template not found for tenant',
          ])
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send(validMergeBody)
            .expect(422)
            .expect((res) => {
              expect(res.body.message).toBe('Request validation failed')
              expect(res.body.errors).toContain('Template not found for tenant')
            })
        })

        it('should return 400 when templateId is not a valid UUID', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({ ...validMergeBody, content: { templateId: 'not-a-uuid' } })
            .expect(400)
        })

        it('should return 400 when mergeArray header is missing the "to" column', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({ ...validMergeBody, recipients: { mergeArray: [['name'], ['Alice']] } })
            .expect(400)
        })

        it('should return 400 when both to and mergeArray are provided', async () => {
          return request(app.getHttpServer())
            .post('/api/v1/notifysimple/email')
            .send({
              ...validMergeBody,
              recipients: {
                to: ['alice@example.com'],
                mergeArray: [['to'], ['bob@example.com']],
              },
            })
            .expect(400)
        })
      })

      it('should process attachments before persisting and remove raw data from the stored payload', async () => {
        const processedPayload = {
          email: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Hello' },
            attachments: [
              {
                attachmentId: 'attachment-123',
              },
            ],
          },
        }

        mockAttachmentProcessingService.processAttachments.mockResolvedValueOnce(
          processedPayload as any,
        )

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              attachments: [
                {
                  filename: 'hello.txt',
                  mimeType: 'text/plain',
                  content: 'SGVsbG8gd29ybGQ=',
                },
              ],
            },
          })
          .expect(202)

        expect(mockAttachmentValidationService.validateAttachments).toHaveBeenCalledTimes(1)
        expect(mockAttachmentProcessingService.processAttachments).toHaveBeenCalledTimes(1)
        expect(mockAttachmentProcessingService.processAttachments).toHaveBeenCalledWith(
          expect.objectContaining({
            email: expect.objectContaining({
              attachments: [
                expect.objectContaining({
                  filename: 'hello.txt',
                  mimeType: 'text/plain',
                  content: 'SGVsbG8gd29ybGQ=',
                }),
              ],
            }),
          }),
          'test-tenant-id',
          'test-tenant-id',
        )
        expect(mockNotificationService.create).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: processedPayload,
          }),
        )
        expect(mockNotificationService.create).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: expect.not.objectContaining({
              email: expect.objectContaining({
                attachments: expect.arrayContaining([
                  expect.objectContaining({
                    content: expect.anything(),
                  }),
                ]),
              }),
            }),
          }),
        )

        const validationOrder =
          mockAttachmentValidationService.validateAttachments.mock.invocationCallOrder[0]
        const processingOrder =
          mockAttachmentProcessingService.processAttachments.mock.invocationCallOrder[0]
        const createOrder = mockNotificationService.create.mock.invocationCallOrder[0]

        expect(validationOrder).toBeLessThan(processingOrder)
        expect(processingOrder).toBeLessThan(createOrder)
      })

      it('should enqueue only sanitized attachmentId payloads after processing', async () => {
        const processedPayload = {
          email: {
            recipients: { to: ['test@example.com'] },
            content: { subject: 'Test', body: 'Hello' },
            attachments: [{ attachmentId: 'attachment-123' }],
          },
        }

        mockAttachmentProcessingService.processAttachments.mockResolvedValueOnce(
          processedPayload as any,
        )
        mockIngestionQueue.add.mockResolvedValueOnce({ id: 'job-123' })

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              attachments: [
                {
                  filename: 'hello.txt',
                  mimeType: 'text/plain',
                  content: 'SGVsbG8gd29ybGQ=',
                },
              ],
            },
          })
          .expect(202)

        await vi.waitFor(() => {
          expect(mockIngestionQueue.add).toHaveBeenCalledWith(
            'notification-ingestion',
            expect.objectContaining({
              request: processedPayload,
            }),
            expect.any(Object),
          )
        })

        expect(mockIngestionQueue.add).toHaveBeenCalledWith(
          'notification-ingestion',
          expect.objectContaining({
            request: expect.not.objectContaining({
              email: expect.objectContaining({
                attachments: expect.arrayContaining([
                  expect.objectContaining({
                    content: expect.anything(),
                  }),
                ]),
              }),
            }),
          }),
          expect.any(Object),
        )
      })

      it('should not persist or queue when attachment upload fails during processing', async () => {
        mockAttachmentProcessingService.processAttachments.mockRejectedValueOnce(
          new BadRequestException('Attachment upload failed'),
        )

        await request(app.getHttpServer())
          .post('/api/v1/notifysimple')
          .send({
            email: {
              recipients: { to: ['test@example.com'] },
              content: { subject: 'Test', body: 'Hello' },
              attachments: [
                {
                  filename: 'hello.txt',
                  mimeType: 'text/plain',
                  content: 'SGVsbG8gd29ybGQ=',
                },
              ],
            },
          })
          .expect(400)

        expect(mockNotificationService.create).not.toHaveBeenCalled()
        expect(mockIngestionQueue.add).not.toHaveBeenCalled()
      })
    })
  })

  describe('NotifySimpleFrontendController', () => {
    // The mail merge screen posts here. Same pipeline as /api/v1/notifysimple/email, different
    // guard - so these cover the wiring, not the merge rules (covered above).
    describe('POST /api/v1/frontend/notifysimple (mail merge)', () => {
      const validMergeBody = {
        content: { templateId: '12345678-1234-4234-8234-123456789012' },
        recipients: {
          mergeArray: [
            ['to', 'firstname'],
            ['alice@example.com', 'Alice'],
            ['bob@example.com', 'Bob'],
          ],
        },
      }

      it('should return 202 and report the accepted recipient count', async () => {
        return request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(validMergeBody)
          .expect(202)
          .expect((res) => {
            expect(res.body.notifyId).toBeDefined()
            expect(res.body.status).toBe('accepted')
            expect(res.body.recipientCount).toBe(2)
            expect(res.body.channels).toEqual(['email'])
          })
      })

      it('should report recipients dropped by the safelist alongside the accepted count', async () => {
        mockSafelistService.findBlocked.mockResolvedValueOnce(['bob@example.com'])

        return request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(validMergeBody)
          .expect(202)
          .expect((res) => {
            expect(res.body.recipientCount).toBe(1)
            expect(res.body.blockedRecipientCount).toBe(1)
            expect(res.body.blockedMessage).toContain('safelist')
          })
      })

      it('should return 422 with the row-level errors when merge validation fails', async () => {
        mockNotificationService.validateMailMergeRules.mockResolvedValueOnce([
          'Row 2: "not-an-email" is not a valid email address',
        ])

        return request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(validMergeBody)
          .expect(422)
          .expect((res) => {
            expect(res.body.message).toBe('Request validation failed')
            expect(res.body.errors).toContain('Row 2: "not-an-email" is not a valid email address')
          })
      })

      it('should return 400 when every recipient is blocked by the safelist', async () => {
        mockSafelistService.findBlocked.mockResolvedValueOnce([
          'alice@example.com',
          'bob@example.com',
        ])

        return request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(validMergeBody)
          .expect(400)
          .expect(() => {
            expect(mockIngestionQueue.add).not.toHaveBeenCalled()
          })
      })

      it('should return 400 when the mergeArray header has no "to" column', async () => {
        return request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send({ ...validMergeBody, recipients: { mergeArray: [['name'], ['Alice']] } })
          .expect(400)
      })

      // The UI sends with a user's token, not an API key; the send is still the tenant's usage.
      it("checks and counts a UI bulk send against the tenant's limits", async () => {
        mockTenantUsageService.recordUsage.mockResolvedValue([
          { periodTypeCode: UsagePeriodType.DAY, periodStart: new Date(), sentCount: 2 },
        ])

        await request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(validMergeBody)
          .expect(202)

        expect(mockTenantUsageService.assertWithinLimits).toHaveBeenCalledWith('test-tenant-id', [
          { channel: NotificationChannel.EMAIL, count: 2 },
        ])
        expect(mockTenantUsageService.recordUsage).toHaveBeenCalledWith(
          'test-tenant-id',
          NotificationChannel.EMAIL,
          2,
        )
        expect(mockLimitAlertNotificationService.processAcceptedUsage).toHaveBeenCalledWith(
          expect.objectContaining({ tenantId: 'test-tenant-id' }),
        )
      })

      it('counts a UI bulk SMS in billable segments', async () => {
        mockNotificationService.parseMailMergeRecipients.mockReturnValueOnce(
          ['+12505550123', '+16045550147'].map((address) => ({ address, params: {} })),
        )
        mockSmsSegmentService.countMergeSegments.mockResolvedValueOnce(5)

        await request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple/sms')
          .send({
            sms: {
              content: { templateId: '12345678-1234-4234-8234-123456789012' },
              recipients: {
                mergeArray: [['to'], ['+12505550123'], ['+16045550147']],
              },
            },
          })
          .expect(202)

        expect(mockTenantUsageService.recordUsage).toHaveBeenCalledWith(
          'test-tenant-id',
          NotificationChannel.SMS,
          5,
        )
      })

      it('rejects a UI bulk send over the tenant limit with 429, queueing nothing', async () => {
        mockTenantUsageService.assertWithinLimits.mockRejectedValueOnce(
          new HttpException('EMAIL daily notification limit reached', HttpStatus.TOO_MANY_REQUESTS),
        )

        await request(app.getHttpServer())
          .post('/api/v1/frontend/notifysimple')
          .send(validMergeBody)
          .expect(429)

        expect(mockTenantUsageService.recordUsage).not.toHaveBeenCalled()
        expect(mockIngestionQueue.add).not.toHaveBeenCalled()
      })
    })
  })

  describe('NotifyEventController', () => {
    it('should be defined', () => {
      const controller = app.get(NotifyEventController)
      expect(controller).toBeDefined()
    })

    it('is kept out of the published spec while events are experimental', () => {
      const doc = SwaggerModule.createDocument(app, new DocumentBuilder().build())
      expect(doc.paths['/api/v1/notifysimple']).toBeDefined()
      expect(doc.paths['/api/v1/notifyevent']).toBeUndefined()
    })

    it('refuses an html override when the tenant does not hold html_body_type', async () => {
      mockFeatureFlagService.isEnabled.mockImplementation((code: string) =>
        Promise.resolve(code !== 'html_body_type'),
      )

      await request(app.getHttpServer())
        .post('/api/v1/notifyevent')
        .send({
          notificationEventType: 'permit-approved',
          overrides: {
            email: { content: { subject: 'Hi', body: '<p>Hi</p>', bodyType: 'html' } },
          },
        })
        .expect(403)

      expect(mockFeatureFlagService.isEnabled).toHaveBeenCalledWith(
        'html_body_type',
        'test-tenant-id',
      )
      expect(mockIngestionQueue.add).not.toHaveBeenCalled()
    })
  })

  describe('NotifyController', () => {
    it('should be defined', () => {
      const controller = app.get(NotifyController)
      expect(controller).toBeDefined()
    })

    // The list, cancel and status endpoints were removed; notification listing and status
    // live on /api/v1/notification_request.
    describe('GET /api/v1/notify', () => {
      it('is no longer routed', async () => {
        return request(app.getHttpServer()).get('/api/v1/notify').expect(404)
      })
    })

    describe('POST /api/v1/notify/registerCallback', () => {
      it('should return 201 status', async () => {
        return request(app.getHttpServer())
          .post('/api/v1/notify/registerCallback')
          .send({
            url: 'https://example.com/callback',
            channelType: ['email'],
            trigger: ['success'],
          })
          .expect(201)
      })
    })

    describe('PATCH /api/v1/notify/registerCallback/:callbackId', () => {
      it('should return 200 status', async () => {
        return request(app.getHttpServer())
          .patch('/api/v1/notify/registerCallback/callback-123')
          .send({ url: 'https://example.com/callback-updated' })
          .expect(200)
      })
    })

    describe('DELETE /api/v1/notify/registerCallback/:callbackId', () => {
      it('should return 204 status', async () => {
        return request(app.getHttpServer())
          .delete('/api/v1/notify/registerCallback/callback-123')
          .expect(204)
      })
    })
  })

  describe('ChesEmailController', () => {
    it('should be defined', () => {
      const controller = app.get(ChesEmailController)
      expect(controller).toBeDefined()
    })

    describe('POST /ches/api/v1/email', () => {
      it('should return 501 status', async () => {
        // CHES email endpoint doesn't use versioning prefix
        return request(app.getHttpServer())
          .post('/ches/api/v1/email')
          .send({ to: 'test@example.com', subject: 'test' })
          .expect(501)
      })

      it('should return not implemented response', async () => {
        return request(app.getHttpServer())
          .post('/ches/api/v1/email')
          .send({ to: 'test@example.com' })
          .expect(501)
          .expect((res) => {
            expect(res.body.error).toBe('Not implemented')
            expect(res.body.message).toBe('This endpoint is not yet implemented')
          })
      })
    })
  })

  describe('NotifyService integration', () => {
    it('should use NotifyService for all controllers', () => {
      const spyNotImplemented = vi.spyOn(service, 'notImplemented')

      // Call notImplemented directly on service
      service.notImplemented()

      expect(spyNotImplemented).toHaveBeenCalledTimes(1)
    })
  })
})
