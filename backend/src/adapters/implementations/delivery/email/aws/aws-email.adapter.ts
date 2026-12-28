import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  SESv2Client,
  SendEmailCommand,
  type Attachment,
  type Body,
  type MessageTag,
} from '@aws-sdk/client-sesv2'
import { transientFromProviderError } from '../../../../delivery-errors'
import { describeError } from '../../../../../common/utils/describe-error'
import { toEmailHtml } from '../../../../../services/rendering/email-body-html'
import { IEmailTransport, SendEmailOptions, SendEmailResult } from '../../../../interfaces'
import { mountedAccessKeyProvider } from '../../sms/aws/aws-sms-credentials'
import { AwsPacedRetryStrategy } from '../../aws-paced-retry-strategy'
import { EmailSendPacer } from '../email-send-pacer'

/** SES rejects a message with more than 50 recipients across To, Cc and Bcc. */
export const SES_MAX_RECIPIENTS = 50

/**
 * SES answers in well under a second; without a deadline a connection that never answers holds
 * a worker slot indefinitely. The SDK retries a timeout and 5xx; throttling comes back at once,
 * to be retried through the pacer.
 */
const REQUEST_TIMEOUT_MS = 30_000
const CONNECTION_TIMEOUT_MS = 5_000

type BodyType = SendEmailOptions['bodyType']

/** The worker sends a NotifyEmailChannel (`recipients.to`, `content.subject`) rather than the flat shape. */
type EmailSendInput = SendEmailOptions & {
  recipients?: { to?: string | string[]; cc?: string[]; bcc?: string[] }
  content?: { subject?: string; body?: string; bodyType?: BodyType }
}

interface EmailMessage {
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  bodyType: BodyType
}

const toArray = (value: string | string[] | undefined): string[] => {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function readMessage(options: EmailSendInput): EmailMessage {
  const { recipients, content } = options
  if (recipients && typeof recipients === 'object' && !Array.isArray(recipients)) {
    return {
      to: toArray(recipients.to),
      cc: recipients.cc ?? [],
      bcc: recipients.bcc ?? [],
      subject: content?.subject ?? '',
      body: content?.body ?? '',
      bodyType: content?.bodyType,
    }
  }
  return {
    to: toArray(options.to),
    cc: [],
    bcc: [],
    subject: options.subject,
    body: options.body,
    bodyType: options.bodyType,
  }
}

function validateMessage(message: EmailMessage): void {
  if (message.to.length === 0) {
    throw new BadRequestException('AWS SES: "to" recipients are required')
  }
  if (!message.subject) throw new BadRequestException('AWS SES: "subject" is required')
  if (!message.body) throw new BadRequestException('AWS SES: "body" is required')
  const count = message.to.length + message.cc.length + message.bcc.length
  if (count > SES_MAX_RECIPIENTS) {
    throw new BadRequestException(
      `AWS SES: ${count} recipients exceeds the limit of ${SES_MAX_RECIPIENTS} per message`,
    )
  }
}

/** Markdown, or omitted, is rendered the same way the preview endpoints render it. */
function toSesBody(body: string, bodyType: BodyType): Body {
  if (bodyType === 'text') return { Text: { Data: body, Charset: 'UTF-8' } }
  const html = bodyType === 'html' ? body : toEmailHtml(body, 'markdown')
  return { Html: { Data: html, Charset: 'UTF-8' } }
}

function toSesAttachments(attachments: SendEmailOptions['attachments']): Attachment[] | undefined {
  const attached = attachments?.filter((a) => a.sendingMethod === 'attach') ?? []
  if (attached.length === 0) return undefined
  return attached.map((a) => ({
    RawContent: typeof a.content === 'string' ? Buffer.from(a.content, 'utf-8') : a.content,
    FileName: a.filename,
    ContentType: a.contentType || 'application/octet-stream',
    ContentDisposition: 'ATTACHMENT',
    ContentTransferEncoding: 'BASE64',
  }))
}

/** SES echoes these on every event the send raises, and can break its metrics down by them. */
function toSesTags(tags: NonNullable<SendEmailOptions['tags']>): MessageTag[] {
  return [
    { Name: 'tenant_id', Value: tags.tenantId },
    { Name: 'notify_id', Value: tags.notifyId },
  ]
}

/** Amazon SES (the `sesv2` API). */
@Injectable()
export class AwsEmailTransport implements IEmailTransport {
  readonly name = 'aws'
  private readonly logger = new Logger(AwsEmailTransport.name)
  private readonly client: SESv2Client | null = null

  constructor(
    private readonly configService: ConfigService,
    @Optional() private readonly pacer?: EmailSendPacer,
  ) {
    // The key rotates every two days, so it is read from the mounted Secret files rather than
    // from environment variables, which a running pod never sees change.
    const credentialsDir = this.configService.get<string>('awsEmail.credentialsDir')
    if (credentialsDir) {
      this.client = new SESv2Client({
        region: this.configService.get<string>('awsEmail.region'),
        credentials: mountedAccessKeyProvider(credentialsDir),
        retryStrategy: new AwsPacedRetryStrategy(),
        requestHandler: {
          requestTimeout: REQUEST_TIMEOUT_MS,
          connectionTimeout: CONNECTION_TIMEOUT_MS,
        },
      })
    } else {
      this.logger.warn(
        'AWS email credentials directory not configured - email will be logged but not sent',
      )
    }
  }

  async send(options: SendEmailOptions): Promise<SendEmailResult> {
    const message = readMessage(options as EmailSendInput)
    validateMessage(message)

    const from =
      options.from ??
      this.configService.get<string>('awsEmail.from') ??
      this.configService.get<string>('defaults.email.from', 'noreply@localhost')

    if (!this.client) {
      this.logger.log(
        `[Dev mode] Would send email via AWS to ${message.to.length} recipient(s): ${message.subject.slice(0, 50)}`,
      )
      return { messageId: `dev-aws-${Date.now()}`, providerResponse: 'logged' }
    }

    // Where SES publishes this send's delivery events and metrics. A name SES doesn't have fails
    // the send, so it is left off unless configured.
    const configurationSet = this.configService.get<string>('awsEmail.configurationSet')

    const command = new SendEmailCommand({
      FromEmailAddress: from,
      ...(configurationSet && { ConfigurationSetName: configurationSet }),
      Destination: {
        ToAddresses: message.to,
        ...(message.cc.length > 0 && { CcAddresses: message.cc }),
        ...(message.bcc.length > 0 && { BccAddresses: message.bcc }),
      },
      ...(options.replyTo && { ReplyToAddresses: [options.replyTo] }),
      ...(options.tags && { EmailTags: toSesTags(options.tags) }),
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: toSesBody(message.body, message.bodyType),
          Attachments: toSesAttachments(options.attachments),
        },
      },
    })

    try {
      // SES's send rate counts every recipient, Cc and Bcc included.
      await this.pacer?.waitForSlot(message.to.length + message.cc.length + message.bcc.length)
      const response = await this.client.send(command)
      return { messageId: response.MessageId, providerResponse: response.MessageId }
    } catch (error) {
      throw this.toDeliveryError(error)
    }
  }

  /**
   * SES unavailable or throttling: a TransientDeliveryError, so the work is left owed. Anything
   * else - an unverified sender, a rejected message, a bad credential - will fail again as is.
   */
  private toDeliveryError(error: unknown): Error {
    const transient = transientFromProviderError(error, 'AWS SES')
    if (transient) return transient

    const { name, message, $metadata } = (error ?? {}) as {
      name?: string
      message?: string
      $metadata?: { httpStatusCode?: number }
    }
    const detail = `AWS SES ${name ?? 'error'}: ${message ?? describeError(error)}`
    this.logger.error(detail)
    if ($metadata?.httpStatusCode === 400) return new BadRequestException(detail)
    return new BadGatewayException(detail)
  }
}
