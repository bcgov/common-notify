import type { TestingModule } from '@nestjs/testing'
import { Test } from '@nestjs/testing'
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { TemplatesService } from './templates.service'
import { TemplatesRepository } from './templates.repository'
import { Template } from './entities/template.entity'
import { TemplateEngine } from '../../enum/template-engine.enum'
import { NotificationChannel } from '../../enum/notification-channel.enum'
import { RenderingModule } from '../../services/rendering/rendering.module'
import { TenantsService } from '../admin/tenants/tenants.service'
import { EmailTemplateLayoutService } from './email-template-layout.service'
import { TenantSettingsService } from '../tenant-settings/tenant-settings.service'
import { TenantTutorialService } from '../tenant-tutorial/tenant-tutorial.service'

describe('TemplatesService', () => {
  let service: TemplatesService

  const mockTemplate: Template = {
    id: 'template-123',
    tenantId: 'tenant-123',
    tenant: undefined as any,
    name: 'Welcome Email',
    description: 'Welcome template',
    channelCode: NotificationChannel.EMAIL,
    channel: undefined as any,
    subject: 'Welcome to {{siteName}}!',
    body: 'Hello {{userName}}, welcome!',
    engineCode: TemplateEngine.HANDLEBARS,
    engine: undefined as any,
    bodyType: 'markdown',
    version: 1,
    active: true,
    createdBy: 'user-123',
    createdAt: new Date(),
    updatedBy: 'user-123',
    updatedAt: new Date(),
  }

  const mockMarkdownTemplate: Template = {
    ...mockTemplate,
    bodyType: 'markdown',
    body: '# Welcome {{userName}}\n\nThis is **bold** text with [link](https://example.com)',
  }

  const mockMjmlTemplate: Template = {
    ...mockTemplate,
    subject: 'Welcome {{userName}}',
    body: `
      <mjml>
        <mj-body>
          <mj-section>
            <mj-column>
              <mj-text>Hello {{userName}}</mj-text>
            </mj-column>
          </mj-section>
        </mj-body>
      </mjml>
    `,
    engineCode: TemplateEngine.MJML,
    bodyType: null,
  }

  const mockMjmlSmsTemplate: Template = {
    ...mockTemplate,
    channelCode: NotificationChannel.SMS,
    subject: undefined,
    body: 'Your code is {{code}}',
    engineCode: TemplateEngine.MJML,
    bodyType: null,
  }

  const mockLegacyTemplate: Template = {
    ...mockTemplate,
    subject: 'Order ((orderNumber)) update',
    body: 'Hello ((firstName)), status: ((status))',
    engineCode: TemplateEngine.LEGACY_GC_NOTIFY,
  }

  const mockMustacheTemplate: Template = {
    ...mockTemplate,
    subject: 'Case {{caseNumber}}',
    body: 'Hello {{firstName}}',
    engineCode: TemplateEngine.MUSTACHE,
  }

  const mockRepository = {
    create: vi.fn(),
    update: vi.fn(),
    findById: vi.fn(),
    findByName: vi.fn(),
    findByTenantId: vi.fn(),
    findEventsUsingTemplate: vi.fn(),
    softDelete: vi.fn(),
    createVersion: vi.fn(),
    findPreviousVersion: vi.fn(),
  }

  const mockTenantsService = {
    findOne: vi.fn(),
    findByExternalId: vi.fn(),
    findAll: vi.fn(),
  }

  const mockTenantTutorialService = { recordStep: vi.fn() }
  const mockTenantSettingsService = {
    resolveSenderAddress: vi.fn().mockResolvedValue('noreply@gov.bc.ca'),
  }

  const mockEmailTemplateLayoutService = {
    apply: vi.fn(),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [RenderingModule],
      providers: [
        TemplatesService,
        {
          provide: TemplatesRepository,
          useValue: mockRepository,
        },
        {
          provide: TenantsService,
          useValue: mockTenantsService,
        },
        {
          provide: EmailTemplateLayoutService,
          useValue: mockEmailTemplateLayoutService,
        },
        {
          // The preview reports the address a send would use: the tenant's sender when set,
          // otherwise this config value.
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'ches.from' ? 'noreply@gov.bc.ca' : undefined),
          },
        },
        {
          provide: TenantSettingsService,
          useValue: mockTenantSettingsService,
        },
        { provide: TenantTutorialService, useValue: mockTenantTutorialService },
      ],
    }).compile()

    service = module.get<TemplatesService>(TemplatesService)

    vi.clearAllMocks()
  })

  describe('renderTemplateContent', () => {
    it('should render template and return with markdown bodyType', async () => {
      const result = await service.renderTemplateContent(mockTemplate, {
        userName: 'John',
        siteName: 'MyApp',
      })

      expect(result.subject).toBe('Welcome to MyApp!')
      expect(result.body).toBe('Hello John, welcome!')
      expect(result.bodyType).toBe('markdown')
    })

    it('should render an SMS template as plain text, ignoring the stored bodyType', async () => {
      const smsTemplate: Template = {
        ...mockTemplate,
        channelCode: NotificationChannel.SMS,
        subject: undefined,
        // A legacy row still carrying the old markdown default.
        bodyType: 'markdown',
        body: '*Reminder* for {{userName}} 🎉',
      }

      const result = await service.renderTemplateContent(smsTemplate, { userName: "O'Brien" })

      // Sent verbatim: markdown is not rendered and the apostrophe is not HTML-escaped.
      expect(result.body).toBe("*Reminder* for O'Brien 🎉")
      expect(result.bodyType).toBe('text')
    })

    it('should ignore a markdown bodyType override for SMS', async () => {
      const smsTemplate: Template = {
        ...mockTemplate,
        channelCode: NotificationChannel.SMS,
        subject: undefined,
        body: 'Hi {{userName}}',
      }

      const result = await service.renderTemplateContent(
        smsTemplate,
        { userName: 'Jo' },
        'markdown',
      )

      expect(result.bodyType).toBe('text')
    })

    it('should fall back to html when stored MJML bodyType is null', async () => {
      const result = await service.renderTemplateContent(mockMjmlTemplate, {
        userName: 'John',
      })

      expect(result.subject).toBe('Welcome John')
      expect(result.body).toContain('<!doctype html>')
      expect(result.bodyType).toBe('html')
    })

    it('should render markdown template and return bodyType without converting', async () => {
      const result = await service.renderTemplateContent(mockMarkdownTemplate, {
        userName: 'John',
        siteName: 'MyApp',
      })

      // Body should be raw markdown, not converted to HTML (adapter handles that)
      expect(result.body).toBe(
        '# Welcome John\n\nThis is **bold** text with [link](https://example.com)',
      )
      expect(result.bodyType).toBe('markdown')
      // Should NOT contain HTML tags from markdown conversion
      expect(result.body).not.toContain('<h1>')
      expect(result.body).not.toContain('<strong>')
    })

    it('should render subject without markdown syntax expansion', async () => {
      const result = await service.renderTemplateContent(mockMarkdownTemplate, {
        userName: 'John',
        siteName: 'MyApp',
      })

      // Subject should be plain text, not wrapped in <p> tags or HTML
      expect(result.subject).not.toContain('<p>')
      expect(result.subject).not.toContain('</p>')
      expect(result.subject).not.toContain('<h1>')
    })

    it('should throw when markdown template values are missing', async () => {
      const template: Template = {
        ...mockMarkdownTemplate,
        body: '# Title\n\nHello {{unknownVar}}, welcome!',
      }

      await expect(
        service.renderTemplateContent(template, {
          siteName: 'MyApp',
        }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: unknownVar')
    })

    it('should handle markdown with special characters', async () => {
      const template: Template = {
        ...mockMarkdownTemplate,
        body: '# Title\n\n**Bold** and _italic_ & special chars',
      }

      const result = await service.renderTemplateContent(template, { siteName: 'MyApp' })

      expect(result.body).toContain('**Bold**')
      expect(result.body).toContain('_italic_')
      expect(result.body).toContain('special chars')
      expect(result.bodyType).toBe('markdown')
    })

    it('should handle markdown with code blocks', async () => {
      const template: Template = {
        ...mockMarkdownTemplate,
        body: '# Code Example\n\n```javascript\nconst x = 5;\n```',
      }

      const result = await service.renderTemplateContent(template, { siteName: 'MyApp' })

      expect(result.body).toContain('```javascript')
      expect(result.body).toContain('const x = 5;')
      expect(result.bodyType).toBe('markdown')
    })

    it('should handle markdown with lists', async () => {
      const template: Template = {
        ...mockMarkdownTemplate,
        body: '# Items\n\n- Item 1\n- Item 2\n- Item 3',
      }

      const result = await service.renderTemplateContent(template, { siteName: 'MyApp' })

      expect(result.body).toContain('- Item 1')
      expect(result.body).toContain('- Item 2')
      expect(result.bodyType).toBe('markdown')
    })

    it('should handle markdown with tables', async () => {
      const template: Template = {
        ...mockMarkdownTemplate,
        body: '| Name | Value |\n|------|-------|\n| A | 1 |\n| B | 2 |',
      }

      const result = await service.renderTemplateContent(template, { siteName: 'MyApp' })

      expect(result.body).toContain('| Name | Value |')
      expect(result.body).toContain('| A | 1 |')
      expect(result.bodyType).toBe('markdown')
    })

    it('should preserve undefined personalisation for templates without placeholders', async () => {
      const result = await service.renderTemplateContent({
        ...mockTemplate,
        subject: 'Static subject',
        body: 'Static body',
      })

      expect(result).toHaveProperty('subject')
      expect(result).toHaveProperty('body')
    })

    it('should render stored MJML email templates to HTML', async () => {
      const result = await service.renderTemplateContent(mockMjmlTemplate, {
        userName: 'John',
      })

      expect(result.subject).toBe('Welcome John')
      expect(result.body).toContain('<!doctype html>')
      expect(result.body).toContain('Hello John')
      expect(result.bodyType).toBe('html')
    })

    it('should render stored MJML SMS templates as plain text, never HTML', async () => {
      const result = await service.renderTemplateContent(mockMjmlSmsTemplate, {
        code: '123456',
      })

      expect(result.body).toBe('Your code is 123456')
      expect(result.bodyType).toBe('text')
    })

    it('should throw BadRequestException for missing Legacy GC Notify personalisation', async () => {
      await expect(service.renderTemplateContent(mockLegacyTemplate, {})).rejects.toThrow(
        BadRequestException,
      )
      await expect(service.renderTemplateContent(mockLegacyTemplate, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: firstName, status, orderNumber',
      )
    })

    it('should require the Legacy GC Notify key before ?? fallback text', async () => {
      const template: Template = {
        ...mockLegacyTemplate,
        body: 'Status: ((status??submitted for review))',
        subject: 'Static subject',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: status',
      )
    })

    it('should preserve Legacy GC Notify empty substitution for null values in a preview', async () => {
      const template: Template = {
        ...mockLegacyTemplate,
        subject: 'Static subject',
        body: 'Status: ((status))',
      }

      const result = await service.renderTemplateContent(template, { status: null }, undefined, {
        allowEmptyValues: true,
      })

      expect(result.body).toBe('Status: ')
    })

    it('should pass Legacy GC Notify list values through as arrays, not "a,b" strings', async () => {
      const template: Template = {
        ...mockLegacyTemplate,
        subject: 'Order ((items))',
        body: 'Your order contains:\n\n((items))',
      }

      const result = await service.renderTemplateContent(template, {
        items: ['apples', 'pears', 'plums'],
      })

      // Bullets in the body, an inline sentence in the subject. String(["a","b"]) would have
      // flattened both to "apples,pears,plums".
      expect(result.body).toBe('Your order contains:\n\n\n\n* apples\n* pears\n* plums')
      expect(result.subject).toBe('Order apples, pears and plums')
    })

    it('should throw a clean error when personalisation is null and placeholders are required', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: 'Hello {{firstName}}',
      }

      await expect(service.renderTemplateContent(template, null as any)).rejects.toThrow(
        BadRequestException,
      )
      await expect(service.renderTemplateContent(template, null as any)).rejects.toThrow(
        'Missing personalisation for template ID template-123: firstName',
      )
    })

    it('should throw a clean error when personalisation is undefined and placeholders are required', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: 'Hello {{firstName}}',
      }

      await expect(service.renderTemplateContent(template, undefined)).rejects.toThrow(
        BadRequestException,
      )
      await expect(service.renderTemplateContent(template, undefined)).rejects.toThrow(
        'Missing personalisation for template ID template-123: firstName',
      )
    })

    it('should throw BadRequestException for missing Handlebars personalisation', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Welcome {{siteName}}',
        body: '{{#if isApproved}}Approved{{/if}} for {{caseNumber}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: isApproved, caseNumber, siteName',
      )
    })

    it.each([
      ['an empty string', ''],
      ['a whitespace-only string', '   '],
      ['null', null],
    ])('should reject %s as missing when blank values are not allowed', async (_label, value) => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Hello {{name}}',
        body: 'Status: {{status}}',
      }

      await expect(
        service.renderTemplateContent(template, { name: 'Alice', status: value }, undefined, {
          allowEmptyValues: false,
        }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: status')
    })

    it.each([
      ['an empty string', ''],
      ['null', null],
    ])('should accept %s for a value that is only tested, not printed', async (_label, value) => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: 'Hello {{name}}{{#if notes}}. Notes: {{notes}}{{/if}}',
      }

      const result = await service.renderTemplateContent(template, { name: 'Alice', notes: value })

      expect(result.body).toBe('Hello Alice')
    })

    it('should reject a blank value that is both tested and printed outside the test, when blanks are not allowed', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#unless notes}}No notes.{{/unless}} Notes: {{notes}}',
      }

      await expect(
        service.renderTemplateContent(template, { notes: '' }, undefined, {
          allowEmptyValues: false,
        }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: notes')
    })

    it('should reject a blank value passed to a helper, since the helper prints it, when blanks are not allowed', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: 'Due {{lookup dates dueDate}}',
      }

      await expect(
        service.renderTemplateContent(template, { dates: { soon: 'x' }, dueDate: '' }, undefined, {
          allowEmptyValues: false,
        }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: dueDate')
    })

    it('should report a syntax error before checking personalisation', async () => {
      const template: Template = { ...mockTemplate, subject: 'Hello', body: 'Hi {{first name}}' }

      await expect(service.renderTemplateContent(template, { first: 'Bob' })).rejects.toThrow(
        'Placeholder {{first name}} in body contains a space — use {{first_name}}',
      )
    })

    it('should still require a value that is only tested to be supplied', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#if notes}}Notes: {{notes}}{{/if}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: notes',
      )
    })

    it('should accept a blank Mustache section value and reject a blank printed one when blanks are not allowed', async () => {
      const template: Template = {
        ...mockMustacheTemplate,
        subject: 'Static subject',
        body: 'Hello {{name}}{{#notes}}. Notes: {{notes}}{{/notes}}',
      }
      const strict = { allowEmptyValues: false }

      const result = await service.renderTemplateContent(
        template,
        { name: 'Alice', notes: '' },
        undefined,
        strict,
      )
      expect(result.body).toBe('Hello Alice')

      await expect(
        service.renderTemplateContent(template, { name: '', notes: 'x' }, undefined, strict),
      ).rejects.toThrow('Missing personalisation for template ID template-123: name')
    })

    it('should accept a blank Legacy GC Notify ?? condition and reject a blank printed value when blanks are not allowed', async () => {
      const template: Template = {
        ...mockLegacyTemplate,
        subject: 'Static subject',
        body: 'Hello ((name))((urgent??. This is urgent))',
      }
      const strict = { allowEmptyValues: false }

      const result = await service.renderTemplateContent(
        template,
        { name: 'Alice', urgent: '' },
        undefined,
        strict,
      )
      expect(result.body).toBe('Hello Alice')

      await expect(
        service.renderTemplateContent(template, { name: ' ', urgent: 'yes' }, undefined, strict),
      ).rejects.toThrow('Missing personalisation for template ID template-123: name')
    })

    it.each([
      ['an empty string', ''],
      ['a whitespace-only string', '   '],
      ['null', null],
    ])(
      'should accept %s for a printed value by default, printing nothing',
      async (_label, value) => {
        const template: Template = {
          ...mockTemplate,
          subject: 'Static subject',
          body: 'Status: {{status}}',
        }

        const result = await service.renderTemplateContent(template, { status: value })

        expect(result.body.trim()).toBe('Status:')
        expect(result.bodyType).toBe('markdown')
      },
    )

    it('should accept a blank Legacy GC Notify value by default rather than leave the placeholder', async () => {
      const template: Template = {
        ...mockLegacyTemplate,
        subject: 'Static subject',
        body: 'Hello ((name)).',
      }

      const result = await service.renderTemplateContent(template, { name: '' })

      expect(result.body).toBe('Hello .')
    })

    it('should ignore extra unused personalisation keys', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: 'Hello {{firstName}}',
      }

      const result = await service.renderTemplateContent(template, {
        firstName: 'Test',
        unusedKey: 'extra',
      })

      expect(result.body).toBe('Hello Test')
    })

    it('should validate Handlebars unless arguments', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#unless isBlocked}}Allowed{{/unless}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: isBlocked',
      )
    })

    it('renders a Handlebars bare section given a list without top-level item fields', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#notifications}}{{title}};{{/notifications}}',
      }

      const result = await service.renderTemplateContent(template, {
        notifications: [{ title: 'A' }, { title: 'B' }],
      })

      expect(result.body).toBe('A;B;')
    })

    it('should not require Handlebars variables inside a false #if branch', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#if isSubscribed}}Hello {{name}}{{/if}}',
      }

      const result = await service.renderTemplateContent(template, { isSubscribed: false })

      expect(result.body).toBe('')
    })

    it('should require Handlebars variables inside a true #if branch', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#if isSubscribed}}Hello {{name}}{{/if}}',
      }

      await expect(service.renderTemplateContent(template, { isSubscribed: true })).rejects.toThrow(
        'Missing personalisation for template ID template-123: name',
      )
    })

    it('should validate only the selected Handlebars #if/else branch', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#if isSubscribed}}Hello {{name}}{{else}}Reason: {{reason}}{{/if}}',
      }

      await expect(
        service.renderTemplateContent(template, { isSubscribed: true, reason: 'paused' }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: name')
      await expect(
        service.renderTemplateContent(template, { isSubscribed: false, name: 'Alice' }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: reason')
    })

    it('should apply inverse branch validation for Handlebars #unless', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#unless isSubscribed}}Hello {{name}}{{else}}Subscribed{{/unless}}',
      }

      await expect(
        service.renderTemplateContent(template, { isSubscribed: false }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: name')

      const result = await service.renderTemplateContent(template, { isSubscribed: true })
      expect(result.body).toBe('Subscribed')
    })

    it('should still report a missing Handlebars condition key', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#if isSubscribed}}Hello{{/if}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: isSubscribed',
      )
    })

    it('should preserve Handlebars #each scoping and typed arrays', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Static subject',
        body: '{{#each articles}}{{title}} by {{author}};{{/each}}',
      }

      const emptyResult = await service.renderTemplateContent(template, { articles: [] })
      expect(emptyResult.body).toBe('')

      const populatedResult = await service.renderTemplateContent(template, {
        articles: [{ title: 'One', author: 'Ada' }],
      })
      expect(populatedResult.body).toBe('One by Ada;')
    })

    it('should preserve typed false values for Mustache sections', async () => {
      const template: Template = {
        ...mockMustacheTemplate,
        subject: 'Static subject',
        body: '{{#isSubscribed}}Hello {{name}}{{/isSubscribed}}',
      }

      const result = await service.renderTemplateContent(template, { isSubscribed: false })

      expect(result.body).toBe('')
    })

    it('should apply value-aware Handlebars validation to email subject and body', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: '{{#if includeSubject}}Hello {{subjectName}}{{/if}}',
        body: '{{#if includeBody}}Body for {{bodyName}}{{/if}}',
      }

      await expect(
        service.renderTemplateContent(template, {
          includeSubject: false,
          includeBody: true,
        }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: bodyName')

      await expect(
        service.renderTemplateContent(template, {
          includeSubject: true,
          includeBody: false,
        }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: subjectName')
    })

    it('should throw BadRequestException for missing Mustache personalisation', async () => {
      const template: Template = {
        ...mockMustacheTemplate,
        body: '{{#items}}Item{{/items}} for {{firstName}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: items, firstName, caseNumber',
      )
    })

    it('should not require Mustache section item fields as top-level personalisation keys', async () => {
      const template: Template = {
        ...mockMustacheTemplate,
        subject: '{{#isSubscribed}}Digest{{/isSubscribed}}',
        body: `
          Hello {{name}}
          {{#articles}}
          Article: {{title}}
          By {{author}}
          {{/articles}}
          {{#categories}}
          Category: {{label}}
          {{/categories}}
        `,
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: name, articles, categories, isSubscribed',
      )
    })

    it('should allow Mustache section templates through validation when top-level keys are present', async () => {
      const template: Template = {
        ...mockMustacheTemplate,
        subject: '{{#isSubscribed}}Digest{{/isSubscribed}}',
        body: `
          Hello {{name}}
          {{#articles}}
          Article: {{title}}
          By {{author}}
          {{/articles}}
          {{#categories}}
          Category: {{label}}
          {{/categories}}
        `,
      }

      const result = await service.renderTemplateContent(template, {
        name: 'Alice',
        isSubscribed: true,
        articles: [{ title: 'One', author: 'A' }],
        categories: [{ label: 'News' }],
      })

      expect(result.subject).toBe('Digest')
      expect(result.body).toContain('Hello Alice')
      expect(result.bodyType).toBe('markdown')
    })

    it('should validate MJML placeholders using existing MJML renderer syntax', async () => {
      const template: Template = {
        ...mockMjmlTemplate,
        subject: 'Welcome {{userName}}',
        body: `
          <mjml>
            <mj-body>
              <mj-section>
                <mj-column>
                  <mj-text>{{#if isApproved}}Approved{{/if}} case {{caseNumber}}</mj-text>
                </mj-column>
              </mj-section>
            </mj-body>
          </mjml>
        `,
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: isApproved, caseNumber, userName',
      )
    })

    it('should validate email subject and body placeholders together', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Subject {{subjectKey}}',
        body: 'Body {{bodyKey}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: bodyKey, subjectKey',
      )
    })

    it('should validate only SMS body placeholders', async () => {
      const template: Template = {
        ...mockMustacheTemplate,
        channelCode: NotificationChannel.SMS,
        subject: 'Ignored {{subjectKey}}',
        body: 'SMS {{bodyKey}}',
      }

      await expect(service.renderTemplateContent(template, {})).rejects.toThrow(
        'Missing personalisation for template ID template-123: bodyKey',
      )
    })

    it('should render successfully when all required keys are present', async () => {
      const result = await service.renderTemplateContent(mockMustacheTemplate, {
        firstName: 'Alice',
        caseNumber: 'C-123',
      })

      expect(result.subject).toBe('Case C-123')
      expect(result.body).toBe('Hello Alice')
      expect(result.bodyType).toBe('markdown')
    })

    it('should preserve rendering output when all required keys are present', async () => {
      const template: Template = {
        ...mockTemplate,
        subject: 'Welcome {{siteName}}',
        body: '{{#if isApproved}}Approved{{else}}Pending{{/if}} for {{caseNumber}}',
      }

      const result = await service.renderTemplateContent(template, {
        siteName: 'MyApp',
        isApproved: true,
        caseNumber: 'C-100',
      })

      expect(result.subject).toBe('Welcome MyApp')
      expect(result.body).toBe('Approved for C-100')
      expect(result.bodyType).toBe('markdown')
    })
  })

  describe('getPreviousVersion', () => {
    it('should return the version before the current one', async () => {
      const createdAt = new Date('2026-06-12T12:00:00Z')
      mockRepository.findById.mockResolvedValue({ ...mockTemplate, version: 4 })
      mockRepository.findPreviousVersion.mockResolvedValue({
        id: 'version-3',
        templateId: 'template-123',
        version: 3,
        name: 'New Order Ready',
        subject: 'Pizza Pizza',
        body: 'Hello {{name}}',
        createdBy: 'guid@azureidir',
        createdByName: 'Isabella Samantha',
        createdAt,
      })

      const result = await service.getPreviousVersion('tenant-123', 'template-123')

      expect(mockRepository.findPreviousVersion).toHaveBeenCalledWith('template-123', 4)
      expect(result).toEqual({
        version: 3,
        name: 'New Order Ready',
        subject: 'Pizza Pizza',
        body: 'Hello {{name}}',
        createdByName: 'Isabella Samantha',
        createdAt,
      })
    })

    it("should not read another tenant's history", async () => {
      mockRepository.findById.mockResolvedValue(null)

      await expect(service.getPreviousVersion('other-tenant', 'template-123')).rejects.toThrow(
        NotFoundException,
      )

      expect(mockRepository.findById).toHaveBeenCalledWith('other-tenant', 'template-123')
      expect(mockRepository.findPreviousVersion).not.toHaveBeenCalled()
    })

    it('should 404 when the template has no earlier version', async () => {
      mockRepository.findById.mockResolvedValue({ ...mockTemplate, version: 1 })
      mockRepository.findPreviousVersion.mockResolvedValue(null)

      await expect(service.getPreviousVersion('tenant-123', 'template-123')).rejects.toThrow(
        'has no previous version',
      )
    })
  })

  describe('createTemplate', () => {
    it.each([
      ['body', { subject: 'Hello', body: 'Hi {{first name}}' }],
      ['subject', { subject: 'Hi {{first name}}', body: 'Hello' }],
    ])('should reject a placeholder with a space in the %s', async (field, content) => {
      mockRepository.findByName.mockResolvedValue(null)

      await expect(
        service.createTemplate('tenant-123', {
          name: 'Bad Template',
          channelCode: NotificationChannel.EMAIL,
          engineCode: TemplateEngine.HANDLEBARS,
          ...content,
        }),
      ).rejects.toThrow(
        `Placeholder {{first name}} in ${field} contains a space — use {{first_name}}`,
      )
      expect(mockRepository.create).not.toHaveBeenCalled()
    })

    it('should create template with bodyType field', async () => {
      const createDto = {
        name: 'Test Template',
        description: 'Test',
        channelCode: NotificationChannel.EMAIL,
        subject: 'Subject',
        body: '# Body',
        engineCode: TemplateEngine.HANDLEBARS,
        bodyType: 'markdown' as const,
      }

      mockRepository.create.mockResolvedValue({
        ...mockTemplate,
        ...createDto,
      })
      mockRepository.createVersion.mockResolvedValue({})

      await service.createTemplate('tenant-123', createDto, 'user-123')

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: 'markdown',
        }),
      )

      expect(mockRepository.createVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: 'markdown',
        }),
      )
    })

    it("completes the tenant's create-a-template tutorial step", async () => {
      mockRepository.findByName.mockResolvedValue(null)
      mockRepository.create.mockResolvedValue(mockTemplate)
      mockRepository.createVersion.mockResolvedValue({})

      await service.createTemplate(
        'tenant-123',
        { name: 'Test', channelCode: NotificationChannel.SMS, body: 'Hi' },
        'user-123',
      )

      expect(mockTenantTutorialService.recordStep).toHaveBeenCalledWith(
        'tenant-123',
        'templateCreated',
        'user-123',
      )
    })

    it('should store the display name on the template and its first version', async () => {
      const createDto = {
        name: 'Test Template',
        channelCode: NotificationChannel.EMAIL,
        subject: 'Subject',
        body: 'Body',
      }

      mockRepository.findByName.mockResolvedValue(null)
      mockRepository.create.mockResolvedValue({ ...mockTemplate, ...createDto })
      mockRepository.createVersion.mockResolvedValue({})

      await service.createTemplate('tenant-123', createDto, 'user-123', 'Barrett Falk')

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          createdBy: 'user-123',
          createdByName: 'Barrett Falk',
          updatedByName: 'Barrett Falk',
        }),
      )
      expect(mockRepository.createVersion).toHaveBeenCalledWith(
        expect.objectContaining({ createdBy: 'user-123', createdByName: 'Barrett Falk' }),
      )
    })

    it('should default bodyType to markdown if not provided', async () => {
      const createDto = {
        name: 'Test Template',
        description: 'Test',
        channelCode: NotificationChannel.EMAIL,
        subject: 'Subject',
        body: 'Body',
        engineCode: TemplateEngine.HANDLEBARS,
      }

      mockRepository.create.mockResolvedValue({
        ...mockTemplate,
        ...createDto,
        bodyType: 'markdown',
      })
      mockRepository.createVersion.mockResolvedValue({})

      await service.createTemplate('tenant-123', createDto, 'user-123')

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: 'markdown',
        }),
      )
    })

    it('should store null bodyType for MJML when not provided', async () => {
      const createDto = {
        name: 'MJML Template',
        description: 'Test',
        channelCode: NotificationChannel.EMAIL,
        subject: 'Subject',
        body: '<mjml><mj-body><mj-section><mj-column><mj-text>Hello</mj-text></mj-column></mj-section></mj-body></mjml>',
        engineCode: TemplateEngine.MJML,
      }

      mockRepository.create.mockResolvedValue({
        ...mockTemplate,
        ...createDto,
        bodyType: null,
      })
      mockRepository.createVersion.mockResolvedValue({})

      await service.createTemplate('tenant-123', createDto, 'user-123')

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          engineCode: TemplateEngine.MJML,
          bodyType: null,
        }),
      )

      expect(mockRepository.createVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: null,
        }),
      )
    })
  })

  describe('updateTemplate', () => {
    it('should reject a body Handlebars cannot render, and save nothing', async () => {
      mockRepository.findById.mockResolvedValue({ ...mockTemplate })

      await expect(
        service.updateTemplate('tenant-123', 'template-123', { body: 'Hi {{#if x}}open' }),
      ).rejects.toBeInstanceOf(BadRequestException)
      expect(mockRepository.update).not.toHaveBeenCalled()
    })

    it('should save the display name for the version trigger to copy', async () => {
      mockRepository.findById.mockResolvedValue({ ...mockTemplate })
      mockRepository.update.mockResolvedValue({ ...mockTemplate })

      await service.updateTemplate(
        'tenant-123',
        'template-123',
        { name: 'Renamed' },
        'user-123',
        'Barrett Falk',
      )

      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({ updatedBy: 'user-123', updatedByName: 'Barrett Falk' }),
      )
    })

    it('should return the display name in the response', async () => {
      mockRepository.findById.mockResolvedValue({ ...mockTemplate })
      mockRepository.update.mockResolvedValue({ ...mockTemplate, updatedByName: 'Barrett Falk' })

      const result = await service.updateTemplate(
        'tenant-123',
        'template-123',
        { name: 'Renamed' },
        'user-123',
        'Barrett Falk',
      )

      expect(result.updatedByName).toBe('Barrett Falk')
    })

    it("should clear the previous editor's name when the token carried none", async () => {
      mockRepository.findById.mockResolvedValue({ ...mockTemplate, updatedByName: 'Someone Else' })
      mockRepository.update.mockResolvedValue({ ...mockTemplate })

      await service.updateTemplate('tenant-123', 'template-123', { name: 'Renamed' }, 'user-123')

      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({ updatedBy: 'user-123', updatedByName: null }),
      )
    })

    it('should update bodyType field', async () => {
      const updateDto = {
        bodyType: 'markdown' as const,
      }

      mockRepository.findById.mockResolvedValue(mockTemplate)
      mockRepository.update.mockResolvedValue({
        ...mockTemplate,
        ...updateDto,
      })

      await service.updateTemplate('tenant-123', 'template-123', updateDto, 'user-123')

      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: 'markdown',
        }),
      )
    })

    it('should preserve bodyType when not provided in update', async () => {
      const updateDto = {
        name: 'Updated Name',
      }

      mockRepository.findById.mockResolvedValue(mockMarkdownTemplate)
      mockRepository.update.mockResolvedValue({
        ...mockMarkdownTemplate,
        ...updateDto,
      })

      await service.updateTemplate('tenant-123', 'template-123', updateDto, 'user-123')

      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: 'markdown',
        }),
      )
    })

    it('should clear bodyType when template engine changes to MJML', async () => {
      const updateDto = {
        engineCode: TemplateEngine.MJML,
      }

      mockRepository.findById.mockResolvedValue(mockTemplate)
      mockRepository.update.mockResolvedValue({
        ...mockTemplate,
        ...updateDto,
        bodyType: null,
      })

      await service.updateTemplate('tenant-123', 'template-123', updateDto, 'user-123')

      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({
          engineCode: TemplateEngine.MJML,
          bodyType: null,
        }),
      )
    })
  })

  describe('previewTemplate', () => {
    it('should preview template returning raw markdown with bodyType flag', async () => {
      mockRepository.findById.mockResolvedValue(mockMarkdownTemplate)

      const result = await service.previewTemplate('tenant-123', 'template-123', {
        params: { userName: 'John', siteName: 'MyApp' },
      })

      expect(result.body).toContain('# Welcome John')
      expect(result.body).toContain('**bold**')
      expect(result.bodyType).toBe('markdown')
    })

    it('previews the same from address delivery will resolve for this tenant', async () => {
      mockRepository.findById.mockResolvedValue(mockMarkdownTemplate)
      mockTenantSettingsService.resolveSenderAddress.mockResolvedValueOnce('permits@gov.bc.ca')

      const result = await service.previewTemplate('tenant-123', 'template-123', {
        params: { userName: 'John', siteName: 'MyApp' },
      })

      expect(mockTenantSettingsService.resolveSenderAddress).toHaveBeenCalledWith('tenant-123')
      expect(result.from).toBe('permits@gov.bc.ca')
    })

    it('renders blank values, since a preview is shown while they are still being filled in', async () => {
      mockRepository.findById.mockResolvedValue(mockMarkdownTemplate)

      const result = await service.previewTemplate('tenant-123', 'template-123', {
        params: { userName: '', siteName: 'MyApp' },
      })

      expect(result.body).toContain('# Welcome')
    })

    it('still rejects a placeholder with no key at all', async () => {
      mockRepository.findById.mockResolvedValue(mockMarkdownTemplate)

      await expect(
        service.previewTemplate('tenant-123', 'template-123', { params: { siteName: 'MyApp' } }),
      ).rejects.toThrow('Missing personalisation for template ID template-123: userName')
    })
  })

  describe('previewTemplateBody', () => {
    it('should render email body with subject and markdown bodyType for non-MJML engines', async () => {
      const result = await service.previewTemplateBody({
        body: '# Welcome {{userName}}\n\nThanks for joining!',
        subject: 'Welcome to {{siteName}}!',
        channelCode: NotificationChannel.EMAIL,
        engineCode: TemplateEngine.HANDLEBARS,
        params: { userName: 'John', siteName: 'MyApp' },
      })

      expect(result.channelCode).toBe(NotificationChannel.EMAIL)
      expect(result.subject).toBe('Welcome to MyApp!')
      expect(result.body).toContain('# Welcome John')
      expect(result.body).toContain('Thanks for joining!')
      expect(result.bodyType).toBe('markdown')
    })

    it('should render email MJML body to HTML with html bodyType', async () => {
      const result = await service.previewTemplateBody({
        body: `
          <mjml>
            <mj-body>
              <mj-section>
                <mj-column>
                  <mj-text>Hello {{userName}}</mj-text>
                </mj-column>
              </mj-section>
            </mj-body>
          </mjml>
        `,
        subject: 'Welcome {{userName}}',
        channelCode: NotificationChannel.EMAIL,
        engineCode: TemplateEngine.MJML,
        params: { userName: 'John' },
      })

      expect(result.channelCode).toBe(NotificationChannel.EMAIL)
      expect(result.subject).toBe('Welcome John')
      expect(result.body).toContain('<!doctype html>')
      expect(result.body).toContain('Hello John')
      expect(result.bodyType).toBe('html')
    })

    it('should render SMS body as markdown without a subject', async () => {
      const result = await service.previewTemplateBody({
        body: 'Your code is {{code}}',
        channelCode: NotificationChannel.SMS,
        engineCode: TemplateEngine.HANDLEBARS,
        params: { code: '123456' },
      })

      expect(result.channelCode).toBe(NotificationChannel.SMS)
      expect(result.subject).toBeUndefined()
      expect(result.body).toBe('Your code is 123456')
      expect(result.bodyType).toBe('markdown')
    })

    it('should render nested values and lists as a stored template does, not as JSON strings', async () => {
      const result = await service.previewTemplateBody({
        body: 'Hi {{user.firstName}}{{#each items}} [{{this}}]{{/each}}',
        channelCode: NotificationChannel.SMS,
        engineCode: TemplateEngine.HANDLEBARS,
        params: { user: { firstName: 'Molly' }, items: ['a', 'b'] },
      })

      expect(result.body).toBe('Hi Molly [a] [b]')
    })

    it('should loop over a list in a Mustache section', async () => {
      const result = await service.previewTemplateBody({
        body: '{{#items}}<{{.}}>{{/items}}{{^empty}}none{{/empty}}',
        channelCode: NotificationChannel.SMS,
        engineCode: TemplateEngine.MUSTACHE,
        params: { items: ['a', 'b'], empty: [] },
      })

      expect(result.body).toBe('<a><b>none')
    })

    it('should loop over a list with #each in an MJML body', async () => {
      const result = await service.previewTemplateBody({
        body: `
          <mjml>
            <mj-body>
              <mj-section>
                <mj-column>
                  <mj-text>{{#each address}}<p>{{this}}</p>{{/each}}</mj-text>
                </mj-column>
              </mj-section>
            </mj-body>
          </mjml>
        `,
        subject: 'Address',
        channelCode: NotificationChannel.EMAIL,
        engineCode: TemplateEngine.MJML,
        params: { address: ['123 Main St', 'Victoria BC'] },
      })

      expect(result.body).toContain('<p>123 Main St</p>')
      expect(result.body).toContain('<p>Victoria BC</p>')
    })

    // The preview sends a loop whose body uses names as a list of objects, one per item.
    const notifications = [
      { title: 'Application received', status: 'Complete', address: { city: 'Victoria' } },
      { title: 'Document review', status: 'In progress', urgent: 'true' },
    ]

    it('should render a list of objects with #each in a Handlebars body', async () => {
      const result = await service.previewTemplateBody({
        body: '{{#each notifications}}[{{title}}: {{this.status}}{{#if urgent}} !{{/if}} {{address.city}}]{{/each}}',
        channelCode: NotificationChannel.SMS,
        engineCode: TemplateEngine.HANDLEBARS,
        params: { notifications },
      })

      expect(result.body).toBe(
        '[Application received: Complete Victoria][Document review: In progress ! ]',
      )
    })

    it('should render a list of objects in a Mustache section', async () => {
      const result = await service.previewTemplateBody({
        body: '{{#notifications}}[{{title}}: {{status}}]{{/notifications}} by {{title}}',
        channelCode: NotificationChannel.SMS,
        engineCode: TemplateEngine.MUSTACHE,
        params: { notifications, title: 'Ops' },
      })

      expect(result.body).toBe(
        '[Application received: Complete][Document review: In progress] by Ops',
      )
    })

    it('should render a list of objects with #each in an MJML body', async () => {
      const result = await service.previewTemplateBody({
        body: `
          <mjml>
            <mj-body>
              <mj-section>
                <mj-column>
                  <mj-text>{{#each notifications}}<p>{{title}} - {{status}}</p>{{/each}}</mj-text>
                </mj-column>
              </mj-section>
            </mj-body>
          </mjml>
        `,
        subject: 'Notifications',
        channelCode: NotificationChannel.EMAIL,
        engineCode: TemplateEngine.MJML,
        params: { notifications },
      })

      expect(result.body).toContain('<p>Application received - Complete</p>')
      expect(result.body).toContain('<p>Document review - In progress</p>')
    })
  })

  describe('deleteTemplate', () => {
    it('should soft delete a template no event is using', async () => {
      mockRepository.findById.mockResolvedValue(mockTemplate)
      mockRepository.findEventsUsingTemplate.mockResolvedValue([])

      await service.deleteTemplate('tenant-123', 'template-123')

      expect(mockRepository.softDelete).toHaveBeenCalledWith('tenant-123', 'template-123', 'system')
    })

    it('should pass the acting user through, for the settings the template is cleared from', async () => {
      mockRepository.findById.mockResolvedValue(mockTemplate)
      mockRepository.findEventsUsingTemplate.mockResolvedValue([])

      await service.deleteTemplate('tenant-123', 'template-123', 'user-123')

      expect(mockRepository.softDelete).toHaveBeenCalledWith(
        'tenant-123',
        'template-123',
        'user-123',
      )
    })

    it('should refuse to delete a template an event still renders with', async () => {
      mockRepository.findById.mockResolvedValue(mockTemplate)
      mockRepository.findEventsUsingTemplate.mockResolvedValue([
        { id: 'event-1', name: 'Air Quality 2026', channelCode: NotificationChannel.EMAIL },
      ])

      await expect(service.deleteTemplate('tenant-123', 'template-123')).rejects.toThrow(
        ConflictException,
      )
      expect(mockRepository.softDelete).not.toHaveBeenCalled()
    })
  })

  describe('getTemplateUsage', () => {
    it('should return the events using the template', async () => {
      const events = [
        { id: 'event-1', name: 'Air Quality 2026', channelCode: NotificationChannel.EMAIL },
      ]
      mockRepository.findById.mockResolvedValue(mockTemplate)
      mockRepository.findEventsUsingTemplate.mockResolvedValue(events)

      await expect(service.getTemplateUsage('tenant-123', 'template-123')).resolves.toEqual({
        events,
      })
    })

    it('should throw when the template does not exist', async () => {
      mockRepository.findById.mockResolvedValue(null)

      await expect(service.getTemplateUsage('tenant-123', 'missing')).rejects.toThrow(
        NotFoundException,
      )
    })
  })
})
