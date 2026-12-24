import { describe, it, expect, vi, beforeEach } from 'vitest'
import { recordError } from '../shutdown-diagnostics'
import { StructuredLoggerService } from './structured-logger.service'

vi.mock('../shutdown-diagnostics', () => ({ recordError: vi.fn() }))

/**
 * Classes log through Nest's `new Logger(ClassName)`, which hands every error() call to this
 * service with the class name appended: `logger.error(msg)` arrives as
 * `error(msg, undefined, 'ClassName')`, and `logger.error(msg, x)` as `error(msg, x, 'ClassName')`.
 */
describe('StructuredLoggerService.error', () => {
  let service: StructuredLoggerService
  let write: ReturnType<typeof vi.fn>
  const entry = () => write.mock.calls[0][1]

  beforeEach(() => {
    vi.mocked(recordError).mockClear()
    service = new StructuredLoggerService()
    write = vi.fn()
    ;(service as unknown as { logger: { log: typeof write } }).logger.log = write
  })

  it('keeps the class name when Nest passes only a message', () => {
    service.error('it broke', undefined, 'DeliveryReconcilerService')

    expect(entry()).toMatchObject({ message: 'it broke', context: 'DeliveryReconcilerService' })
    expect(recordError).toHaveBeenCalledWith(
      expect.objectContaining({ context: 'DeliveryReconcilerService' }),
    )
  })

  it('keeps the class name and the stack when Nest passes a stack string', () => {
    service.error('it broke', 'Error: boom\n    at x', 'DeliveryReconcilerService')

    expect(entry()).toMatchObject({
      context: 'DeliveryReconcilerService',
      stack: 'Error: boom\n    at x',
    })
  })

  it('keeps the class name and the fields when Nest passes an object', () => {
    service.error('it broke', { tenantId: 't-1' }, 'S3AttachmentStorageService')

    expect(entry()).toMatchObject({ context: 'S3AttachmentStorageService', tenantId: 't-1' })
  })

  it("lets an object's own context name the source", () => {
    service.error('it broke', { context: 'EmailDeliveryWorker' }, 'StructuredLoggerService')

    expect(entry()).toMatchObject({ context: 'EmailDeliveryWorker' })
  })

  it('logs an Error passed by Nest, with its message and stack', () => {
    const cause = new Error('the real cause')
    service.error('Failed to fetch status codes', cause, 'CodeTablesService')

    expect(entry()).toMatchObject({
      message: 'Failed to fetch status codes',
      context: 'CodeTablesService',
      error: { name: 'Error', message: 'the real cause', stack: cause.stack },
    })
    expect(recordError).toHaveBeenCalledWith(
      expect.objectContaining({ context: 'CodeTablesService', stack: cause.stack }),
    )
  })

  it('leaves a direct structured call unchanged', () => {
    service.logNotificationFailure('n-1', 't-1', 'email', 'rejected', 12, 'EmailDeliveryWorker')

    expect(entry()).toMatchObject({
      context: 'EmailDeliveryWorker',
      notificationId: 'n-1',
      error: 'rejected',
    })
  })

  it('falls back to the default context when no class name is given', () => {
    service.error('it broke')

    expect(entry()).toMatchObject({ context: 'Application' })
  })
})
