import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { ConfigService } from '@nestjs/config'
import { FindOptionsWhere, In, IsNull, Not, Repository } from 'typeorm'
import { randomUUID } from 'node:crypto'
import type { Job, Queue } from 'bullmq'
import type Redis from 'ioredis'
import { NotificationRequestDetail } from '../../api/notification/entities/notification-request-detail.entity'
import { NotificationRequest } from '../../api/notification/entities/notification-request.entity'
import { NotificationService } from '../../api/notification/notification.service'
import { IN_FLIGHT_DETAIL_STATUSES } from '../../api/notification/notification-request-detail.service'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { NotificationStatus } from '../../enum/notification-status.enum'
import { ProviderToken } from '../../enum/provider-token.enum'
import { QueueName } from '../../enum/queue-name.enum'
import { redisKey } from '../../common/redis/redis-namespace'
import { DELIVERY_JOB_OPTIONS, INGESTION_JOB_OPTIONS } from '../job-options'
import { jobPriority, priorityLanesEnabled, requestPriority } from '../job-priority'
import { StructuredLoggerService } from '../../common/logger'
import {
  delayUntilScheduled,
  ingestionJobFromRequest,
  mergeContentFromRequest,
} from '../merge-batch-builder'
import type { DeliveryJobPayload } from '../queue.types'
import type { NotifySimpleRequest } from '../../api/notify/schemas/notify-simple-request'
import { FeatureFlagService } from '../../api/feature-flag/feature-flag.service'
import { recordReconcilePass } from '../reconcile-activity'
import type { ReconcileActionRecord, ReconcileKind } from '../reconcile-activity'

const intFromEnv = (name: string, fallback: number) => {
  const value = Number.parseInt(process.env[name] || '', 10)
  return Number.isFinite(value) ? value : fallback
}

const RECONCILE_INTERVAL_MS = intFromEnv('DELIVERY_RECONCILE_INTERVAL_MS', 60_000)
/** How long work may sit unfinished before its job is checked. */
const STALE_AFTER_MS = intFromEnv('DELIVERY_RECONCILE_STALE_MS', 10 * 60_000)
/** Recovery attempts per job before what it still owes is marked failed. */
const MAX_RECOVERY_ATTEMPTS = intFromEnv('DELIVERY_RECONCILE_MAX_ATTEMPTS', 5)
/**
 * How long a request may stay PENDING - stored, but its ingestion job not yet queued - before it
 * is queued from here. Short: PENDING normally lasts milliseconds, and when it does not, Redis
 * was unreachable at acceptance and the request has nothing else to move it.
 */
const PENDING_STALE_MS = intFromEnv('DELIVERY_RECONCILE_PENDING_STALE_MS', 30_000)
const ITEMS_PER_KIND_PER_PASS = 50

const LOCK_KEY = redisKey('delivery-reconcile:lock')
const attemptsKey = (item: StuckWork) =>
  redisKey(`delivery-reconcile:attempts:${item.kind}:${item.jobId}`)
const ATTEMPTS_TTL_SECONDS = 7 * 24 * 60 * 60

/**
 * Release only our own lock. A pass that overran its TTL must not delete the lock a different
 * pod has since taken, or two pods would reconcile at once.
 */
const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`

/** States in which a job will still run without help. */
const LIVE_JOB_STATES = new Set(['waiting', 'active', 'delayed', 'prioritized', 'waiting-children'])
const DELIVERY_CHANNELS = [NotificationChannel.EMAIL, NotificationChannel.SMS]

export type ReconcileOutcome = 'in-progress' | 'corrected' | 'retried' | 'requeued' | 'gave-up'

/** Request statuses a finishing job would still move on; a correction settles only these. */
const UNFINISHED_REQUEST_STATUSES = new Set<string>([
  NotificationStatus.PENDING,
  NotificationStatus.QUEUED,
  NotificationStatus.PROCESSING,
  NotificationStatus.SENDING,
])

/**
 * Work Postgres says is owed, keyed by the job that should be doing it:
 *   - `pending`: a request stored but never queued (Redis unreachable at acceptance), job
 *     `<notifyId>` on ingestion;
 *   - `ingestion`: a request queued but never fanned out, job `<notifyId>` on ingestion;
 *   - `scheduled`: a scheduled send past its send time but never fanned out, job `<notifyId>` on
 *     ingestion (its delayed job was lost or failed);
 *   - `batch`: a merge batch's recipients, job `<batchId>` on the channel's delivery queue;
 *   - `delivery`: a plain send's recipients on one channel, job `<notifyId>_<channel>`.
 */
interface StuckWork {
  kind: ReconcileKind
  jobId: string
  notifyId: string
  tenantId: string
  channel?: string
  batchId?: string
}

/**
 * Finds work Postgres says is still owed but no job is left to do, and puts it back on a queue -
 * from a request that never reached Redis at all to one batch of a merge that lost its job.
 *
 * The queue's own recovery covers a worker dying mid-job: BullMQ notices the lapsed lock and
 * retries. It does not cover a job that ends up failed (out of retries, or stalled more often
 * than maxStalledCount) or one that never reached Redis; what it owed would stay pending forever.
 * Postgres is the record of what is owed, so this compares it with what the queue holds:
 *   - a live job (waiting, active, delayed) is left alone - a long batch is not stuck;
 *   - rows that look in flight but carry a provider_response_id were delivered: they are marked
 *     sent rather than sent again, logged at error level and shown as "corrected", since only a
 *     bug leaves a delivered row looking in flight;
 *   - a failed job is retried with its original payload;
 *   - a missing or finished job is replaced: a merge batch rebuilt from the stored request, and
 *     anything else by running ingestion for the request again.
 * Every path is safe to repeat: merge batches skip recipients already sent, and a re-run of
 * ingestion writes no rows twice and skips channels already finished. After
 * MAX_RECOVERY_ATTEMPTS the work still owed is marked failed and the request settled, so a send
 * that can never succeed (a deleted template, a rejected sender) ends visibly instead of looping.
 *
 * One pod at a time, behind a Redis lock, every RECONCILE_INTERVAL_MS.
 */
@Injectable()
export class DeliveryReconcilerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryReconcilerService.name)
  private readonly instanceId = randomUUID()
  private timer?: NodeJS.Timeout

  constructor(
    @InjectRepository(NotificationRequestDetail)
    private readonly detailRepository: Repository<NotificationRequestDetail>,
    @InjectRepository(NotificationRequest)
    private readonly requestRepository: Repository<NotificationRequest>,
    private readonly notificationService: NotificationService,
    @Optional() @Inject(ProviderToken.REDIS_CLIENT) private readonly redis?: Redis | null,
    @Optional() @Inject(QueueName.EMAIL_DELIVERY) private readonly emailQueue?: Queue | null,
    @Optional() @Inject(QueueName.SMS_DELIVERY) private readonly smsQueue?: Queue | null,
    @Optional() @Inject(QueueName.INGESTION) private readonly ingestionQueue?: Queue | null,
    @Optional() private readonly structuredLogger?: StructuredLoggerService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly featureFlagService?: FeatureFlagService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.redis || !this.emailQueue) return
    this.timer = setInterval(() => void this.reconcile(), RECONCILE_INTERVAL_MS)
    this.timer.unref()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  /** One pass. Never throws: a failed pass is logged and the next interval tries again. */
  async reconcile(now = Date.now()): Promise<Partial<Record<ReconcileOutcome, number>>> {
    const outcomes: Partial<Record<ReconcileOutcome, number>> = {}
    if (!this.redis) return outcomes

    try {
      const locked = await this.redis.set(
        LOCK_KEY,
        this.instanceId,
        'PX',
        RECONCILE_INTERVAL_MS,
        'NX',
      )
      if (locked !== 'OK') return outcomes
    } catch (error) {
      this.logger.warn(`Could not take the reconcile lock: ${(error as Error).message}`)
      return outcomes
    }

    const startedAt = Date.now()
    try {
      const staleBefore = new Date(now - STALE_AFTER_MS)
      const items = [
        ...(await this.findPendingRequests(new Date(now - PENDING_STALE_MS))),
        ...(await this.findStuckIngestions(staleBefore)),
        ...(await this.findOverdueScheduled(staleBefore)),
        ...(await this.findStaleBatches(staleBefore)),
        ...(await this.findStaleDeliveries(staleBefore)),
      ]
      const actions: ReconcileActionRecord[] = []
      for (const item of items) {
        try {
          for (const outcome of await this.reconcileItem(item)) {
            outcomes[outcome] = (outcomes[outcome] ?? 0) + 1
            if (outcome !== 'in-progress') {
              const { kind, jobId, notifyId, tenantId } = item
              actions.push({ at: Date.now(), kind, action: outcome, jobId, notifyId, tenantId })
            }
          }
        } catch (error) {
          this.logger.error(
            `[${item.notifyId}] Could not reconcile ${item.kind} ${item.jobId}: ${(error as Error).message}`,
          )
        }
      }
      const acted =
        (outcomes.corrected ?? 0) +
        (outcomes.retried ?? 0) +
        (outcomes.requeued ?? 0) +
        (outcomes['gave-up'] ?? 0)
      if (acted > 0) this.logger.warn(`Delivery reconcile: ${JSON.stringify(outcomes)}`)
      const pass = {
        at: now,
        durationMs: Date.now() - startedAt,
        intervalMs: RECONCILE_INTERVAL_MS,
        found: items.length,
        outcomes,
      }
      await recordReconcilePass(this.redis, pass, actions).catch((error: Error) =>
        this.logger.warn(`Could not record the reconcile pass: ${error.message}`),
      )
    } catch (error) {
      this.logger.error(`Delivery reconcile pass failed: ${(error as Error).message}`)
    } finally {
      await this.redis
        .eval(RELEASE_LOCK_SCRIPT, 1, LOCK_KEY, this.instanceId)
        .catch(() => undefined)
    }
    return outcomes
  }

  /** Merge batches with a recipient in flight longer than the stale window; scheduled sends excluded. */
  private async findStaleBatches(staleBefore: Date): Promise<StuckWork[]> {
    const rows = await this.inFlightRows(staleBefore)
      .andWhere('detail.batch_id IS NOT NULL')
      .select('detail.batch_id', 'batchId')
      .addSelect('detail.notification_request_id', 'notifyId')
      .addSelect('request.tenant_id', 'tenantId')
      .addSelect('detail.channel', 'channel')
      .groupBy('detail.batch_id')
      .addGroupBy('detail.notification_request_id')
      .addGroupBy('request.tenant_id')
      .addGroupBy('detail.channel')
      .orderBy('MIN(detail.last_attempt_at)', 'ASC')
      .limit(ITEMS_PER_KIND_PER_PASS)
      .getRawMany<{ batchId: string; notifyId: string; tenantId: string; channel: string }>()
    return rows.map((row) => ({ kind: 'batch', jobId: row.batchId, ...row }))
  }

  /** Plain sends: recipients outside any batch, in flight on one channel past the stale window. */
  private async findStaleDeliveries(staleBefore: Date): Promise<StuckWork[]> {
    const rows = await this.inFlightRows(staleBefore)
      .andWhere('detail.batch_id IS NULL')
      .andWhere('detail.channel IN (:...channels)', { channels: DELIVERY_CHANNELS })
      .select('detail.notification_request_id', 'notifyId')
      .addSelect('request.tenant_id', 'tenantId')
      .addSelect('detail.channel', 'channel')
      .groupBy('detail.notification_request_id')
      .addGroupBy('request.tenant_id')
      .addGroupBy('detail.channel')
      .orderBy('MIN(detail.last_attempt_at)', 'ASC')
      .limit(ITEMS_PER_KIND_PER_PASS)
      .getRawMany<{ notifyId: string; tenantId: string; channel: string }>()
    return rows.map((row) => ({
      kind: 'delivery',
      jobId: `${row.notifyId}_${row.channel}`,
      ...row,
    }))
  }

  /**
   * Requests still QUEUED past the stale window: accepted, but ingestion never fanned them out.
   * A plain send that already has rows is left to findStaleDeliveries - ingestion got that far,
   * and its recipients may already be sent. A merge is safe to re-ingest either way.
   */
  private async findStuckIngestions(staleBefore: Date): Promise<StuckWork[]> {
    if (!this.ingestionQueue) return []
    const rows = await this.requestRepository
      .createQueryBuilder('request')
      .select('request.id', 'notifyId')
      .addSelect('request.tenant_id', 'tenantId')
      .where('request.status = :queued', { queued: NotificationStatus.QUEUED })
      .andWhere('request.updated_at < :staleBefore', { staleBefore })
      .andWhere(
        `(jsonb_exists(request.payload -> 'email' -> 'recipients', 'mergeArray')
          OR jsonb_exists(request.payload -> 'sms' -> 'recipients', 'mergeArray')
          OR NOT EXISTS (
            SELECT 1 FROM notify.notification_request_detail detail
             WHERE detail.notification_request_id = request.id AND detail.status <> 'blocked'))`,
      )
      .orderBy('request.updated_at', 'ASC')
      .limit(ITEMS_PER_KIND_PER_PASS)
      .getRawMany<{ notifyId: string; tenantId: string }>()
    return rows.map((row) => ({ kind: 'ingestion', jobId: row.notifyId, ...row }))
  }

  /**
   * Scheduled sends still SCHEDULED a stale window after their send time. Ingestion moves a
   * scheduled send to PROCESSING when its delayed job runs, so one still waiting this long has a
   * job that was lost or failed. Before its send time a scheduled send is never checked: its job
   * is meant to be sitting delayed, and checking every future send each pass would not scale.
   */
  private async findOverdueScheduled(staleBefore: Date): Promise<StuckWork[]> {
    if (!this.ingestionQueue) return []
    const rows = await this.requestRepository
      .createQueryBuilder('request')
      .select('request.id', 'notifyId')
      .addSelect('request.tenant_id', 'tenantId')
      .where('request.status = :scheduled', { scheduled: NotificationStatus.SCHEDULED })
      .andWhere('request.delayed_send_time < :staleBefore', { staleBefore })
      .orderBy('request.delayed_send_time', 'ASC')
      .limit(ITEMS_PER_KIND_PER_PASS)
      .getRawMany<{ notifyId: string; tenantId: string }>()
    return rows.map((row) => ({ kind: 'scheduled', jobId: row.notifyId, ...row }))
  }

  /** Requests still PENDING: stored at acceptance, but their ingestion job never queued. Oldest first. */
  private async findPendingRequests(pendingBefore: Date): Promise<StuckWork[]> {
    if (!this.ingestionQueue) return []
    const rows = await this.requestRepository
      .createQueryBuilder('request')
      .select('request.id', 'notifyId')
      .addSelect('request.tenant_id', 'tenantId')
      .where('request.status = :pending', { pending: NotificationStatus.PENDING })
      .andWhere('request.created_at < :pendingBefore', { pendingBefore })
      .orderBy('request.created_at', 'ASC')
      .limit(ITEMS_PER_KIND_PER_PASS)
      .getRawMany<{ notifyId: string; tenantId: string }>()
    return rows.map((row) => ({ kind: 'pending', jobId: row.notifyId, ...row }))
  }

  private inFlightRows(staleBefore: Date) {
    return this.detailRepository
      .createQueryBuilder('detail')
      .innerJoin('detail.notificationRequest', 'request')
      .where('detail.status IN (:...statuses)', { statuses: IN_FLIGHT_DETAIL_STATUSES })
      .andWhere('detail.last_attempt_at < :staleBefore', { staleBefore })
      .andWhere('request.status <> :scheduled', { scheduled: NotificationStatus.SCHEDULED })
  }

  private queueFor(item: StuckWork): Queue | null | undefined {
    if (item.kind === 'ingestion' || item.kind === 'pending' || item.kind === 'scheduled')
      return this.ingestionQueue
    return item.channel === NotificationChannel.SMS ? this.smsQueue : this.emailQueue
  }

  /**
   * What was done for one item, in order. Usually one outcome; a correction followed by recovery
   * of what is still owed is two.
   */
  async reconcileItem(item: StuckWork): Promise<ReconcileOutcome[]> {
    const queue = this.queueFor(item)
    if (!queue || !this.redis)
      throw new Error(`No queue for ${item.kind} on ${item.channel ?? '-'}`)

    const job = await queue.getJob(item.jobId)
    const state = job ? await job.getState() : null
    if (state && LIVE_JOB_STATES.has(state)) return ['in-progress']

    // A plain send is replaced by re-running ingestion; while that runs, it is in hand.
    if (item.kind === 'delivery' && (await this.ingestionLive(item.notifyId)))
      return ['in-progress']

    const done: ReconcileOutcome[] = []
    if (await this.correctDelivered(item)) {
      done.push('corrected')
      if (await this.settledByCorrection(item)) return done
    }

    const key = attemptsKey(item)
    const attempt = await this.redis.incr(key)
    await this.redis.expire(key, ATTEMPTS_TTL_SECONDS)
    if (attempt > MAX_RECOVERY_ATTEMPTS) {
      await this.giveUp(item, attempt - 1)
      return [...done, 'gave-up']
    }

    if (job && state === 'failed') {
      this.logger.warn(
        `[${item.notifyId}] Retrying failed ${item.kind} ${item.jobId} (recovery ${attempt}/${MAX_RECOVERY_ATTEMPTS}): ${job.failedReason ?? 'no reason'}`,
      )
      await job.retry()
      return [...done, 'retried']
    }

    await this.replaceJob(item, queue, job)
    this.logger.warn(
      `[${item.notifyId}] Re-queued ${item.kind} ${item.jobId} with no job (recovery ${attempt}/${MAX_RECOVERY_ATTEMPTS})`,
    )
    return [...done, 'requeued']
  }

  /** Finished or gone while work is still owed: replace it. */
  private async replaceJob(item: StuckWork, queue: Queue, job: Job | undefined): Promise<void> {
    if (job) await job.remove().catch(() => undefined)
    if (item.kind !== 'batch') {
      await this.reingest(item)
      return
    }
    const { data, priority } = await this.rebuildBatchJob(item)
    await queue.add(queue.name, data, {
      jobId: item.jobId,
      ...DELIVERY_JOB_OPTIONS,
      priority,
    })
  }

  /** The rows a batch or plain-send item still owes. */
  private owedRows(item: StuckWork): FindOptionsWhere<NotificationRequestDetail> {
    return {
      notificationRequestId: item.notifyId,
      ...(item.kind === 'batch' && { batchId: item.batchId }),
      ...(item.kind === 'delivery' && { batchId: IsNull(), channel: item.channel }),
      status: In(IN_FLIGHT_DETAIL_STATUSES),
    }
  }

  /**
   * Mark sent the item's in-flight rows that carry a provider_response_id: it is written only once
   * the provider has accepted the message, so those rows were delivered and must not be sent
   * again. A row that looks in flight but was delivered means something overwrote its status - a
   * bug to find - so this logs at error level. The number of rows corrected; only batch and
   * plain-send work has rows.
   */
  private async correctDelivered(item: StuckWork): Promise<number> {
    if (item.kind !== 'batch' && item.kind !== 'delivery') return 0
    const { affected } = await this.detailRepository.update(
      { ...this.owedRows(item), providerResponseId: Not(IsNull()) },
      { status: 'sent', updatedBy: 'delivery-reconciler' },
    )
    if (affected) {
      this.logger.error(
        `[${item.notifyId}] ${affected} in-flight row(s) already delivered; corrected to sent, not re-sent (kind=${item.kind}, job=${item.jobId})`,
      )
    }
    return affected ?? 0
  }

  /**
   * Whether a correction left the item owing nothing, so there is nothing to recover. If the whole
   * request then owes nothing, it is settled the way its delivery job would have settled it,
   * unless it has already been given a final status.
   */
  private async settledByCorrection(item: StuckWork): Promise<boolean> {
    if ((await this.detailRepository.count({ where: this.owedRows(item) })) > 0) return false
    const inFlight = await this.detailRepository.count({
      where: { notificationRequestId: item.notifyId, status: In(IN_FLIGHT_DETAIL_STATUSES) },
    })
    if (inFlight > 0) return true
    const request = await this.requestRepository.findOne({
      where: { id: item.notifyId },
      select: { id: true, status: true },
    })
    if (!request || !UNFINISHED_REQUEST_STATUSES.has(request.status)) return true
    const failed = await this.detailRepository.count({
      where: { notificationRequestId: item.notifyId, status: 'failed' },
    })
    await this.notificationService.update(item.notifyId, item.tenantId, {
      status: failed > 0 ? NotificationStatus.PARTIALLY_COMPLETED : NotificationStatus.COMPLETED,
      updatedBy: 'delivery-reconciler',
    })
    if (failed > 0) await this.logSettledWithFailures(item, failed)
    return true
  }

  /**
   * The failure line a finishing job writes when it settles a request short of COMPLETED, which
   * the channel's sending-failures alert counts. No success line: the worker wrote one when the
   * provider accepted the message, and a second would count that send twice.
   */
  private async logSettledWithFailures(item: StuckWork, failed: number): Promise<void> {
    if (item.channel !== NotificationChannel.EMAIL && item.channel !== NotificationChannel.SMS)
      return
    const sent = await this.detailRepository.count({
      where: { notificationRequestId: item.notifyId, status: 'sent' },
    })
    this.structuredLogger?.logNotificationFailure(
      item.notifyId,
      item.tenantId,
      item.channel === NotificationChannel.EMAIL ? 'email' : 'sms',
      `${failed} of ${failed + sent} recipients failed`,
      undefined,
      DeliveryReconcilerService.name,
    )
  }

  private async ingestionLive(notifyId: string): Promise<boolean> {
    const job = await this.ingestionQueue?.getJob(notifyId)
    return !!job && LIVE_JOB_STATES.has(await job.getState())
  }

  /**
   * Run ingestion for the request again, from the stored request. A finished ingestion job of the
   * same id is removed first, or BullMQ would treat the add as a duplicate and do nothing. A
   * scheduled send keeps its delay. A request recovered from PENDING then moves on as acceptance
   * would have moved it - to SCHEDULED or QUEUED - so it leaves this finder.
   */
  private async reingest(item: StuckWork): Promise<void> {
    if (!this.ingestionQueue) throw new Error('No ingestion queue')
    const request = await this.requestRepository.findOne({
      where: { id: item.notifyId },
      select: { id: true, tenantId: true, payload: true, createdAt: true },
    })
    if (!request) throw new Error('Notification request not found')

    const job = ingestionJobFromRequest(request)
    const delay = delayUntilScheduled(job)
    const previous = await this.ingestionQueue.getJob(item.notifyId)
    if (previous) await previous.remove().catch(() => undefined)
    await this.ingestionQueue.add(this.ingestionQueue.name, job, {
      jobId: item.notifyId,
      ...INGESTION_JOB_OPTIONS,
      priority: await this.priorityFor(request.tenantId, request.payload, !!job.mailMerge),
      ...(delay > 0 && { delay }),
    })

    if (item.kind === 'pending') {
      await this.notificationService.update(item.notifyId, item.tenantId, {
        status: delay > 0 ? NotificationStatus.SCHEDULED : NotificationStatus.QUEUED,
        updatedBy: 'delivery-reconciler',
      })
    }
  }

  /**
   * The batch's job as ingestion queued it: shared content and params, recipients left in
   * Postgres. Its priority is the merge's, from the stored request.
   */
  private async rebuildBatchJob(
    item: StuckWork,
  ): Promise<{ data: DeliveryJobPayload; priority: number }> {
    const request = await this.requestRepository.findOne({
      where: { id: item.notifyId },
      select: { id: true, payload: true },
    })
    if (!request) throw new Error('Parent notification request not found')

    const channel = item.channel as NotificationChannel
    const mailMergeData = mergeContentFromRequest(request.payload, channel)
    const data: DeliveryJobPayload = {
      notifyId: item.notifyId,
      tenantId: item.tenantId,
      channel,
      request: { templateId: mailMergeData.content?.templateId } as DeliveryJobPayload['request'],
      payload: {} as DeliveryJobPayload['payload'],
      attempt: 0,
      mailMerge: true,
      batchId: item.batchId,
      mailMergeData,
    }
    const priority = await this.priorityFor(item.tenantId, request.payload, true)
    return { data, priority }
  }

  /** The priority acceptance gives this stored request. */
  private async priorityFor(
    tenantId: string,
    payload: unknown,
    mailMerge: boolean,
  ): Promise<number> {
    const lanes = await priorityLanesEnabled(this.featureFlagService, tenantId)
    return jobPriority(
      requestPriority(payload as NotifySimpleRequest, mailMerge, lanes),
      this.configService,
    )
  }

  /**
   * Stop recovering work that keeps failing: mark what it still owes failed and settle the
   * request's status the way a finishing job would, so the send ends visibly.
   */
  private async giveUp(item: StuckWork, attempts: number): Promise<void> {
    await this.detailRepository.update(this.owedRows(item), {
      status: 'failed',
      errorMessage: `Not delivered: the ${item.kind} failed ${attempts} recovery attempt(s)`,
      lastAttemptAt: new Date(),
      updatedBy: 'delivery-reconciler',
    })
    this.logger.error(
      `[${item.notifyId}] Gave up on ${item.kind} ${item.jobId} after ${attempts} recovery attempt(s); what it owed is marked failed`,
    )

    const remaining = await this.detailRepository.count({
      where: { notificationRequestId: item.notifyId, status: In(IN_FLIGHT_DETAIL_STATUSES) },
    })
    if (remaining > 0) return
    const sent = await this.detailRepository.count({
      where: { notificationRequestId: item.notifyId, status: 'sent' },
    })
    await this.notificationService.update(item.notifyId, item.tenantId, {
      status: sent > 0 ? NotificationStatus.PARTIALLY_COMPLETED : NotificationStatus.FAILED,
      updatedBy: 'delivery-reconciler',
    })
    // The send failure line the delivery alerts count. Only batch and delivery work carry a
    // channel; a request that never fanned out is not attributed to one.
    if (item.channel === NotificationChannel.EMAIL || item.channel === NotificationChannel.SMS) {
      this.structuredLogger?.logNotificationFailure(
        item.notifyId,
        item.tenantId,
        item.channel === NotificationChannel.EMAIL ? 'email' : 'sms',
        `Not delivered: the ${item.kind} failed ${attempts} recovery attempt(s)`,
        undefined,
        DeliveryReconcilerService.name,
      )
    }
  }
}
