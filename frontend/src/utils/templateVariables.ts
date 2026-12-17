import { TemplateEngine } from '@/api/templates.api'

export type VariableType = 'text' | 'boolean' | 'list'

export interface DetectedVariable {
  name: string
  type: VariableType
  /** Printed and also tested, so a blank value is meaningful: it hides the tested section. */
  isOptional?: boolean
  /** Renders as a list when given one, so the preview offers a List toggle beside its own type. */
  canBeList?: boolean
  /** A list's item fields: the names used inside its loop. None for a list of text items. */
  itemFields?: DetectedVariable[]
  /** The names used only inside this section, which become its item fields when it is a list. */
  sectionFields?: DetectedVariable[]
}

/**
 * How a template uses a variable: printed into the output, tested by a condition, opened as a
 * section that loops when given a list ({{#x}}), or looped over (#each).
 */
type VariableUse = 'printed' | 'tested' | 'section' | 'looped'

// Matches a single identifier (e.g. firstName). Legacy GC Notify has no dotted syntax.
const IDENTIFIER = /^[a-zA-Z_$][\w$]*$/

// Matches an identifier or a dotted path of them (e.g. user.firstName), which Handlebars and
// Mustache resolve against nested data. `this` and `this.x` are the current context, not template
// data.
const PATH = /^(?!this(?:\.|$))[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*$/

// Tags are found with indexOf rather than a regex: a lazy group between optional-whitespace
// quantifiers rescans the body from every position when a tag is left unclosed, and the body is
// whatever the user has typed so far.

/** Contents of each `((…))` tag, taking the first `))` that closes it. */
function* legacyTagContents(body: string): Generator<string> {
  let open = body.indexOf('((')
  while (open !== -1) {
    // A tag holds at least one character, so `(())` is not a tag.
    const close = body.indexOf('))', open + 3)
    if (close === -1) return
    yield body.slice(open + 2, close)
    open = body.indexOf('((', close + 2)
  }
}

/** Contents of each `{{…}}` or `{{{…}}}` tag. Contents never include `}`. */
function* mustacheTagContents(body: string): Generator<string> {
  let open = body.indexOf('{{')
  while (open !== -1) {
    const close = body.indexOf('}', open + 2)
    if (close === -1) return
    if (body.startsWith('}}', close)) {
      const content = body.slice(open + 2, close)
      yield content.startsWith('{') ? content.slice(1) : content
      open = body.indexOf('{{', close + 2)
    } else {
      open = body.indexOf('{{', open + 1)
    }
  }
}

/** A variable's type from how the template uses it. */
function variableType(name: string, uses: ReadonlySet<VariableUse>): DetectedVariable {
  if (uses.has('looped')) return { name, type: 'list' }
  const isTested = uses.has('tested') || uses.has('section')
  if (!uses.has('printed')) {
    return uses.has('section')
      ? { name, type: 'boolean', canBeList: true }
      : { name, type: 'boolean' }
  }
  return isTested ? { name, type: 'text', isOptional: true } : { name, type: 'text' }
}

/**
 * Collects detected variables and how each is used. A variable looped over is a list. One that is
 * only tested is a True/False toggle, which may be switched to a list when it opens a section. One
 * that is printed anywhere needs a real value, so it is free text - and when it is also tested, a
 * blank value is how the preview shows the section hidden.
 *
 * A variable looped over or opened as a section also collects the names used inside it: the fields
 * of each item when it is given a list.
 */
class VariableCollector {
  private readonly found = new Map<string, Set<VariableUse>>()
  /** How many tags use each name, to tell a name used only inside a section from one used outside it too. */
  private readonly counts = new Map<string, number>()
  private readonly children = new Map<string, VariableCollector>()

  /**
   * @param namePattern Which names are variables; anything else is skipped.
   * @param isItem Collects an item's fields, where `this.x` is the item's own `x`.
   */
  constructor(
    private readonly namePattern: RegExp,
    private readonly isItem = false,
  ) {}

  add(rawName: string, use: VariableUse): void {
    const name = this.isItem ? rawName.replace(/^this\./, '') : rawName
    if (!this.namePattern.test(name)) return
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1)
    const uses = this.found.get(name)
    if (uses) {
      uses.add(use)
    } else {
      this.found.set(name, new Set([use]))
    }
  }

  /** The collector for the names used inside `name`, or null when `name` is not a variable. */
  child(name: string): VariableCollector | null {
    if (!this.namePattern.test(name)) return null
    let child = this.children.get(name)
    if (!child) {
      child = new VariableCollector(this.namePattern, true)
      this.children.set(name, child)
    }
    return child
  }

  toList(): DetectedVariable[] {
    return [...this.found].map(([name, uses]) => this.withFields(variableType(name, uses)))
  }

  /** Attaches the names used inside a loop, or used only inside a section, as its items' fields. */
  private withFields(variable: DetectedVariable): DetectedVariable {
    const child = this.children.get(variable.name)
    if (!child) return variable
    if (variable.type === 'list') {
      const itemFields = child.toList()
      return itemFields.length > 0 ? { ...variable, itemFields } : variable
    }
    if (!variable.canBeList) return variable
    // A name also used outside the section is template data whatever the section is given, so it
    // stays a field of its own.
    const sectionFields = child
      .toList()
      .filter((field) => (this.counts.get(field.name) ?? 0) <= (child.counts.get(field.name) ?? 0))
    return sectionFields.length > 0 ? { ...variable, sectionFields } : variable
  }
}

/**
 * Legacy GC Notify syntax:
 *   ((var))            plain interpolation -> free-text value
 *   ((var??content))   conditional: `content` shows when `var` is truthy, so `var` is a boolean
 *                      toggle. The content may span multiple lines and contain parentheses, so
 *                      each tag runs up to the first `))` after it opens.
 */
function collectLegacy(body: string, into: VariableCollector): void {
  for (const inner of legacyTagContents(body)) {
    const condIndex = inner.indexOf('??')
    if (condIndex === -1) {
      into.add(inner.trim(), 'printed')
    } else {
      into.add(inner.slice(0, condIndex).trim(), 'tested')
    }
  }
}

const BLOCK_HELPERS = new Set(['if', 'unless', 'each', 'with'])

/**
 * Where the names in a run of tags go. `collector` takes them as template data or as an item's
 * fields, or is null when they get no input. `sections` are the enclosing sections that also
 * record them, as the fields each item has when the section is given a list.
 */
interface Scope {
  collector: VariableCollector | null
  sections: readonly VariableCollector[]
  /** Inside an #each item, where a nested loop is out of reach. */
  isItem: boolean
  /** The item's block parameter (`as |member|`), whose `member.x` is the item's own `x`. */
  alias?: string
}

/** An open block: the scope its tags read, and the scope around it that an else returns to. */
interface OpenBlock {
  scope: Scope
  outer: Scope
}

/** A scope whose names get no input. */
function hiddenScope(isItem: boolean): Scope {
  return { collector: null, sections: [], isItem }
}

function record(scope: Scope, name: string, use: VariableUse): void {
  if (scope.alias && name.startsWith(`${scope.alias}.`)) {
    scope.collector?.add(name.slice(scope.alias.length + 1), use)
  } else if (name !== scope.alias) {
    scope.collector?.add(name, use)
  }
  for (const section of scope.sections) section.add(name, use)
}

/** An {{#each x}} open, whose tokens are `each x` and optionally `as |item|`. */
function openEach(tokens: string[], scope: Scope, isHandlebars: boolean): Scope {
  // A loop inside an item is out of reach: neither it nor its names get an input.
  if (isHandlebars && scope.isItem) return hiddenScope(true)
  const name = tokens[1]
  record(scope, name, 'looped')
  if (!isHandlebars) return scope
  const alias = tokens[2] === 'as' ? tokens[3]?.replaceAll('|', '') : undefined
  return { collector: scope.collector?.child(name) ?? null, sections: [], isItem: true, alias }
}

/**
 * A block open: {{#if x}}, {{#unless x}}, {{#each x}}, {{#with x}}, a section {{#x}} or an
 * inverted section {{^x}}. Returns the scope the block's own tags read.
 *
 * Handlebars renders an #each or #with block against the value it is given, so the names inside an
 * #each are its items' fields, and the names inside a #with get no input.
 */
function openBlock(inner: string, scope: Scope, isHandlebars: boolean): Scope {
  const tokens = inner.slice(1).trim().split(/\s+/)
  const helper = tokens[0]

  if (BLOCK_HELPERS.has(helper) && tokens.length > 1) {
    if (helper === 'if' || helper === 'unless') {
      record(scope, tokens.at(-1) as string, 'tested')
      return scope
    }
    // The value comes first; `as |item|` block parameters may follow it.
    const name = tokens[1]
    if (helper === 'with') {
      // #with takes a value rather than a condition, so it counts as printed.
      record(scope, name, 'printed')
      return isHandlebars ? hiddenScope(scope.isItem) : scope
    }
    return openEach(tokens, scope, isHandlebars)
  }

  // A section {{#x}} / {{^x}}: the token itself is the variable, a condition or a list to loop over
  const name = helper.replace(/^&/, '')
  record(scope, name, 'section')
  // An inverted section renders only when the value is empty, so its names are never an item's.
  const section = inner.startsWith('#') ? scope.collector?.child(name) : null
  return section ? { ...scope, sections: [...scope.sections, section] } : scope
}

/** Plain interpolation, possibly a helper call: {{x}}, {{& x}}, {{formatDate x}}. */
function collectInterpolation(inner: string, scope: Scope): void {
  const tokens = inner.replace(/^&\s*/, '').split(/\s+/)
  if (tokens.length === 1) {
    record(scope, tokens[0], 'printed')
    return
  }

  // Helper invocation - treat the arguments as variables
  for (const token of tokens.slice(1)) {
    record(scope, token.replace(/^&/, ''), 'printed')
  }
}

/**
 * A close tag or an else - {{/x}}, {{else}}, {{^}} or {{else if x}} - which changes the data the
 * tags after it read. Returns whether `inner` was one.
 */
function applyBlockBoundary(
  inner: string,
  blocks: OpenBlock[],
  root: Scope,
  isHandlebars: boolean,
): boolean {
  if (inner.startsWith('/')) {
    blocks.pop()
    return true
  }
  if (inner !== 'else' && inner !== '^' && !inner.startsWith('else ')) return false

  // An else branch renders against the outer data, as when an #each list is empty.
  const block = blocks.at(-1)
  if (block) block.scope = block.outer
  // {{else if x}} continues the chain, so `x` is tested just as in the block it follows.
  const chained = inner.startsWith('else ') ? inner.slice('else '.length).trim() : ''
  if (chained) openBlock(`#${chained}`, block?.scope ?? root, isHandlebars)
  return true
}

/**
 * Handlebars / Mustache / MJML syntax: {{ var }} and {{{ var }}}.
 *
 * Handlebars renders an #each or #with block against the value it is given, so names inside one
 * are not template data: an #each's are its items' fields, and a #with's get no input. Mustache
 * looks a name up through every enclosing section, so its names are always collected - and those
 * used only inside a section are also kept as that section's fields, for when it is given a list.
 */
function collectMustache(body: string, into: VariableCollector, isHandlebars: boolean): void {
  const root: Scope = { collector: into, sections: [], isItem: false }
  // Open blocks, innermost last.
  const blocks: OpenBlock[] = []

  for (const tag of mustacheTagContents(body)) {
    const inner = tag.trim()
    // Empty, a comment or a partial: no variable of its own.
    if (!inner || inner.startsWith('!') || inner.startsWith('>')) continue
    if (applyBlockBoundary(inner, blocks, root, isHandlebars)) continue

    const scope = blocks.at(-1)?.scope ?? root
    if (inner.startsWith('#') || inner.startsWith('^')) {
      blocks.push({ scope: openBlock(inner, scope, isHandlebars), outer: scope })
    } else {
      collectInterpolation(inner, scope)
    }
  }
}

/**
 * Parse a template body and detect the variables it references, so the user can
 * supply sample values. Variables looped over ({{#each x}}) are lists. Variables
 * only used in a conditional (e.g. handlebars {{#if x}} or a mustache section
 * {{#x}}) are surfaced as boolean toggles, which a section may switch to a list;
 * everything else is a free-text value, optional when it is also tested.
 */
export function detectVariables(body: string, engine: TemplateEngine): DetectedVariable[] {
  if (engine === TemplateEngine.LEGACY_GC_NOTIFY) {
    const collector = new VariableCollector(IDENTIFIER)
    collectLegacy(body, collector)
    // Legacy has no list syntax: a printed placeholder becomes a list when it is given one.
    return collector
      .toList()
      .map((variable) => (variable.type === 'text' ? { ...variable, canBeList: true } : variable))
  }

  const collector = new VariableCollector(PATH)
  collectMustache(body, collector, engine !== TemplateEngine.MUSTACHE)

  return collector.toList()
}
