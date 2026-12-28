import { Injectable, Inject } from '@nestjs/common'
import { ITemplateRendererRegistry } from '../../adapters/interfaces'
import type { RenderedEmail, RenderedSms, TemplateDefinition } from '../../adapters/interfaces'
import type { NotifyContent } from '../../api/notify/schemas/notify-content'
import { sanitizeEmailHtml } from './sanitize-email-html'
import { TEMPLATE_RENDERER_REGISTRY_TOKEN } from './tokens'

/**
 * Service to render inline templates (content provided directly in the request)
 * Uses the same renderer infrastructure as template-based renders
 */
@Injectable()
export class InlineRenderingService {
  constructor(
    @Inject(TEMPLATE_RENDERER_REGISTRY_TOKEN)
    private readonly rendererRegistry: ITemplateRendererRegistry,
  ) {}

  /**
   * Render email content inline with the specified renderer
   * @param content Content object with body, subject, and renderer
   * @param params Template variables for rendering
   * @param options.keepParamShapes Pass params to the renderer as they are, keeping nested objects
   *   and lists, as a stored template is rendered. Otherwise they are flattened to strings.
   * @returns Rendered email with subject and body
   */
  async renderEmail(
    content: NotifyContent,
    params: Record<string, unknown> = {},
    options: { keepParamShapes?: boolean } = {},
  ): Promise<RenderedEmail> {
    if (!content.renderer) {
      throw new Error('Renderer must be specified in content for inline rendering')
    }

    const renderer = this.rendererRegistry.getRenderer(content.renderer)

    // Create inline template definition from content
    const inlineTemplate: TemplateDefinition = {
      id: '__inline__',
      name: '__inline_email__',
      type: 'email',
      subject: content.subject || 'Notification',
      body: content.body || '',
      active: true,
    }

    // Convert params to strings (template renderers expect string values)
    const stringParams = options.keepParamShapes
      ? params
      : this.normalizeParams(params, content.renderer)

    const rendered = await renderer.renderEmail({
      template: inlineTemplate,
      personalisation: stringParams,
      defaultSubject: 'Notification',
    })

    // The boundary sanitiser on NotifyContent.body ran before this, so it saw the template rather
    // than the values substituted into it: Handlebars and Mustache escape `{{value}}` but not
    // `{{{value}}}`, and the legacy engine escapes nothing. Sanitising the finished body closes
    // that. The pass is idempotent, so markup the boundary already accepted survives unchanged,
    // and the delivery worker adds the configured email logo after rendering.
    //
    // The subject is not HTML: it reaches the recipient as a header, where markup is literal text.
    return content.bodyType === 'html'
      ? { ...rendered, body: sanitizeEmailHtml(rendered.body) }
      : rendered
  }

  /**
   * Render SMS content inline with the specified renderer
   * @param content Content object with body and renderer
   * @param params Template variables for rendering
   * @param options.keepParamShapes Pass params to the renderer as they are, keeping nested objects
   *   and lists, as a stored template is rendered. Otherwise they are flattened to strings.
   * @returns Rendered SMS with body
   */
  async renderSms(
    content: NotifyContent,
    params: Record<string, unknown> = {},
    options: { keepParamShapes?: boolean } = {},
  ): Promise<RenderedSms> {
    if (!content.renderer) {
      throw new Error('Renderer must be specified in content for inline rendering')
    }

    const renderer = this.rendererRegistry.getRenderer(content.renderer)

    // Create inline template definition from content
    const inlineTemplate: TemplateDefinition = {
      id: '__inline__',
      name: '__inline_sms__',
      type: 'sms',
      body: content.body || '',
      active: true,
    }

    // Convert params to strings (template renderers expect string values)
    const stringParams = options.keepParamShapes
      ? params
      : this.normalizeParams(params, content.renderer)

    return renderer.renderSms({
      template: inlineTemplate,
      personalisation: stringParams,
    })
  }

  /**
   * Render message app content inline with the specified renderer
   * @param content Content object with body and renderer
   * @param params Template variables for rendering
   * @returns Rendered message with body
   */
  async renderMsgApp(
    content: NotifyContent,
    params: Record<string, unknown> = {},
  ): Promise<{ body: string }> {
    // Message apps typically use the same rendering as SMS
    return this.renderSms(content, params)
  }

  /**
   * Normalize params by converting all values to strings
   * Template engines work with string values for interpolation
   *
   * The legacy GC Notify engine is the exception: it renders an array as a list, so arrays are
   * passed through to it rather than stringified. The other engines keep today's behaviour.
   */
  private normalizeParams(
    params: Record<string, unknown>,
    renderer: NotifyContent['renderer'],
  ): Record<string, unknown> {
    const normalized: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(params)) {
      if (value === null || value === undefined) {
        normalized[key] = ''
      } else if (typeof value === 'string') {
        normalized[key] = value
      } else if (Array.isArray(value) && renderer === 'legacy_gc_notify') {
        normalized[key] = value
      } else if (typeof value === 'object') {
        normalized[key] = JSON.stringify(value)
      } else {
        normalized[key] = String(value)
      }
    }
    return normalized
  }
}
