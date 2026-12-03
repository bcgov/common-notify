import { setParam } from './nestedParams'
import type { DetectedVariable } from './templateVariables'

const NO_LISTS: ReadonlySet<string> = new Set()

/** A field of each item in a list of objects. */
export type ItemField = Pick<DetectedVariable, 'name' | 'type' | 'isOptional'>

/** One item of a list of objects, a value per field, as the form holds it. */
export type ListItem = Record<string, string>

/** Whether a field takes a list: always for one looped over, or when its List toggle is on. */
function isListField(variable: DetectedVariable, listNames: ReadonlySet<string>): boolean {
  return variable.type === 'list' || listNames.has(variable.name)
}

/** The fields each item of a list holds: a loop's own, or a section's once it is a list. */
function itemFieldsOf(variable: DetectedVariable, listNames: ReadonlySet<string>): ItemField[] {
  if (variable.itemFields) return variable.itemFields
  return (listNames.has(variable.name) && variable.sectionFields) || []
}

/**
 * The fields to show once the List toggles are applied. A section switched to a list takes the
 * names used only inside it as its item fields, so they are no longer fields of their own.
 *
 * A list's own properties (`{{#if items.length}}`) are dropped too: the engine reads them from the
 * list itself, and as fields they would be written first and replace the list with an object.
 */
export function withListFields(
  variables: DetectedVariable[],
  listNames: ReadonlySet<string>,
): DetectedVariable[] {
  const moved = new Set<string>()
  const lists = variables.filter((v) => isListField(v, listNames)).map((v) => `${v.name}.`)
  const shown = variables.map((variable) => {
    if (variable.itemFields || !listNames.has(variable.name) || !variable.sectionFields) {
      return variable
    }
    for (const field of variable.sectionFields) moved.add(field.name)
    return { ...variable, itemFields: variable.sectionFields }
  })
  return shown.filter(
    (variable) =>
      !moved.has(variable.name) && !lists.some((prefix) => variable.name.startsWith(prefix)),
  )
}

/** The fields whose List toggle is on, after one is switched. */
export function withListMode(
  listNames: ReadonlySet<string>,
  name: string,
  isList: boolean,
): ReadonlySet<string> {
  const next = new Set(listNames)
  if (isList) next.add(name)
  else next.delete(name)
  return next
}

/** A list field holds one item per line. Blank lines are dropped, so an empty field is `[]`. */
export function parseListValue(raw: string): string[] {
  return raw
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
}

/** A new list's value: two blank items, so it starts with two inputs to type into. */
export const EMPTY_LIST_VALUE = '\n'

function blankItem(fields: readonly ItemField[]): ListItem {
  // A toggle starts on True, as a top-level one does.
  return Object.fromEntries(
    fields.map((field) => [field.name, field.type === 'boolean' ? 'true' : '']),
  )
}

/**
 * A list of objects' items. The value is a JSON array, so saved preview data stays a string. Any
 * other value - a new list's blank lines, or a text list from before the loop had fields - is a
 * blank item per line.
 */
export function parseItemsValue(raw: string, fields: readonly ItemField[]): ListItem[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((item: unknown) => {
        const values: ListItem = blankItem(fields)
        if (item && typeof item === 'object') {
          for (const field of fields) {
            const value: unknown = (item as Record<string, unknown>)[field.name]
            if (typeof value === 'string') values[field.name] = value
          }
        }
        return values
      })
    }
  } catch {
    // Not JSON: counted by its lines below.
  }
  return raw.split('\n').map(() => blankItem(fields))
}

/** The value for a list of objects' items. */
export function serializeItems(items: ListItem[]): string {
  return JSON.stringify(items)
}

/** The items to send: an item with every text field blank is dropped, as a blank line is. */
function filledItems(raw: string, fields: readonly ItemField[]): ListItem[] {
  return parseItemsValue(raw, fields).filter((item) =>
    fields.some((field) => field.type !== 'boolean' && item[field.name]?.trim()),
  )
}

/** A required text field left blank. */
function isMissingText(field: ItemField, raw: string): boolean {
  return field.type === 'text' && !field.isOptional && !raw.trim()
}

/** A toggle renders as falsy when False, though the form keeps "false". */
function renderValue(field: ItemField, raw: string): string {
  return field.type === 'boolean' && raw !== 'true' ? '' : raw
}

function defaultValue(variable: DetectedVariable): string {
  if (variable.type === 'boolean') return 'true'
  return variable.type === 'list' ? EMPTY_LIST_VALUE : ''
}

export function initializePreviewValues(
  variables: DetectedVariable[],
  saved: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    variables.map((variable) => {
      const fallback = defaultValue(variable)
      const value = Object.hasOwn(saved, variable.name) ? saved[variable.name] : fallback
      return [variable.name, value]
    }),
  )
}

/**
 * Whether a field still needs a value. A toggle always holds one, and an optional field's blank
 * value is meaningful - it hides the section that tests it - so only a required text field or a
 * list with no items can be missing. A list of objects is also missing a value when one of its
 * items has a required field blank.
 *
 * @param listNames Fields whose List toggle is on.
 */
export function isMissingPreviewValue(
  variable: DetectedVariable,
  values: Record<string, string>,
  listNames: ReadonlySet<string> = NO_LISTS,
): boolean {
  const raw = values[variable.name] ?? ''
  if (!isListField(variable, listNames)) return isMissingText(variable, raw)
  const fields = itemFieldsOf(variable, listNames)
  if (fields.length === 0) return parseListValue(raw).length === 0
  const items = filledItems(raw, fields)
  return (
    items.length === 0 ||
    items.some((item) => fields.some((field) => isMissingText(field, item[field.name] ?? '')))
  )
}

/**
 * The params a template is rendered with. A dotted name (`user.name`) becomes a nested object, the
 * shape an API caller sends, while the form values stay keyed by the flat name. A list field is
 * sent as an array, of objects when its items have fields.
 *
 * @param listNames Fields whose List toggle is on.
 */
export function previewRenderParams(
  variables: DetectedVariable[],
  values: Record<string, string>,
  listNames: ReadonlySet<string> = NO_LISTS,
): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const variable of withListFields(variables, listNames)) {
    const raw = values[variable.name] ?? ''
    if (!isListField(variable, listNames)) {
      setParam(params, variable.name, renderValue(variable, raw))
      continue
    }
    const fields = itemFieldsOf(variable, listNames)
    if (fields.length === 0) {
      setParam(params, variable.name, parseListValue(raw))
      continue
    }
    const items = filledItems(raw, fields).map((item) => {
      const param: Record<string, unknown> = {}
      for (const field of fields) setParam(param, field.name, renderValue(field, item[field.name]))
      return param
    })
    setParam(params, variable.name, items)
  }
  return params
}
