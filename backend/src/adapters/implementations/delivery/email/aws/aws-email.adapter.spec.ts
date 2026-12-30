import { BadGatewayException, BadRequestException, Logger } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { ConfigService } from '@nestjs/config'
import {
  AwsEmailTransport,
  SES_MAX_RECIPIENTS,
} from '../../../../../../src/adapters/implementations/delivery/email/aws/aws-email.adapter'
import type { SendEmailOptions } from '../../../../../../src/adapters/interfaces'
import { TransientDeliveryError } from '../../../../../../src/adapters/delivery-errors'
import { AwsPacedRetryStrategy } from '../../../../../../src/adapters/implementations/delivery/aws-paced-retry-strategy'
import {
  EmailPacingError,
  EmailSendPacer,
} from '../../../../../../src/adapters/implementations/delivery/email/email-send-pacer'

const mockClientSend = vi.fn()
const mockClientConfig = vi.fn()
vi.mock('@aws-sdk/client-sesv2', () => ({
  SESv2Client: class {
    constructor(config: unknown) {
      mockClientConfig(config)
    }
    send = mockClientSend
  },
  SendEmailCommand: class {
    constructor(readonly input: unknown) {}
  },
}))

/** An AWS SDK ServiceException carries its HTTP status on `$metadata`. */
const awsError = (name: string, message: string, httpStatusCode: number) =>
  Object.assign(new Error(message), { name, $metadata: { httpStatusCode } })

const sentInput = () => mockClientSend.mock.calls[0][0].input

/** The shape the email worker sends. */
const channel = (overrides: Record<string, unknown> = {}) =>
  ({
    recipients: { to: ['jane@example.com'] },
    content: { subject: 'Hello', body: '**Hi**', bodyType: 'markdown' },
    ...overrides,
  }) as unknown as SendEmailOptions

describe('AwsEmailTransport', () => {
  const waitForSlot = vi.fn()

  async function createModule(
    credentialsDir?: string,
    configurationSet?: string,
  ): Promise<AwsEmailTransport> {
    const get = vi.fn((key: string) => {
      if (key === 'awsEmail.credentialsDir') return credentialsDir
      if (key === 'awsEmail.configurationSet') return configurationSet
      if (key === 'awsEmail.region') return 'ca-central-1'
      if (key === 'awsEmail.from') return 'notify_noreply@notify.gov.bc.ca'
      return undefined
    })
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AwsEmailTransport,
        { provide: ConfigService, useValue: { get } },
        { provide: EmailSendPacer, useValue: { waitForSlot } },
      ],
    }).compile()
    return module.get(AwsEmailTransport)
  }

  const configured = () => createModule('/run/secrets/aws-sms')

  beforeEach(() => {
    mockClientSend.mockReset()
    mockClientConfig.mockReset()
    waitForSlot.mockReset().mockResolvedValue(undefined)
    mockClientSend.mockResolvedValue({ MessageId: 'ses-123' })
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('exposes name as aws', async () => {
    expect((await configured()).name).toBe('aws')
  })

  it('builds the client to read its access key from the mounted Secret, with a timeout', async () => {
    await configured()
    expect(mockClientConfig).toHaveBeenCalledWith({
      region: 'ca-central-1',
      credentials: expect.any(Function),
      // Throttling is retried through the pacer, not by the SDK.
      retryStrategy: expect.any(AwsPacedRetryStrategy),
      requestHandler: expect.objectContaining({ requestTimeout: expect.any(Number) }),
    })
  })

  it('logs instead of sending when no credentials directory is configured', async () => {
    const result = await (await createModule()).send(channel())

    expect(mockClientSend).not.toHaveBeenCalled()
    expect(result.providerResponse).toBe('logged')
  })

  it('sends the worker channel shape as one message, with markdown rendered to HTML', async () => {
    const transport = await configured()

    const result = await transport.send(
      channel({ recipients: { to: ['a@example.com'], cc: ['b@example.com'], bcc: [] } }),
    )

    expect(result).toEqual({ messageId: 'ses-123', providerResponse: 'ses-123' })
    const input = sentInput()
    expect(input.FromEmailAddress).toBe('notify_noreply@notify.gov.bc.ca')
    expect(input.Destination).toEqual({
      ToAddresses: ['a@example.com'],
      CcAddresses: ['b@example.com'],
    })
    expect(input.Content.Simple.Subject).toEqual({ Data: 'Hello', Charset: 'UTF-8' })
    expect(input.Content.Simple.Body.Html.Data).toContain('<strong>Hi</strong>')
    expect(input.Content.Simple.Body.Text).toBeUndefined()
  })

  it('sends a text body as text and an html body unchanged', async () => {
    const transport = await configured()

    await transport.send(channel({ content: { subject: 'S', body: 'plain', bodyType: 'text' } }))
    await transport.send(channel({ content: { subject: 'S', body: '<p>x</p>', bodyType: 'html' } }))

    const [[text], [html]] = mockClientSend.mock.calls
    expect(text.input.Content.Simple.Body).toEqual({ Text: { Data: 'plain', Charset: 'UTF-8' } })
    expect(html.input.Content.Simple.Body).toEqual({ Html: { Data: '<p>x</p>', Charset: 'UTF-8' } })
  })

  it('accepts the flat shape and uses a caller-supplied from and reply-to', async () => {
    const transport = await configured()

    await transport.send({
      to: 'x@example.com',
      subject: 'S',
      body: 'B',
      bodyType: 'text',
      from: 'sender@gov.bc.ca',
      replyTo: 'reply@gov.bc.ca',
    })

    const input = sentInput()
    expect(input.Destination).toEqual({ ToAddresses: ['x@example.com'] })
    expect(input.FromEmailAddress).toBe('sender@gov.bc.ca')
    expect(input.ReplyToAddresses).toEqual(['reply@gov.bc.ca'])
  })

  it('tags the message with its tenant and notification', async () => {
    const transport = await configured()

    await transport.send(channel({ tags: { tenantId: 'tenant-1', notifyId: 'notify-1' } }))

    expect(sentInput().EmailTags).toEqual([
      { Name: 'tenant_id', Value: 'tenant-1' },
      { Name: 'notify_id', Value: 'notify-1' },
    ])
  })

  it('sends no tags when none are given', async () => {
    await (await configured()).send(channel())

    expect(sentInput()).not.toHaveProperty('EmailTags')
  })

  it('names the configured configuration set', async () => {
    await (await createModule('/run/secrets/aws-email', 'notify-dev')).send(channel())

    expect(sentInput().ConfigurationSetName).toBe('notify-dev')
  })

  it('sends without a configuration set when none is configured', async () => {
    await (await configured()).send(channel())

    expect(sentInput()).not.toHaveProperty('ConfigurationSetName')
  })

  it('attaches only attach-method files', async () => {
    const transport = await configured()

    await transport.send(
      channel({
        attachments: [
          {
            filename: 'a.pdf',
            content: Buffer.from('pdf'),
            contentType: 'application/pdf',
            sendingMethod: 'attach',
          },
          { filename: 'b.txt', content: 'text', sendingMethod: 'attach' },
          { filename: 'c.pdf', content: 'ignored', sendingMethod: 'link' },
        ],
      }),
    )

    const attachments = sentInput().Content.Simple.Attachments
    expect(attachments).toHaveLength(2)
    expect(attachments[0]).toMatchObject({
      FileName: 'a.pdf',
      ContentType: 'application/pdf',
      ContentDisposition: 'ATTACHMENT',
    })
    expect(Buffer.from(attachments[1].RawContent).toString()).toBe('text')
    expect(attachments[1].ContentType).toBe('application/octet-stream')
  })

  it('rejects a message with no recipients, subject or body before calling SES', async () => {
    const transport = await configured()

    await expect(transport.send(channel({ recipients: { to: [] } }))).rejects.toThrow(
      BadRequestException,
    )
    await expect(transport.send(channel({ content: { subject: '', body: 'b' } }))).rejects.toThrow(
      /subject/,
    )
    await expect(transport.send(channel({ content: { subject: 's', body: '' } }))).rejects.toThrow(
      /body/,
    )
    expect(mockClientSend).not.toHaveBeenCalled()
  })

  it('rejects more recipients than SES accepts in one message', async () => {
    const transport = await configured()
    const to = Array.from({ length: SES_MAX_RECIPIENTS + 1 }, (_, i) => `r${i}@example.com`)

    await expect(transport.send(channel({ recipients: { to } }))).rejects.toThrow(/exceeds/)
    expect(mockClientSend).not.toHaveBeenCalled()
  })

  it('waits for one send slot per recipient, Cc and Bcc included, before sending', async () => {
    const transport = await configured()

    await transport.send(
      channel({
        recipients: {
          to: ['a@example.com', 'b@example.com'],
          cc: ['c@example.com'],
          bcc: ['d@example.com'],
        },
      }),
    )

    expect(waitForSlot).toHaveBeenCalledWith(4)
    expect(waitForSlot.mock.invocationCallOrder[0]).toBeLessThan(
      mockClientSend.mock.invocationCallOrder[0],
    )
  })

  it('leaves the work owed without calling SES when the send rate is fully booked', async () => {
    const transport = await configured()
    waitForSlot.mockRejectedValueOnce(new EmailPacingError())

    await expect(transport.send(channel())).rejects.toBeInstanceOf(EmailPacingError)
    expect(mockClientSend).not.toHaveBeenCalled()
  })

  it('does not pace a send it only logs', async () => {
    await (await createModule()).send(channel())

    expect(waitForSlot).not.toHaveBeenCalled()
  })

  it('treats throttling and SES outages as transient, so the work stays owed', async () => {
    const transport = await configured()
    mockClientSend.mockRejectedValueOnce(awsError('TooManyRequestsException', 'slow down', 429))
    mockClientSend.mockRejectedValueOnce(awsError('InternalFailure', 'oops', 500))

    await expect(transport.send(channel())).rejects.toBeInstanceOf(TransientDeliveryError)
    await expect(transport.send(channel())).rejects.toBeInstanceOf(TransientDeliveryError)
  })

  it('fails a rejected message permanently, naming the SES error', async () => {
    const transport = await configured()
    mockClientSend.mockRejectedValueOnce(
      awsError('MessageRejected', 'Email address is not verified', 400),
    )
    mockClientSend.mockRejectedValueOnce(awsError('AccessDeniedException', 'not allowed', 403))

    await expect(transport.send(channel())).rejects.toThrow(
      new BadRequestException('AWS SES MessageRejected: Email address is not verified'),
    )
    await expect(transport.send(channel())).rejects.toBeInstanceOf(BadGatewayException)
  })
})
