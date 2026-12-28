import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Job, Queue } from 'bullmq'
import type Redis from 'ioredis'
import { In, IsNull, Not, type Repository } from 'typeorm'
import { Logger } from '@nestjs/common'
import { IN_FLIGHT_DETAIL_STATUSES } from '../../api/notification/notification-request-detail.service'
import { QueueName } from '../../enum/queue-name.enum'
import { DeliveryReconcilerService } from './delivery-reconciler.service'
import { NotificationStatus } from '../../enum/notification-status.enum'
import type { NotificationRequestDetail } from '../../api/notification/entities/notification-request-detail.entity'
import type { NotificationRequest } from '../../api/notification/entities/notification-request.entity'
import type { NotificationService } from '../../api/notification/notification.service'
import type { StructuredLoggerService } from '../../common/logger'
import type { FeatureFlagService } from '../../api/feature-flag/feature-flag.service'

const BATCH = {
  batchId: 'req-1-EMAIL-0',
  notifyId: 'req-1',
  tenantId: 'tenant-1',
  channel: 'EMAIL',
}

const storedRequest = {
  id: 'req-1',
  tenantId: 'tenant-1',
  createdAt: new Date('2026-10-04T12:00:00Z'),
  payload: {
    email: {
      content: { subject: 'Hi', body: 'Hello {{name}}', bodyType: 'text' },
      recipients: {
        mergeArray: [
          ['email', 'name'],
          ['a@example.com', 'Ann'],
          ['b@example.com', 'Bo'],
          ['other-batch@example.com', 'Cy'],
        ],
      },
    },
  },
}

function setup({
  job,
  locked = 'OK',
  attempt = 1,
  stale = [BATCH],
  deliveries = [],
  ingestions = [],
  pending = [],
  scheduled = [],
  ingestionJob = null,
  priorityLanes,
}: {
  job?: Partial<Job> | null
  locked?: string | null
  attempt?: number
  /** Stale merge batches, then stale plain-send deliveries: the two detail queries, in order. */
  stale?: object[]
  deliveries?: object[]
  /** Requests stuck at QUEUED. */
  ingestions?: object[]
  /** Requests still PENDING; queried before the QUEUED ones. */
  pending?: object[]
  /** Scheduled sends past their send time; queried after the QUEUED ones. */
  scheduled?: object[]
  ingestionJob?: Partial<Job> | null
  /** The notification_priority flag; no flag service when left out. */
  priorityLanes?: boolean
}) {
  const results = [stale, deliveries]
  const builder: Record<string, unknown> = {}
  for (const m of [
    'innerJoin',
    'select',
    'addSelect',
    'where',
    'andWhere',
    'groupBy',
    'addGroupBy',
    'orderBy',
    'limit',
  ]) {
    builder[m] = vi.fn(() => builder)
  }
  builder.getRawMany = vi.fn(() => Promise.resolve(results.shift() ?? []))

  const detailRepository = {
    createQueryBuilder: vi.fn(() => builder),
    find: vi
      .fn()
      .mockResolvedValue([
        { recipientAddress: 'a@example.com' },
        { recipientAddress: 'b@example.com' },
      ]),
    // No in-flight row carries a provider ID unless a test says so.
    update: vi.fn().mockResolvedValue({ affected: 0 }),
    count: vi.fn().mockResolvedValue(0),
  }
  const requestBuilder: Record<string, unknown> = {}
  for (const m of ['select', 'addSelect', 'where', 'andWhere', 'orderBy', 'limit']) {
    requestBuilder[m] = vi.fn(() => requestBuilder)
  }
  const requestResults = [pending, ingestions, scheduled]
  requestBuilder.getRawMany = vi.fn(() => Promise.resolve(requestResults.shift() ?? []))
  const requestRepository = {
    findOne: vi.fn().mockResolvedValue(storedRequest),
    createQueryBuilder: vi.fn(() => requestBuilder),
  }
  const ingestionQueue = {
    name: QueueName.INGESTION,
    getJob: vi.fn().mockResolvedValue(ingestionJob),
    add: vi.fn().mockResolvedValue({}),
  }
  const notificationService = {
    parseMailMergeRecipients: (rows: string[][]) =>
      rows.slice(1).map(([address, name]) => ({ address, params: { name } })),
    update: vi.fn().mockResolvedValue(undefined),
  }
  const multi: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const m of ['set', 'hincrby', 'expire', 'lpush', 'ltrim']) {
    multi[m] = vi.fn(() => multi)
  }
  multi.exec = vi.fn().mockResolvedValue([])
  const redis = {
    multi: vi.fn(() => multi),
    set: vi.fn().mockResolvedValue(locked),
    eval: vi.fn().mockResolvedValue(1),
    incr: vi.fn().mockResolvedValue(attempt),
    expire: vi.fn().mockResolvedValue(1),
  }
  const queue = {
    name: QueueName.EMAIL_DELIVERY,
    getJob: vi.fn().mockResolvedValue(job ?? null),
    add: vi.fn().mockResolvedValue({}),
  }
  const structuredLogger = { logNotificationFailure: vi.fn() }
  const service = new DeliveryReconcilerService(
    detailRepository as unknown as Repository<NotificationRequestDetail>,
    requestRepository as unknown as Repository<NotificationRequest>,
    notificationService as unknown as NotificationService,
    redis as unknown as Redis,
    queue as unknown as Queue,
    null,
    ingestionQueue as unknown as Queue,
    structuredLogger as unknown as StructuredLoggerService,
    undefined,
    priorityLanes === undefined
      ? undefined
      : ({
          isEnabled: vi.fn().mockResolvedValue(priorityLanes),
        } as unknown as FeatureFlagService),
  )
  return {
    service,
    structuredLogger,
    detailRepository,
    requestRepository,
    notificationService,
    redis,
    multi,
    queue,
    ingestionQueue,
  }
}

const jobIn = (state: string, extra: Partial<Job> = {}) =>
  ({
    getState: vi.fn().mockResolvedValue(state),
    retry: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    failedReason: 'job stalled more than allowable limit',
    ...extra,
  }) as unknown as Job

describe('DeliveryReconcilerService', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['waiting', 'active', 'delayed', 'prioritized'])(
    'leaves a %s batch alone',
    async (state) => {
      const job = jobIn(state)
      const { service, queue, redis } = setup({ job })

      expect(await service.reconcile()).toEqual({ 'in-progress': 1 })
      expect(job.retry).not.toHaveBeenCalled()
      expect(queue.add).not.toHaveBeenCalled()
      // A long batch still running must not use up its recovery attempts.
      expect(redis.incr).not.toHaveBeenCalled()
    },
  )

  it('retries a batch whose job failed, keeping its original payload', async () => {
    const job = jobIn('failed')
    const { service, queue } = setup({ job })

    expect(await service.reconcile()).toEqual({ retried: 1 })
    expect(job.retry).toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('rebuilds a batch with no job from the stored request, leaving recipients in its rows', async () => {
    const { service, queue } = setup({ job: null })

    expect(await service.reconcile()).toEqual({ requeued: 1 })
    const [, payload, options] = queue.add.mock.calls[0]
    expect(payload).toMatchObject({
      notifyId: 'req-1',
      tenantId: 'tenant-1',
      channel: 'EMAIL',
      mailMerge: true,
      batchId: 'req-1-EMAIL-0',
      mailMergeData: {
        content: { subject: 'Hi', body: 'Hello {{name}}', bodyType: 'text' },
        params: {},
      },
    })
    expect(payload.mailMergeData).not.toHaveProperty('recipients')
    expect(options).toMatchObject({ jobId: 'req-1-EMAIL-0', attempts: 3 })
  })

  it.each([
    [undefined, 10],
    [false, 10],
    [true, 15],
  ])('rebuilds a merge batch with priority lanes %s at priority %i', async (lanes, priority) => {
    const { service, queue } = setup({ job: null, priorityLanes: lanes })

    await service.reconcile()

    const [, , options] = queue.add.mock.calls[0]
    expect(options).toMatchObject({ priority })
  })

  it('replaces a job that finished while recipients are still owed', async () => {
    const job = jobIn('completed')
    const { service, queue } = setup({ job })

    expect(await service.reconcile()).toEqual({ requeued: 1 })
    expect(job.remove).toHaveBeenCalled()
    expect(queue.add).toHaveBeenCalled()
  })

  it('gives up after the recovery limit: marks what is owed failed and settles the request', async () => {
    const { service, detailRepository, notificationService, queue } = setup({
      job: jobIn('failed'),
      attempt: 6,
    })
    detailRepository.count.mockResolvedValueOnce(0).mockResolvedValueOnce(120)

    expect(await service.reconcile()).toEqual({ 'gave-up': 1 })
    expect(detailRepository.update).toHaveBeenCalledWith(
      expect.objectContaining({ notificationRequestId: 'req-1', batchId: 'req-1-EMAIL-0' }),
      expect.objectContaining({
        status: 'failed',
        errorMessage: expect.stringMatching(/5 recovery/),
      }),
    )
    expect(notificationService.update).toHaveBeenCalledWith('req-1', 'tenant-1', {
      status: NotificationStatus.PARTIALLY_COMPLETED,
      updatedBy: 'delivery-reconciler',
    })
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('logs the settled email send as one delivery failure for the alert to count', async () => {
    const { service, detailRepository, structuredLogger } = setup({
      job: jobIn('failed'),
      attempt: 6,
    })
    detailRepository.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0)

    await service.reconcile()

    expect(structuredLogger.logNotificationFailure).toHaveBeenCalledTimes(1)
    expect(structuredLogger.logNotificationFailure).toHaveBeenCalledWith(
      'req-1',
      'tenant-1',
      'email',
      expect.stringMatching(/5 recovery/),
      undefined,
      'DeliveryReconcilerService',
    )
  })

  it('logs no delivery failure while other work on the request is still owed', async () => {
    const { service, detailRepository, structuredLogger } = setup({
      job: jobIn('failed'),
      attempt: 6,
    })
    detailRepository.count.mockResolvedValueOnce(3)

    await service.reconcile()

    expect(structuredLogger.logNotificationFailure).not.toHaveBeenCalled()
  })

  it('records the pass and what it acted on for the monitoring page', async () => {
    const { service, multi } = setup({ job: jobIn('failed') })

    await service.reconcile()

    const [, pass] = multi.set.mock.calls[0]
    expect(JSON.parse(pass)).toMatchObject({ found: 1, outcomes: { retried: 1 } })
    expect(multi.hincrby).toHaveBeenCalledWith(expect.any(String), 'retried', 1)
    expect(JSON.parse(multi.lpush.mock.calls[0][1])).toMatchObject({
      kind: 'batch',
      action: 'retried',
      jobId: 'req-1-EMAIL-0',
      notifyId: 'req-1',
    })
  })

  it('records a pass that found only live work without logging any action', async () => {
    const { service, multi } = setup({ job: jobIn('active') })

    expect(await service.reconcile()).toEqual({ 'in-progress': 1 })
    expect(multi.set).toHaveBeenCalled()
    expect(multi.lpush).not.toHaveBeenCalled()
  })

  it('still reconciles when the pass cannot be recorded', async () => {
    const { service, multi } = setup({ job: jobIn('failed') })
    multi.exec.mockRejectedValue(new Error('READONLY'))

    expect(await service.reconcile()).toEqual({ retried: 1 })
  })

  it('does nothing when another pod holds the lock', async () => {
    const { service, queue, detailRepository } = setup({ job: null, locked: null })

    expect(await service.reconcile()).toEqual({})
    expect(detailRepository.createQueryBuilder).not.toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('keeps going past a batch it cannot reconcile, and releases the lock', async () => {
    const { service, queue, redis } = setup({
      job: null,
      stale: [{ ...BATCH, channel: 'SMS' }, BATCH],
    })

    // No SMS queue was given, so the first batch throws; the second is still requeued.
    expect(await service.reconcile()).toEqual({ requeued: 1 })
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(redis.eval).toHaveBeenCalled()
  })

  describe('plain sends', () => {
    const DELIVERY = { notifyId: 'req-1', tenantId: 'tenant-1', channel: 'EMAIL' }

    it('retries a failed delivery job', async () => {
      const job = jobIn('failed')
      const { service, queue } = setup({ job, stale: [], deliveries: [DELIVERY] })

      expect(await service.reconcile()).toEqual({ retried: 1 })
      expect(queue.getJob).toHaveBeenCalledWith('req-1_EMAIL')
      expect(job.retry).toHaveBeenCalled()
    })

    it('replaces a lost delivery job by running ingestion for the request again', async () => {
      const { service, queue, ingestionQueue } = setup({
        job: null,
        stale: [],
        deliveries: [DELIVERY],
      })

      expect(await service.reconcile()).toEqual({ requeued: 1 })
      expect(queue.add).not.toHaveBeenCalled()
      expect(ingestionQueue.add).toHaveBeenCalledWith(
        QueueName.INGESTION,
        expect.objectContaining({ notifyId: 'req-1', tenantId: 'tenant-1' }),
        expect.objectContaining({ jobId: 'req-1', attempts: 3 }),
      )
    })

    it('leaves a lost delivery alone while ingestion is already running for the request', async () => {
      const { service, ingestionQueue, redis } = setup({
        job: null,
        stale: [],
        deliveries: [DELIVERY],
        ingestionJob: jobIn('active'),
      })

      expect(await service.reconcile()).toEqual({ 'in-progress': 1 })
      expect(ingestionQueue.add).not.toHaveBeenCalled()
      expect(redis.incr).not.toHaveBeenCalled()
    })

    it("gives up on one channel's recipients without touching merge batches", async () => {
      const { service, detailRepository } = setup({
        job: jobIn('failed'),
        stale: [],
        deliveries: [DELIVERY],
        attempt: 6,
      })

      expect(await service.reconcile()).toEqual({ 'gave-up': 1 })
      expect(detailRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({
          notificationRequestId: 'req-1',
          channel: 'EMAIL',
          batchId: expect.anything(),
        }),
        expect.objectContaining({ status: 'failed' }),
      )
    })
  })

  describe('in-flight rows the provider already accepted', () => {
    // A row with a provider_response_id was delivered, whatever its status says. Something left
    // it looking in flight; re-queueing it would send the recipient a duplicate.
    const DELIVERY = { notifyId: 'req-1', tenantId: 'tenant-1', channel: 'EMAIL' }
    const delivered = { status: In(IN_FLIGHT_DETAIL_STATUSES), providerResponseId: Not(IsNull()) }
    let errorLog: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
      errorLog.mockRestore()
    })

    it('marks a batch delivered rows sent instead of rebuilding it, and says so loudly', async () => {
      const { service, detailRepository, queue, redis } = setup({ job: null })
      detailRepository.update.mockResolvedValueOnce({ affected: 2 })

      expect(await service.reconcile()).toEqual({ corrected: 1 })
      expect(detailRepository.update).toHaveBeenCalledWith(
        { notificationRequestId: 'req-1', batchId: 'req-1-EMAIL-0', ...delivered },
        { status: 'sent', updatedBy: 'delivery-reconciler' },
      )
      expect(queue.add).not.toHaveBeenCalled()
      // Nothing was recovered, so it uses up none of the recovery attempts.
      expect(redis.incr).not.toHaveBeenCalled()
      expect(errorLog).toHaveBeenCalledWith(
        expect.stringMatching(
          /\[req-1\].*already delivered; corrected to sent, not re-sent.*batch.*req-1-EMAIL-0/,
        ),
      )
    })

    it("scopes a plain send's correction to its channel's unbatched rows", async () => {
      const { service, detailRepository, ingestionQueue } = setup({
        job: null,
        stale: [],
        deliveries: [DELIVERY],
      })
      detailRepository.update.mockResolvedValueOnce({ affected: 1 })

      expect(await service.reconcile()).toEqual({ corrected: 1 })
      expect(detailRepository.update).toHaveBeenCalledWith(
        { notificationRequestId: 'req-1', batchId: IsNull(), channel: 'EMAIL', ...delivered },
        { status: 'sent', updatedBy: 'delivery-reconciler' },
      )
      expect(ingestionQueue.add).not.toHaveBeenCalled()
    })

    it('does not retry a failed job whose rows were all delivered', async () => {
      const job = jobIn('failed')
      const { service, detailRepository } = setup({ job })
      detailRepository.update.mockResolvedValueOnce({ affected: 2 })

      expect(await service.reconcile()).toEqual({ corrected: 1 })
      expect(job.retry).not.toHaveBeenCalled()
    })

    it('corrects the delivered rows and re-queues only what is still owed', async () => {
      const { service, detailRepository, ingestionQueue, multi } = setup({
        job: null,
        stale: [],
        deliveries: [DELIVERY],
      })
      detailRepository.update.mockResolvedValueOnce({ affected: 1 })
      detailRepository.count.mockResolvedValueOnce(1) // one recipient has no provider ID

      expect(await service.reconcile()).toEqual({ corrected: 1, requeued: 1 })
      expect(ingestionQueue.add).toHaveBeenCalled()
      const actions = multi.lpush.mock.calls[0].slice(1).map((json: string) => JSON.parse(json))
      expect(actions.map((action: { action: string }) => action.action)).toEqual([
        'corrected',
        'requeued',
      ])
    })

    it('settles a request still marked in progress once nothing is owed', async () => {
      const {
        service,
        detailRepository,
        requestRepository,
        notificationService,
        structuredLogger,
      } = setup({
        job: null,
      })
      detailRepository.update.mockResolvedValueOnce({ affected: 2 })
      requestRepository.findOne.mockResolvedValue({ ...storedRequest, status: 'processing' })

      await service.reconcile()

      expect(notificationService.update).toHaveBeenCalledWith('req-1', 'tenant-1', {
        status: NotificationStatus.COMPLETED,
        updatedBy: 'delivery-reconciler',
      })
      expect(structuredLogger.logNotificationFailure).not.toHaveBeenCalled()
    })

    it('settles as partially completed when some of the request failed', async () => {
      const {
        service,
        detailRepository,
        requestRepository,
        notificationService,
        structuredLogger,
      } = setup({
        job: null,
      })
      detailRepository.update.mockResolvedValueOnce({ affected: 2 })
      // Owed by the batch, in flight on the request, failed on the request, then sent on it.
      detailRepository.count
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(3)
        .mockResolvedValueOnce(5)
      requestRepository.findOne.mockResolvedValue({ ...storedRequest, status: 'processing' })

      await service.reconcile()

      expect(notificationService.update).toHaveBeenCalledWith('req-1', 'tenant-1', {
        status: NotificationStatus.PARTIALLY_COMPLETED,
        updatedBy: 'delivery-reconciler',
      })
      // The line the sending-failures alert counts, as a finishing merge batch would write it.
      expect(structuredLogger.logNotificationFailure).toHaveBeenCalledWith(
        'req-1',
        'tenant-1',
        'email',
        '3 of 8 recipients failed',
        undefined,
        'DeliveryReconcilerService',
      )
    })

    it('leaves the status of a request that already finished alone', async () => {
      const { service, detailRepository, requestRepository, notificationService } = setup({
        job: null,
      })
      detailRepository.update.mockResolvedValueOnce({ affected: 2 })
      requestRepository.findOne.mockResolvedValue({ ...storedRequest, status: 'completed' })

      await service.reconcile()

      expect(notificationService.update).not.toHaveBeenCalled()
    })

    it('does not look at the rows of a job that is still running', async () => {
      const { service, detailRepository } = setup({ job: jobIn('active') })

      expect(await service.reconcile()).toEqual({ 'in-progress': 1 })
      expect(detailRepository.update).not.toHaveBeenCalled()
    })
  })

  describe('requests never ingested', () => {
    it('re-queues ingestion for a request stuck at QUEUED with no live job', async () => {
      const { service, ingestionQueue } = setup({
        job: null,
        stale: [],
        ingestions: [{ notifyId: 'req-1', tenantId: 'tenant-1' }],
      })

      expect(await service.reconcile()).toEqual({ requeued: 1 })
      expect(ingestionQueue.add).toHaveBeenCalledWith(
        QueueName.INGESTION,
        expect.objectContaining({ notifyId: 'req-1', mailMerge: true, mailMergeChannel: 'EMAIL' }),
        expect.objectContaining({ jobId: 'req-1' }),
      )
    })

    it('retries a failed ingestion job', async () => {
      const ingestionJob = jobIn('failed')
      const { service } = setup({
        stale: [],
        ingestions: [{ notifyId: 'req-1', tenantId: 'tenant-1' }],
        ingestionJob,
      })

      expect(await service.reconcile()).toEqual({ retried: 1 })
      expect(ingestionJob.retry).toHaveBeenCalled()
    })
  })

  describe('requests never queued (PENDING)', () => {
    const PENDING = [{ notifyId: 'req-1', tenantId: 'tenant-1' }]

    it('queues ingestion from the stored request and moves the request to QUEUED', async () => {
      const { service, ingestionQueue, notificationService } = setup({
        stale: [],
        pending: PENDING,
      })

      expect(await service.reconcile()).toEqual({ requeued: 1 })
      const [name, payload, options] = ingestionQueue.add.mock.calls[0]
      expect(name).toBe(QueueName.INGESTION)
      expect(typeof payload).toBe('object')
      expect(payload).toMatchObject({
        notifyId: 'req-1',
        mailMerge: true,
        mailMergeChannel: 'EMAIL',
      })
      expect(options).toMatchObject({ jobId: 'req-1', attempts: 3 })
      expect(options).not.toHaveProperty('delay')
      expect(notificationService.update).toHaveBeenCalledWith('req-1', 'tenant-1', {
        status: NotificationStatus.QUEUED,
        updatedBy: 'delivery-reconciler',
      })
    })

    it('keeps a scheduled send scheduled instead of sending it now', async () => {
      const { service, ingestionQueue, notificationService, requestRepository } = setup({
        stale: [],
        pending: PENDING,
      })
      const sendAt = new Date(Date.now() + 60 * 60_000).toISOString()
      requestRepository.findOne.mockResolvedValue({
        ...storedRequest,
        payload: {
          email: {
            recipients: { to: ['a@example.com'] },
            content: { subject: 'S', body: 'B' },
            delayedSend: sendAt,
          },
        },
      })

      await service.reconcile()

      const [, payload, options] = ingestionQueue.add.mock.calls[0]
      expect(payload.scheduledFor).toBe(sendAt)
      expect(options.delay).toBeGreaterThan(59 * 60_000)
      expect(notificationService.update).toHaveBeenCalledWith('req-1', 'tenant-1', {
        status: NotificationStatus.SCHEDULED,
        updatedBy: 'delivery-reconciler',
      })
    })

    it('leaves a PENDING request alone while its ingestion job is queued', async () => {
      const { service, ingestionQueue } = setup({
        stale: [],
        pending: PENDING,
        ingestionJob: jobIn('waiting'),
      })

      expect(await service.reconcile()).toEqual({ 'in-progress': 1 })
      expect(ingestionQueue.add).not.toHaveBeenCalled()
    })
  })

  describe('scheduled sends past their send time', () => {
    const SCHEDULED = [{ notifyId: 'req-1', tenantId: 'tenant-1' }]
    const overdueRequest = {
      ...storedRequest,
      payload: {
        email: {
          recipients: { to: ['a@example.com'] },
          content: { subject: 'S', body: 'B' },
          delayedSend: '2026-10-04T13:00:00Z',
        },
      },
    }

    it('runs ingestion now when the delayed job was lost, leaving the status to ingestion', async () => {
      const { service, ingestionQueue, notificationService, requestRepository } = setup({
        stale: [],
        scheduled: SCHEDULED,
      })
      requestRepository.findOne.mockResolvedValue(overdueRequest)

      expect(await service.reconcile()).toEqual({ requeued: 1 })
      const [, payload, options] = ingestionQueue.add.mock.calls[0]
      expect(payload).toMatchObject({ notifyId: 'req-1', scheduledFor: '2026-10-04T13:00:00Z' })
      expect(options).toMatchObject({ jobId: 'req-1' })
      expect(options).not.toHaveProperty('delay')
      expect(notificationService.update).not.toHaveBeenCalled()
    })

    it('leaves a send whose job is still delayed alone', async () => {
      const { service, ingestionQueue } = setup({
        stale: [],
        scheduled: SCHEDULED,
        ingestionJob: jobIn('delayed'),
      })

      expect(await service.reconcile()).toEqual({ 'in-progress': 1 })
      expect(ingestionQueue.add).not.toHaveBeenCalled()
    })

    it('retries a delayed job that failed', async () => {
      const ingestionJob = jobIn('failed')
      const { service } = setup({ stale: [], scheduled: SCHEDULED, ingestionJob })

      expect(await service.reconcile()).toEqual({ retried: 1 })
      expect(ingestionJob.retry).toHaveBeenCalled()
    })

    it('settles the request as failed after the recovery limit', async () => {
      const { service, ingestionQueue, notificationService, structuredLogger } = setup({
        stale: [],
        scheduled: SCHEDULED,
        attempt: 6,
      })

      expect(await service.reconcile()).toEqual({ 'gave-up': 1 })
      expect(ingestionQueue.add).not.toHaveBeenCalled()
      // Never fanned out, so there is no channel to attribute the failure to.
      expect(structuredLogger.logNotificationFailure).not.toHaveBeenCalled()
      expect(notificationService.update).toHaveBeenCalledWith('req-1', 'tenant-1', {
        status: NotificationStatus.FAILED,
        updatedBy: 'delivery-reconciler',
      })
    })
  })
})
