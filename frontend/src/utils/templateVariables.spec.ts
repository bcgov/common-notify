import { describe, expect, it } from 'vitest'
import { TemplateEngine } from '@/api/templates.api'
import { detectVariables } from './templateVariables'

describe('detectVariables', () => {
  it('detects legacy GC Notify interpolations and conditionals', () => {
    // `name` is printed as well as tested, so it needs a real value; blank hides its section.
    expect(
      detectVariables(
        'Hello ((name))\n((showDetails??Visible content))\n((name??Conditional content))',
        TemplateEngine.LEGACY_GC_NOTIFY,
      ),
    ).toEqual([
      { name: 'name', type: 'text', isOptional: true, canBeList: true },
      { name: 'showDetails', type: 'boolean' },
    ])
  })

  it('gives a Handlebars variable that is tested and printed an optional text field', () => {
    expect(
      detectVariables(
        '{{firstName}} {{#if phone}}Phone: {{phone}}{{/if}} {{#if isVip}}VIP{{/if}} ' +
          '{{#unless notes}}None{{/unless}}{{formatNote notes}}',
        TemplateEngine.HANDLEBARS,
      ),
    ).toEqual([
      { name: 'firstName', type: 'text' },
      { name: 'phone', type: 'text', isOptional: true },
      { name: 'isVip', type: 'boolean' },
      { name: 'notes', type: 'text', isOptional: true },
    ])
  })

  it('gives a Mustache section that also prints its variable an optional text field', () => {
    expect(
      detectVariables('{{#phone}}Phone: {{phone}}{{/phone}}', TemplateEngine.MUSTACHE),
    ).toEqual([{ name: 'phone', type: 'text', isOptional: true }])
  })

  it('detects Handlebars blocks and helpers, including dotted paths', () => {
    expect(
      detectVariables(
        'Hi {{firstName}} {{#if hasUpdates}}updates{{/if}} {{formatDate user.createdAt}}',
        TemplateEngine.HANDLEBARS,
      ),
    ).toEqual([
      { name: 'firstName', type: 'text' },
      { name: 'hasUpdates', type: 'boolean' },
      { name: 'user.createdAt', type: 'text' },
    ])
  })

  it.each([TemplateEngine.HANDLEBARS, TemplateEngine.MJML, TemplateEngine.MUSTACHE])(
    'detects dotted paths in %s, skipping this.x and parent or data references',
    (engine) => {
      expect(
        detectVariables(
          '{{user.firstName}} {{#if order.isRush}}rush{{/if}} {{order.address.city}} ' +
            '{{this.name}} {{../title}} {{@root.title}} {{user.}} {{.hidden}}',
          engine,
        ),
      ).toEqual([
        { name: 'user.firstName', type: 'text' },
        { name: 'order.isRush', type: 'boolean' },
        { name: 'order.address.city', type: 'text' },
      ])
    },
  )

  describe.each([TemplateEngine.HANDLEBARS, TemplateEngine.MJML])('%s scopes', (engine) => {
    it('keeps names scoped to an #each item as its fields, and skips this and #with names', () => {
      expect(
        detectVariables(
          '{{this}} {{#each people}}{{name}} {{this}} {{#if this}}x{{/if}} {{@index}}{{/each}} ' +
            '{{#with owner}}{{email}}{{#each tags}}{{label}}{{/each}}{{/with}} {{title}}',
          engine,
        ),
      ).toEqual([
        { name: 'people', type: 'list', itemFields: [{ name: 'name', type: 'text' }] },
        { name: 'owner', type: 'text' },
        { name: 'title', type: 'text' },
      ])
    })

    it('reads an #each block parameter as the item itself', () => {
      expect(
        detectVariables(
          '{{#each staff as |member|}}{{member.name}} {{member}} {{other}}{{/each}}',
          engine,
        ),
      ).toEqual([
        {
          name: 'staff',
          type: 'list',
          itemFields: [
            { name: 'name', type: 'text' },
            { name: 'other', type: 'text' },
          ],
        },
      ])
    })

    it('types item fields as top-level fields are typed, reading this.x as x', () => {
      expect(
        detectVariables(
          '{{#each notifications}}{{title}} {{this.status}} {{address.city}}' +
            '{{#if urgent}}!{{/if}}{{#if note}}{{note}}{{/if}}{{/each}}',
          engine,
        ),
      ).toEqual([
        {
          name: 'notifications',
          type: 'list',
          itemFields: [
            { name: 'title', type: 'text' },
            { name: 'status', type: 'text' },
            { name: 'address.city', type: 'text' },
            { name: 'urgent', type: 'boolean' },
            { name: 'note', type: 'text', isOptional: true },
          ],
        },
      ])
    })

    it('leaves a loop inside an item, and its names, without an input', () => {
      expect(
        detectVariables('{{#each orders}}{{id}}{{#each lines}}{{sku}}{{/each}}{{/each}}', engine),
      ).toEqual([{ name: 'orders', type: 'list', itemFields: [{ name: 'id', type: 'text' }] }])
    })

    it('keeps the names used only inside a bare section as its fields', () => {
      expect(detectVariables('{{#people}}{{name}} {{title}}{{/people}} {{title}}', engine)).toEqual(
        [
          {
            name: 'people',
            type: 'boolean',
            canBeList: true,
            sectionFields: [{ name: 'name', type: 'text' }],
          },
          { name: 'name', type: 'text' },
          { name: 'title', type: 'text' },
        ],
      )
    })

    it('collects names in an else branch, which renders against the outer data', () => {
      expect(
        detectVariables(
          '{{#each items}}{{name}}{{else}}{{emptyMessage}}{{/each}} ' +
            '{{#with owner}}{{email}}{{^}}{{noOwner}}{{/with}}',
          engine,
        ),
      ).toEqual([
        { name: 'items', type: 'list', itemFields: [{ name: 'name', type: 'text' }] },
        { name: 'emptyMessage', type: 'text' },
        { name: 'owner', type: 'text' },
        { name: 'noOwner', type: 'text' },
      ])
    })

    it('tests the variable of an {{else if}} rather than adding a variable named if', () => {
      expect(
        detectVariables('{{#if a}}A{{else if b}}B{{else unless c}}C{{else}}D{{/if}}', engine),
      ).toEqual([
        { name: 'a', type: 'boolean' },
        { name: 'b', type: 'boolean' },
        { name: 'c', type: 'boolean' },
      ])
    })

    it('picks the outer scope back up after a block closes', () => {
      expect(detectVariables('{{#each items}}{{name}}{{/each}}{{name}}', engine)).toEqual([
        { name: 'items', type: 'list', itemFields: [{ name: 'name', type: 'text' }] },
        { name: 'name', type: 'text' },
      ])
    })

    it('makes a list of a variable looped over, even where it is also tested or printed', () => {
      expect(
        detectVariables(
          '{{#if items}}{{#each items}}{{this}}{{/each}}{{/if}} {{tags}}{{#each tags}}x{{/each}}',
          engine,
        ),
      ).toEqual([
        { name: 'items', type: 'list' },
        { name: 'tags', type: 'list' },
      ])
    })

    it('offers a list for a bare section, which loops when given one, but not for #if', () => {
      expect(detectVariables('{{#items}}x{{/items}} {{#if flag}}y{{/if}}', engine)).toEqual([
        { name: 'items', type: 'boolean', canBeList: true },
        { name: 'flag', type: 'boolean' },
      ])
    })
  })

  it('keeps names inside a Mustache section, which looks them up through enclosing data', () => {
    expect(
      detectVariables('{{#people}}{{name}} {{.}}{{/people}}', TemplateEngine.MUSTACHE),
    ).toEqual([
      {
        name: 'people',
        type: 'boolean',
        canBeList: true,
        sectionFields: [{ name: 'name', type: 'text' }],
      },
      { name: 'name', type: 'text' },
    ])
  })

  it('leaves a name used outside a Mustache section, or in an inverted one, out of its fields', () => {
    expect(
      detectVariables(
        '{{#notifications}}{{title}} {{status}}{{/notifications}}' +
          '{{^notifications}}{{none}}{{/notifications}} Footer for {{title}}',
        TemplateEngine.MUSTACHE,
      ),
    ).toEqual([
      {
        name: 'notifications',
        type: 'boolean',
        canBeList: true,
        sectionFields: [{ name: 'status', type: 'text' }],
      },
      { name: 'title', type: 'text' },
      { name: 'status', type: 'text' },
      { name: 'none', type: 'text' },
    ])
  })

  it('does not detect dotted names in legacy GC Notify, which has no path syntax', () => {
    expect(detectVariables('((user.name)) ((name))', TemplateEngine.LEGACY_GC_NOTIFY)).toEqual([
      { name: 'name', type: 'text', canBeList: true },
    ])
  })

  it('reads triple-stash tags and skips unclosed or broken ones', () => {
    expect(
      detectVariables('{{{ rawHtml }}} {{ broken}here}} {{ unclosed', TemplateEngine.HANDLEBARS),
    ).toEqual([{ name: 'rawHtml', type: 'text' }])
  })

  it('takes a legacy tag up to its first closing parens and skips an unclosed one', () => {
    expect(
      detectVariables('((show??a (b) c)) (( spaced )) ((unclosed', TemplateEngine.LEGACY_GC_NOTIFY),
    ).toEqual([
      { name: 'show', type: 'boolean' },
      { name: 'spaced', type: 'text', canBeList: true },
    ])
  })

  it('scans a long run of unclosed tags without stalling', () => {
    const body = '(('.repeat(50_000) + '{{ '.repeat(50_000)
    const started = performance.now()
    detectVariables(body, TemplateEngine.LEGACY_GC_NOTIFY)
    detectVariables(body, TemplateEngine.HANDLEBARS)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('detects Mustache sections and inverted sections as booleans that can be lists', () => {
    expect(
      detectVariables(
        '{{#items}}{{/items}} {{^isArchived}}hidden{{/isArchived}} {{name}}',
        TemplateEngine.MUSTACHE,
      ),
    ).toEqual([
      { name: 'items', type: 'boolean', canBeList: true },
      { name: 'isArchived', type: 'boolean', canBeList: true },
      { name: 'name', type: 'text' },
    ])
  })
})
