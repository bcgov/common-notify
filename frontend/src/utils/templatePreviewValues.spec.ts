import { describe, expect, it } from 'vitest'
import {
  initializePreviewValues,
  isMissingPreviewValue,
  parseListValue,
  previewRenderParams,
  withListMode,
} from './templatePreviewValues'
import type { DetectedVariable } from './templateVariables'

const variables: DetectedVariable[] = [
  { name: 'name', type: 'text' },
  { name: 'added', type: 'text' },
  { name: 'approved', type: 'boolean' },
  { name: 'newFlag', type: 'boolean' },
]

describe('template preview values', () => {
  it('keeps saved values, defaults added variables and ignores removed variables', () => {
    const saved = { name: '', approved: 'false', removed: 'Old value' }
    expect(initializePreviewValues(variables, saved)).toEqual({
      name: '',
      added: '',
      approved: 'false',
      newFlag: 'true',
    })
    expect(saved).toEqual({ name: '', approved: 'false', removed: 'Old value' })
  })

  it('converts booleans only for rendering and excludes obsolete keys', () => {
    const values = { name: 'Jane', approved: 'false', newFlag: 'true', removed: 'Old' }
    expect(previewRenderParams(variables, values)).toEqual({
      name: 'Jane',
      added: '',
      approved: '',
      newFlag: 'true',
    })
    expect(values.approved).toBe('false')
  })

  it('sends dotted names as nested objects, keeping booleans as true or empty', () => {
    const nested: DetectedVariable[] = [
      { name: 'user.firstName', type: 'text' },
      { name: 'user.phone', type: 'text', isOptional: true },
      { name: 'order.isRush', type: 'boolean' },
      { name: 'order.address.city', type: 'text' },
      { name: 'title', type: 'text' },
    ]
    expect(
      previewRenderParams(nested, {
        'user.firstName': 'Molly',
        'user.phone': '',
        'order.isRush': 'false',
        'order.address.city': 'Victoria',
        title: 'Order',
      }),
    ).toEqual({
      user: { firstName: 'Molly', phone: '' },
      order: { isRush: '', address: { city: 'Victoria' } },
      title: 'Order',
    })
  })

  it('skips names that would reach the object prototype', () => {
    const params = previewRenderParams(
      [
        { name: '__proto__.polluted', type: 'text' },
        { name: 'user.constructor', type: 'text' },
        { name: 'toString', type: 'text' },
      ],
      { '__proto__.polluted': 'x', 'user.constructor': 'x', toString: 'shown' },
    )

    expect(params).toEqual({ toString: 'shown' })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('treats only a blank required text field as missing', () => {
    const values = { name: ' ', phone: '', approved: '', filled: 'x' }
    expect(isMissingPreviewValue({ name: 'name', type: 'text' }, values)).toBe(true)
    expect(isMissingPreviewValue({ name: 'absent', type: 'text' }, values)).toBe(true)
    expect(isMissingPreviewValue({ name: 'filled', type: 'text' }, values)).toBe(false)
    expect(isMissingPreviewValue({ name: 'phone', type: 'text', isOptional: true }, values)).toBe(
      false,
    )
    expect(isMissingPreviewValue({ name: 'approved', type: 'boolean' }, values)).toBe(false)
  })

  it('starts a list with two blank items, so it shows two inputs', () => {
    expect(
      initializePreviewValues(
        [
          { name: 'items', type: 'list' },
          { name: 'saved', type: 'list' },
        ],
        { saved: 'a' },
      ),
    ).toEqual({ items: '\n', saved: 'a' })
  })

  it('reads one list item per line, dropping blank lines', () => {
    expect(parseListValue(' a \r\n\n b\n  \n')).toEqual(['a', 'b'])
    expect(parseListValue('')).toEqual([])
  })

  it('sends a looped field, or one switched to List, as an array', () => {
    const fields: DetectedVariable[] = [
      { name: 'items', type: 'list' },
      { name: 'people', type: 'boolean', canBeList: true },
      { name: 'flag', type: 'boolean', canBeList: true },
      { name: 'order.tags', type: 'text', canBeList: true },
      { name: 'empty', type: 'list' },
    ]
    const values = {
      items: 'a\nb',
      people: 'Ann\nBo',
      flag: 'true',
      'order.tags': 'x',
      empty: '',
    }
    expect(previewRenderParams(fields, values, new Set(['people', 'order.tags']))).toEqual({
      items: ['a', 'b'],
      people: ['Ann', 'Bo'],
      flag: 'true',
      order: { tags: ['x'] },
      empty: [],
    })
  })

  it('treats a list with no items as missing, whether looped or switched to List', () => {
    const values = { items: '\n ', people: '', filled: 'a' }
    expect(isMissingPreviewValue({ name: 'items', type: 'list' }, values)).toBe(true)
    expect(isMissingPreviewValue({ name: 'filled', type: 'list' }, values)).toBe(false)
    const people: DetectedVariable = { name: 'people', type: 'boolean', canBeList: true }
    expect(isMissingPreviewValue(people, values)).toBe(false)
    expect(isMissingPreviewValue(people, values, new Set(['people']))).toBe(true)
  })

  it('switches a field into and out of List mode without changing the original set', () => {
    const none: ReadonlySet<string> = new Set()
    const on = withListMode(none, 'items', true)
    expect([...on]).toEqual(['items'])
    expect([...withListMode(on, 'items', false)]).toEqual([])
    expect(none.size).toBe(0)
  })

  it('treats prototype property names as ordinary placeholders', () => {
    expect(initializePreviewValues([{ name: 'constructor', type: 'text' }], {})).toEqual({
      constructor: '',
    })
  })
})
