export interface SendEmailOptions {
  to: string | string[]
  subject: string
  body: string
  from?: string
  replyTo?: string
  /** Identifiers for the provider to echo on its delivery events, where it supports that. */
  tags?: { tenantId: string; notifyId: string }
  // bodyType determines how adapter should handle the body content:
  // 'text': send as plain text
  // 'markdown': adapter should convert markdown to HTML
  // 'html': send as HTML (assumed already formatted)
  bodyType?: 'text' | 'markdown' | 'html'
  attachments?: Array<{
    filename: string
    content: Buffer | string
    contentType?: string
    sendingMethod: 'attach' | 'link'
  }>
}

export interface SendEmailResult {
  messageId?: string
  providerResponse?: string
}

export interface IEmailTransport {
  readonly name: string
  send(options: SendEmailOptions): Promise<SendEmailResult>
}
