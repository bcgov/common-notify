import { setParam } from './nestedParams'
import type { DetectedVariable } from './templateVariables'

const NO_LISTS: ReadonlySet<string> = new Set()

/** Whether a field takes a list: always for one looped over, or when its List toggle is on. */
function isListField(variable: DetectedVariable, listNames: ReadonlySet<string>): boolean {
  return variable.type === 'list' || listNames.has(variable.name)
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
 * list with no items can be missing.
 *
 * @param listNames Fields whose List toggle is on.
 */
export function isMissingPreviewValue(
  variable: DetectedVariable,
  values: Record<string, string>,
  listNames: ReadonlySet<string> = NO_LISTS,
): boolean {
  const raw = values[variable.name] ?? ''
  if (isListField(variable, listNames)) return parseListValue(raw).length === 0
  return variable.type === 'text' && !variable.isOptional && !raw.trim()
}

/**
 * The params a template is rendered with. A dotted name (`user.name`) becomes a nested object, the
 * shape an API caller sends, while the form values stay keyed by the flat name. A list field is
 * sent as an array.
 *
 * @param listNames Fields whose List toggle is on.
 */
export function previewRenderParams(
  variables: DetectedVariable[],
  values: Record<string, string>,
  listNames: ReadonlySet<string> = NO_LISTS,
): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const variable of variables) {
    const raw = values[variable.name] ?? ''
    if (isListField(variable, listNames)) {
      setParam(params, variable.name, parseListValue(raw))
    } else {
      // Render a false toggle as falsy while preserving "false" in saved form values.
      setParam(params, variable.name, variable.type === 'boolean' && raw !== 'true' ? '' : raw)
    }
  }
  return params
}
