import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { parseSync, visitorKeys } from "oxc-parser"
import type {
  Argument,
  ArrowFunctionExpression,
  BindingIdentifier,
  CallExpression,
  Class,
  Comment,
  Expression,
  Function as FunctionNode,
  Node,
  ParamPattern,
  Program,
  PropertyDefinition,
  Span,
  Statement,
  TSModuleBlock,
  VariableDeclaration,
} from "oxc-parser"

/** "syntax" marks a file the parser rejected. None of the chart rules ran on it. */
export const ChartStyleRule = Schema.Literals(["CS1", "CS2", "CS3", "CS4", "CS5", "CS6", "syntax"])
export type ChartStyleRule = typeof ChartStyleRule.Type

/** Positions use one-based lines and columns and half-open UTF-16 source offsets. */
export const ChartStyleDiagnostic = Schema.Struct({
  path: Schema.String,
  line: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  column: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  end: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  rule: ChartStyleRule,
  declaration: Schema.String,
  message: Schema.String,
  fixable: Schema.Boolean,
})
export type ChartStyleDiagnostic = typeof ChartStyleDiagnostic.Type

export interface ChartStyleCheck {
  readonly files: ReadonlyArray<string>
  readonly diagnostics: ReadonlyArray<ChartStyleDiagnostic>
}

/** The statement includes its export wrapper. The two name nodes point at editable tokens. */
export interface StateInfo {
  readonly statement: Statement
  readonly name: string
  readonly nameNode: BindingIdentifier
  readonly tag: string | undefined
  readonly tagNode: Expression | undefined
  readonly placementOf: string | undefined
  readonly children: ReadonlyArray<string>
  readonly dynamicChildren: boolean
  /** A second type argument distinguishes states that share a tag. */
  readonly branded: boolean
  readonly expectError: boolean
}

export interface ComponentInfo {
  readonly statement: Statement
  readonly name: string
  readonly nameNode: BindingIdentifier
  readonly call: CallExpression
}

export interface StateRenameIntent {
  readonly state: StateInfo
  readonly target: string
}

export interface BindingRenameIntent {
  readonly component: ComponentInfo
  readonly target: string
}

export interface FoldIntent {
  readonly component: ComponentInfo
  readonly rootName: string
  readonly root: StateInfo
  readonly members: ReadonlyArray<StateInfo>
  readonly citizens: ReadonlyArray<Statement>
}

/** Slots retain neutral declarations. Only groups in order participate in the permutation. */
export interface ReorderIntent {
  readonly slots: ReadonlyArray<ReadonlyArray<Statement>>
  readonly order: ReadonlyArray<ReadonlyArray<Statement>>
  readonly feasible: boolean
}

export interface ChartStyleIntents {
  readonly renames: ReadonlyArray<StateRenameIntent>
  readonly bindingRenames: ReadonlyArray<BindingRenameIntent>
  readonly folds: ReadonlyArray<FoldIntent>
  readonly reorders: ReadonlyArray<ReorderIntent>
}

export interface ChartStyleAnalysis {
  /** The original sourceFile field and program refer to the same Oxc tree. */
  readonly sourceFile: Program
  readonly program: Program
  readonly comments: ReadonlyArray<Comment>
  readonly sourceText: string
  readonly diagnostics: ReadonlyArray<ChartStyleDiagnostic>
  readonly intents: ChartStyleIntents
}

type Report = (
  rule: ChartStyleRule,
  span: Span,
  declaration: string,
  message: string,
  fixable: boolean,
) => void

const compareDiagnostics = (a: ChartStyleDiagnostic, b: ChartStyleDiagnostic): number =>
  a.path.localeCompare(b.path) || a.start - b.start || a.rule.localeCompare(b.rule)

const lineIndex = (text: string) => {
  const starts = [0]
  for (const match of text.matchAll(/\r\n|[\n\r\u2028\u2029]/g)) starts.push(match.index + match[0].length)
  return (offset: number) => {
    let left = 0
    let right = starts.length
    while (left + 1 < right) {
      const mid = (left + right) >>> 1
      if ((starts[mid] ?? 0) <= offset) left = mid
      else right = mid
    }
    const start = starts[left] ?? 0
    return { line: left + 1, column: offset - start + 1 }
  }
}

const stateKinds = new Set([
  "Atomic",
  "Compound",
  "Parallel",
  "Done",
  "Error",
  "DeepHistory",
  "ShallowHistory",
])
const declarationStatics = new Set(["states", "rules", "default"])
const discoveryMembers = new Set(["events", "states", "timers", "activities", "resources", "children"])
const occurrenceMethods = new Set(["as", "batch", "each", "slot"])
const citizenMakers = new Set([
  "Component.make",
  "Activity.make",
  "Timer.relative",
  "Timer.absolute",
  "Retry.make",
  "Resource.make",
  "Port.make",
  "Rules.of",
  "Rules.extension",
  "Query.gen",
  "Query.fn",
  "Query.of",
  "Query.event",
  "Query.option",
  "Query.each",
  "Query.optionEach",
  "Query.map",
  "Query.flatMap",
  "Query.zip",
  "Query.zipWith",
  "Query.all",
  "Statechart.contract",
])

const unwrap = (input: Expression): Expression => {
  let node = input
  while (
    node.type === "ParenthesizedExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSTypeAssertion" ||
    node.type === "TSInstantiationExpression"
  )
    node = node.expression
  return node
}

const argument = (arg: Argument | null | undefined): Expression | undefined =>
  arg && arg.type !== "SpreadElement" ? unwrap(arg) : undefined

const identifier = (arg: Argument | null | undefined): string | undefined => {
  const node = argument(arg)
  return node?.type === "Identifier" ? node.name : undefined
}

const literal = (node: Node | undefined): string | undefined =>
  node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined

/** Resolve only a syntactically known member chain. Dynamic keys are opaque. */
const qualifiedName = (expression: Expression): string | undefined => {
  const node = unwrap(expression)
  if (node.type === "Identifier") return node.name
  if (node.type !== "MemberExpression" || node.computed || node.property.type !== "Identifier")
    return undefined
  const owner = qualifiedName(node.object)
  return owner === undefined ? undefined : `${owner}.${node.property.name}`
}

const callName = (call: CallExpression): string => qualifiedName(call.callee) ?? ""

const declarationOf = (statement: Statement): Node => {
  if (statement.type === "ExportNamedDeclaration") return statement.declaration ?? statement
  if (statement.type === "ExportDefaultDeclaration") return statement.declaration
  return statement
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string" &&
  Object.hasOwn(visitorKeys, value.type) &&
  "start" in value &&
  "end" in value

// Oxc supplies the child keys for the full TS/TSX grammar. Never walk metadata or parent links.
const forChildren = (node: Node, visit: (child: Node, key: string) => void): void => {
  for (const key of visitorKeys[node.type] ?? []) {
    const value: unknown = Reflect.get(node, key)
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) visit(item, key)
    } else if (isNode(value)) visit(value, key)
  }
}

const addBindings = (pattern: ParamPattern, names: Set<string>): void => {
  switch (pattern.type) {
    case "Identifier":
      names.add(pattern.name)
      break
    case "ObjectPattern":
      for (const prop of pattern.properties)
        addBindings(prop.type === "RestElement" ? prop.argument : prop.value, names)
      break
    case "ArrayPattern":
      for (const element of pattern.elements) if (element) addBindings(element, names)
      break
    case "RestElement":
      addBindings(pattern.argument, names)
      break
    case "AssignmentPattern":
      addBindings(pattern.left, names)
      break
    case "TSParameterProperty":
      addBindings(pattern.parameter, names)
      break
  }
}

const bindingsOf = (statements: ReadonlyArray<Statement>): Set<string> => {
  const names = new Set<string>()
  for (const statement of statements) {
    const node = declarationOf(statement)
    switch (node.type) {
      case "ClassDeclaration":
      case "FunctionDeclaration":
      case "TSDeclareFunction":
      case "TSEnumDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSInterfaceDeclaration":
      case "TSModuleDeclaration":
      case "TSImportEqualsDeclaration":
        if (node.id?.type === "Identifier") names.add(node.id.name)
        break
      case "VariableDeclaration":
        for (const item of node.declarations) addBindings(item.id, names)
        break
      case "ImportDeclaration":
        for (const item of node.specifiers) names.add(item.local.name)
        break
    }
  }
  return names
}

const parameterNames = (params: ReadonlyArray<ParamPattern>): Set<string> => {
  const names = new Set<string>()
  for (const param of params) addBindings(param, names)
  return names
}

interface Scope {
  readonly names: ReadonlySet<string>
  readonly namespaces: ReadonlySet<string>
  readonly handles: ReadonlySet<string>
  readonly groups: ReadonlySet<string>
}

const nestedScope = (outer: Scope, locals: ReadonlySet<string>) => ({
  names: new Set([...outer.names, ...locals]),
  namespaces: new Set([...outer.namespaces].filter((name) => !locals.has(name))),
  handles: new Set([...outer.handles].filter((name) => !locals.has(name))),
  groups: new Set([...outer.groups].filter((name) => !locals.has(name))),
})

const scopeFor = (outer: Scope, statements: ReadonlyArray<Statement>): Scope => {
  const scope = nestedScope(outer, bindingsOf(statements))
  for (const statement of statements) {
    const node = declarationOf(statement)
    if (node.type === "ImportDeclaration" && node.importKind !== "type") {
      for (const spec of node.specifiers) {
        if (spec.type === "ImportNamespaceSpecifier") scope.namespaces.add(spec.local.name)
      }
    }
    if (node.type !== "VariableDeclaration") continue
    for (const { id, init } of node.declarations) {
      const call = argument(init)
      if (id.type !== "Identifier" || call?.type !== "CallExpression") continue
      if (callName(call) === "Statechart.contract" && call.arguments.length === 1)
        scope.handles.add(id.name)
    }
  }
  return scope
}

const stateChildren = (declaration: Class, scope: Scope) => {
  const children: string[] = []
  const dynamic = { children, dynamicChildren: true }
  for (const member of declaration.body.body) {
    if (
      member.type !== "PropertyDefinition" ||
      !member.static ||
      member.computed ||
      member.key.type !== "Identifier" ||
      member.key.name !== "states"
    )
      continue
    const call = argument(member.value)
    if (call?.type !== "CallExpression" || callName(call) !== "States.make") return dynamic
    const build = argument(call.arguments[0])
    if (
      build?.type !== "ArrowFunctionExpression" ||
      build.async ||
      build.params.length !== 0 ||
      build.body.type === "BlockStatement"
    )
      return dynamic
    const array = unwrap(build.body)
    if (array.type !== "ArrayExpression") return dynamic
    let dynamicChildren = false
    for (const element of array.elements) {
      const ref = argument(element)
      if (ref?.type === "Identifier") {
        children.push(ref.name)
        continue
      }
      const path = ref && qualifiedName(ref)?.split(".")
      if (path?.[0] !== undefined && scope.namespaces.has(path[0])) continue
      if (path?.length === 2 && path[0] === declaration.id?.name && path[1] !== undefined) {
        children.push(path[1])
        continue
      }
      dynamicChildren = true
    }
    return { children, dynamicChildren }
  }
  return { children, dynamicChildren: false }
}

type Alphabet = { readonly kind: "alphabet" }
interface Citizen {
  readonly kind: "citizen"
  readonly component?: ComponentInfo
  /** Explicit type anchor from Rules.of<typeof Root>(). */
  readonly rulesRoot?: string | undefined
  readonly occurrenceOf?: string | undefined
  /** A construction inlined into an occurrence such as Statechart.make(Root).as("Child"). */
  readonly sourceRootRef?: string | undefined
}
interface Construction {
  readonly kind: "construction"
  readonly rootRef?: string | undefined
  readonly groupRoots?: ReadonlyArray<string>
  readonly handle?: string | undefined
  readonly exportOnly?: boolean | undefined
}
type DeclarationKind =
  | Alphabet
  | Citizen
  | Construction
  | { readonly kind: "state"; readonly state: StateInfo; readonly pinned: boolean }
  | { readonly kind: "movable"; readonly names: ReadonlyArray<string>; readonly hoisted: boolean }
  | { readonly kind: "neutral" | "other" }
  | { readonly kind: "unclassifiable"; readonly reason: string; readonly anchor?: boolean | undefined }

type Entry = DeclarationKind & { readonly name: string; readonly statement: Statement }
type StateEntry = Entry & { readonly kind: "state" }
type CitizenEntry = Entry & Citizen
const isState = (entry: Entry): entry is StateEntry => entry.kind === "state"
const isCitizen = (entry: Entry): entry is CitizenEntry => entry.kind === "citizen"
const isChartAnchor = (entry: Entry): boolean =>
  entry.kind === "state" ||
  entry.kind === "citizen" ||
  (entry.kind === "construction" && entry.exportOnly !== true) ||
  (entry.kind === "unclassifiable" && entry.anchor === true)
const other = (statement: Statement): Entry => ({ kind: "other", statement, name: "(statement)" })

const classifyClass = (statement: Statement, node: Class, scope: Scope, expectError: boolean): Entry => {
  const outer = argument(node.superClass)
  if (outer?.type !== "CallExpression") return other(statement)
  const inner = unwrap(outer.callee)
  if (inner.type !== "CallExpression") return other(statement)
  const base = unwrap(inner.callee)
  if (base.type !== "MemberExpression" || base.computed || base.property.type !== "Identifier")
    return other(statement)
  const owner = qualifiedName(base.object)
  const method = base.property.name
  const placement = method === "as" && owner !== undefined
  const alphabet = owner === "Schema" && (method === "TaggedClass" || method === "TaggedError")
  if (!placement && !alphabet && !(owner === "State" && stateKinds.has(method))) return other(statement)
  if (!node.id) {
    return {
      kind: "unclassifiable",
      statement,
      name: "(anonymous)",
      reason: `anonymous ${alphabet ? "event" : "state"} class cannot be placed in the chart narrative`,
      anchor: !alphabet,
    }
  }
  const name = node.id.name
  if (alphabet) return { kind: "alphabet", statement, name }
  const tagNode = argument(outer.arguments[0])
  const state: StateInfo = {
    statement,
    name,
    nameNode: node.id,
    tag: literal(tagNode),
    tagNode,
    placementOf: placement ? owner : undefined,
    ...stateChildren(node, scope),
    branded: (inner.typeArguments?.params.length ?? 0) > 1,
    expectError,
  }
  return { kind: "state", statement, name, state, pinned: false }
}

// Unknown initializers are evaluation barriers. Keep simple constant helpers next to their first user.
const isPure = (expression: Expression): boolean => {
  const node = unwrap(expression)
  switch (node.type) {
    case "Identifier":
    case "ArrowFunctionExpression":
    case "FunctionExpression":
      return true
    case "Literal":
      return !("regex" in node)
    case "TemplateLiteral":
      return node.expressions.length === 0
    case "MemberExpression":
      return !node.computed && node.property.type === "Identifier" && isPure(node.object)
    case "CallExpression":
      return (
        identifier(node.callee) === "Symbol" &&
        node.arguments.every((arg) => arg.type !== "SpreadElement" && isPure(arg))
      )
    case "ObjectExpression":
      return node.properties.every(
        (property) =>
          property.type === "Property" &&
          !property.method &&
          property.kind === "init" &&
          !property.computed &&
          isPure(property.value),
      )
    case "ArrayExpression":
      return node.elements.every((item) => item !== null && item.type !== "SpreadElement" && isPure(item))
    default:
      return false
  }
}

const isGroup = (call: CallExpression): boolean =>
  callName(call) === "Statechart.contract" && call.arguments.length === 2

const callbackScope = (
  scope: Scope,
  callback: ArrowFunctionExpression | FunctionNode,
  group: boolean,
): Scope => {
  const inner = nestedScope(scope, parameterNames(callback.params))
  const handles = callback.params[0]
  if (group && handles) {
    if (handles.type === "Identifier") inner.groups.add(handles.name)
    else if (handles.type === "ObjectPattern") addBindings(handles, inner.handles)
  }
  return inner
}

const constructionOf = (call: CallExpression, scope: Scope): Construction | undefined => {
  const callee = unwrap(call.callee)
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier" ||
    callee.property.name !== "make"
  )
    return undefined
  const receiver = unwrap(callee.object)
  const handle = qualifiedName(receiver)
  const group = handle?.split(".")[0]
  if (
    handle === "Statechart" ||
    (handle !== undefined &&
      (scope.handles.has(handle) ||
        (group !== undefined && handle !== group && scope.groups.has(group)))) ||
    (receiver.type === "CallExpression" &&
      callName(receiver) === "Statechart.contract" &&
      receiver.arguments.length === 1)
  ) {
    return { kind: "construction", rootRef: identifier(call.arguments[0]), handle }
  }
  return undefined
}

// A group closes every member at once. Its callback can close over outer roots or define them locally.
const groupRootsOf = (call: CallExpression, scope: Scope): string[] => {
  const callback = argument(call.arguments[1])
  if (callback?.type !== "ArrowFunctionExpression" && callback?.type !== "FunctionExpression") return []
  const roots = new Set<string>()
  const visit = (node: Node, env: Scope, locals: ReadonlySet<string>): void => {
    if (node.type === "BlockStatement") {
      env = scopeFor(env, node.body)
      locals = new Set([...locals, ...bindingsOf(node.body)])
    } else if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration"
    ) {
      env = nestedScope(env, parameterNames(node.params))
      locals = new Set([...locals, ...parameterNames(node.params)])
    } else if (node.type === "CallExpression") {
      const root = constructionOf(node, env)?.rootRef
      if (root && !locals.has(root)) roots.add(root)
    }
    forChildren(node, (child) => visit(child, env, locals))
  }
  if (callback.body)
    visit(callback.body, callbackScope(scope, callback, true), parameterNames(callback.params))
  return [...roots]
}

const alphabetCall = (name: string): boolean =>
  name.startsWith("Schema.") || name === "Namespace.make" || name === "namespace"

const classifyCall = (
  call: CallExpression,
  scope: Scope,
  statement: Statement,
  nameNode: BindingIdentifier,
): Alphabet | Citizen | Construction | undefined => {
  const name = callName(call)
  if (alphabetCall(name)) return { kind: "alphabet" }
  if (isGroup(call)) return { kind: "construction", groupRoots: groupRootsOf(call, scope) }
  const construction = constructionOf(call, scope)
  if (construction) return construction
  if (name === "Component.make") {
    return { kind: "citizen", component: { statement, name: nameNode.name, nameNode, call } }
  }
  if (name === "Rules.of") {
    const type = call.typeArguments?.params[0]
    const rulesRoot =
      type?.type === "TSTypeQuery" && type.exprName.type === "Identifier" ? type.exprName.name : undefined
    return { kind: "citizen", rulesRoot }
  }
  if (citizenMakers.has(name)) return { kind: "citizen" }
  const callee = unwrap(call.callee)
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier" ||
    !occurrenceMethods.has(callee.property.name) ||
    call.arguments.length !== 1 ||
    literal(argument(call.arguments[0])) === undefined
  )
    return undefined
  const receiver = unwrap(callee.object)
  if (receiver.type === "Identifier") return { kind: "citizen", occurrenceOf: receiver.name }
  if (receiver.type === "CallExpression") {
    const inline = constructionOf(receiver, scope)
    if (inline || citizenMakers.has(callName(receiver)))
      return { kind: "citizen", sourceRootRef: inline?.rootRef }
  }
  return undefined
}

const classifyVariable = (
  statement: Statement,
  node: VariableDeclaration,
  scope: Scope,
  childNames: ReadonlySet<string>,
): Entry => {
  const declarations = node.declarations
  const names: string[] = []
  const bindings = new Set<string>()
  for (const { id } of declarations) addBindings(id, bindings)
  const name = [...bindings].join(", ")
  if (declarations.length !== 1) {
    let mixed = false
    let anchor = false
    for (const { id, init } of declarations) {
      const call = argument(init)
      if (id.type !== "Identifier" || call?.type !== "CallExpression") continue
      const kind = classifyCall(call, scope, statement, id)
      if (!kind) continue
      mixed = true
      if (kind.kind === "citizen" || kind.kind === "construction") anchor = true
    }
    if (mixed)
      return {
        kind: "unclassifiable",
        statement,
        name,
        reason: "multi-declarator statement mixes chart declarations",
        anchor,
      }
  }
  for (const { id, init } of declarations) {
    if (id.type !== "Identifier" || !init) return other(statement)
    names.push(id.name)
    const call = unwrap(init)
    if (call.type === "ClassExpression" && !call.id) {
      const entry = classifyClass(statement, call, scope, false)
      if (entry.kind === "unclassifiable") return { ...entry, name }
    }
    if (call.type === "CallExpression") {
      const kind = classifyCall(call, scope, statement, id)
      if (kind) return { ...kind, statement, name }
      if (childNames.has(id.name)) {
        const state: StateInfo = {
          statement,
          name,
          nameNode: id,
          tag: undefined,
          tagNode: undefined,
          placementOf: undefined,
          children: [],
          dynamicChildren: true,
          branded: false,
          expectError: false,
        }
        return { kind: "state", statement, name, state, pinned: true }
      }
    }
    if (node.kind !== "const" || !isPure(call)) return other(statement)
  }
  return { kind: "movable", statement, name, names, hoisted: false }
}

const classify = (statement: Statement, scope: Scope, childNames: ReadonlySet<string>): Entry => {
  const node = declarationOf(statement)
  if (node.type === "VariableDeclaration") return classifyVariable(statement, node, scope, childNames)
  if (node.type === "FunctionDeclaration" && node.id) {
    return { kind: "movable", statement, name: node.id.name, names: [node.id.name], hoisted: true }
  }
  if (
    node.type === "EmptyStatement" ||
    node.type === "TSInterfaceDeclaration" ||
    node.type === "TSTypeAliasDeclaration" ||
    node.type === "ImportDeclaration" ||
    node.type === "TSImportEqualsDeclaration" ||
    statement.type === "ExportAllDeclaration" ||
    (statement.type === "ExportNamedDeclaration" &&
      (statement.exportKind === "type" || statement.source !== null))
  ) {
    return { kind: "neutral", statement, name: "(type or import)" }
  }
  if (
    statement.type === "ExportDefaultDeclaration" ||
    (statement.type === "ExportNamedDeclaration" && statement.declaration === null) ||
    statement.type === "TSExportAssignment"
  ) {
    const exported =
      statement.type === "ExportDefaultDeclaration" &&
      statement.declaration.type !== "FunctionDeclaration" &&
      statement.declaration.type !== "ClassDeclaration" &&
      statement.declaration.type !== "TSInterfaceDeclaration"
        ? unwrap(statement.declaration)
        : statement.type === "TSExportAssignment"
          ? unwrap(statement.expression)
          : undefined
    if (exported?.type === "ClassExpression" && !exported.id) {
      const entry = classifyClass(statement, exported, scope, false)
      if (entry.kind === "unclassifiable") return entry
    }
    const construction =
      exported?.type === "CallExpression"
        ? isGroup(exported)
          ? { kind: "construction" as const, groupRoots: groupRootsOf(exported, scope) }
          : constructionOf(exported, scope)
        : undefined
    return construction
      ? { ...construction, statement, name: "export" }
      : { kind: "construction", statement, name: "export", exportOnly: true }
  }
  return other(statement)
}

interface References {
  /** Includes type uses, which must remain in scope if a declaration moves into a component. */
  readonly all: Set<string>
  readonly runtime: Set<string>
  readonly eager: Set<string>
  readonly reads: Map<string, Set<string>>
}

type Phase = "type" | "lazy" | "eager"

// Collect only free identifiers. A local root inside Component.make deliberately shadows the binding.
// Capture executes a block builder, while the children and rule callbacks wait for discovery.
const referencesOf = (statements: ReadonlyArray<Statement>): References => {
  const refs: References = { all: new Set(), runtime: new Set(), eager: new Set(), reads: new Map() }
  const visit = (node: Node, phase: Phase, hidden: ReadonlySet<string>, execute = false): void => {
    if (node.type === "Identifier") {
      if (!hidden.has(node.name)) {
        refs.all.add(node.name)
        if (phase !== "type") refs.runtime.add(node.name)
        if (phase === "eager") refs.eager.add(node.name)
      }
      if (node.typeAnnotation) visit(node.typeAnnotation, "type", hidden)
      return
    }
    if (node.type === "MemberExpression" && phase === "eager") {
      const root = identifier(node.object)
      const member = node.computed ? literal(node.property) : node.property.name
      if (root && member && !hidden.has(root)) {
        const names = refs.reads.get(root) ?? new Set()
        names.add(member)
        refs.reads.set(root, names)
      }
    }
    if (node.type === "BlockStatement" || node.type === "TSModuleBlock" || node.type === "StaticBlock") {
      hidden = new Set([...hidden, ...bindingsOf(node.body)])
    } else if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration"
    ) {
      hidden = new Set([...hidden, ...parameterNames(node.params), ...(node.id ? [node.id.name] : [])])
      if (!execute && phase === "eager") phase = "lazy"
    } else if (node.type === "CatchClause" && node.param) {
      const locals = new Set(hidden)
      addBindings(node.param, locals)
      hidden = locals
    } else if (node.type === "ClassExpression" && node.id) {
      hidden = new Set([...hidden, node.id.name])
    } else if (
      node.type === "TSTypeAliasDeclaration" ||
      node.type === "TSInterfaceDeclaration" ||
      node.type === "TSTypeQuery"
    ) {
      phase = "type"
    }
    forChildren(node, (child, key) => {
      if (key === "id" && node.type !== "VariableDeclarator") return
      if (key === "id" && node.type === "VariableDeclarator") {
        if (node.id.typeAnnotation) visit(node.id.typeAnnotation, "type", hidden)
        return
      }
      if (key === "key" && "computed" in node && !node.computed) return
      if (key === "property" && node.type === "MemberExpression" && !node.computed) return
      if (
        key === "exported" ||
        key === "imported" ||
        key === "label" ||
        (node.type === "TSQualifiedName" && key === "right")
      )
        return
      let childPhase = phase
      if (
        key === "typeArguments" ||
        key === "typeParameters" ||
        key === "implements" ||
        key === "typeAnnotation" ||
        key === "returnType" ||
        key === "superTypeArguments"
      )
        childPhase = "type"
      if (key === "value" && node.type === "PropertyDefinition" && !node.static && phase === "eager")
        childPhase = "lazy"
      // A noncanonical expression-bodied component is a CS3 fold, never a second reorder
      // competing with the fold for its root statement.
      const componentBlock =
        child.type === "ArrowFunctionExpression" && child.body.type === "BlockStatement"
      const invoked =
        node.type === "CallExpression" &&
        (key === "callee" ||
          (key === "arguments" &&
            ((callName(node) === "Component.make" && componentBlock) || isGroup(node))))
      const wrapped =
        key === "expression" &&
        (node.type === "ParenthesizedExpression" ||
          node.type === "TSAsExpression" ||
          node.type === "TSNonNullExpression" ||
          node.type === "TSSatisfiesExpression" ||
          node.type === "TSTypeAssertion")
      visit(child, childPhase, hidden, invoked || (wrapped && execute))
    })
  }
  for (const statement of statements) visit(statement, "eager", new Set())
  return refs
}

// The first six names belong to CommonJS. A class with one of them can stop the compiled file from loading.
const reservedWords = new Set(
  "__dirname __esModule __filename exports module require any arguments bigint boolean eval infer intrinsic keyof never number object readonly string symbol undefined unique unknown await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(
    " ",
  ),
)
const isIdentifierName = (name: string): boolean =>
  /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u.test(name) && !reservedWords.has(name)

const groupBy = <A, K>(items: Iterable<A>, keyOf: (item: A) => K): Map<K, A[]> => {
  const groups = new Map<K, A[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

const forbiddenSuffix = /(?:Root|Region)+$/

const checkNames = (
  states: ReadonlyArray<StateInfo>,
  entries: ReadonlyArray<Entry>,
  occupied: ReadonlySet<string>,
  report: Report,
  renames: StateRenameIntent[],
): void => {
  const sharing = groupBy(states, (state) => state.tag)
  const companions = new Set(
    entries
      .filter(
        (entry) =>
          (entry.kind === "construction" && entry.rootRef !== undefined) ||
          (entry.kind === "citizen" &&
            (entry.occurrenceOf !== undefined || entry.sourceRootRef !== undefined)),
      )
      .map((entry) => entry.name),
  )
  const candidates: StateRenameIntent[] = []
  for (const state of states) {
    const { name, tag } = state
    if (tag === undefined || state.expectError) continue
    const suffix = forbiddenSuffix.test(name) || forbiddenSuffix.test(tag)
    const available =
      !state.branded &&
      sharing.get(tag)?.length === 1 &&
      isIdentifierName(tag) &&
      (name === tag || !occupied.has(tag))
    if (!available || (name === tag && !suffix)) continue
    candidates.push({ state, target: tag.replace(forbiddenSuffix, "") })
  }
  // Check the final names together, including tags retained by exempt or unselected states.
  const competing = groupBy(candidates, (intent) => intent.target)
  const proposed = new Map(candidates.map((intent) => [intent.state, intent.target]))
  for (const state of states) {
    const { name, tag, nameNode, tagNode } = state
    if (tag === undefined || state.expectError) continue
    const target = proposed.get(state)
    const fixable =
      target !== undefined &&
      isIdentifierName(target) &&
      competing.get(target)?.length === 1 &&
      (tag === target || !sharing.has(target)) &&
      (target === name || !occupied.has(target) || companions.has(target))
    if (target !== undefined && name !== tag)
      report("CS4", nameNode, name, `State class '${name}' must match its tag '${tag}'`, fixable)
    if (forbiddenSuffix.test(name) || forbiddenSuffix.test(tag))
      report(
        "CS5",
        forbiddenSuffix.test(name) ? nameNode : (tagNode ?? nameNode),
        name,
        `State '${name}' (tag '${tag}') must drop the Root/Region suffix` +
          (fixable ? ` and use '${target}'` : ". No safe automatic rename is available"),
        fixable,
      )
    if (fixable) renames.push({ state, target })
  }
}

// Oxc reports the presence of the modifier but has no token for it. Restrict the scan to the
// modifier list, excluding decorators and comments, and preserve every newline and comment.
const readonlySpan = (
  member: PropertyDefinition,
  text: string,
  comments: ReadonlyArray<Comment>,
): Span | undefined => {
  const from = member.decorators.at(-1)?.end ?? member.start
  const prefix = text.slice(from, member.key.start)
  for (const match of prefix.matchAll(/\breadonly\b[ \t]*/g)) {
    const start = from + match.index
    if (comments.some((comment) => comment.start <= start && start < comment.end)) continue
    return { start, end: start + match[0].length }
  }
  return undefined
}

const checkStatics = (
  state: StateInfo,
  text: string,
  comments: ReadonlyArray<Comment>,
  report: Report,
): void => {
  const node = declarationOf(state.statement)
  if (node.type !== "ClassDeclaration") return
  for (const member of node.body.body) {
    if (
      member.type !== "PropertyDefinition" ||
      !member.static ||
      !member.readonly ||
      member.computed ||
      member.key.type !== "Identifier" ||
      !declarationStatics.has(member.key.name)
    )
      continue
    const span = readonlySpan(member, text, comments)
    if (span)
      report(
        "CS6",
        span,
        state.name,
        `static ${member.key.name} already preserves its exact declaration type. The readonly modifier is redundant`,
        true,
      )
  }
}

interface Tree {
  readonly root: StateInfo
  readonly members: ReadonlyArray<StateInfo>
}

interface Topology {
  readonly byName: ReadonlyMap<string, StateInfo>
  readonly parentOf: ReadonlyMap<StateInfo, StateInfo>
  readonly treeOf: ReadonlyMap<StateInfo, Tree>
  readonly cycles: ReadonlySet<StateInfo>
}

const topologyOf = (states: ReadonlyArray<StateInfo>, owner: StateInfo | undefined): Topology => {
  const all = owner ? [owner, ...states] : states
  const byName = new Map(all.map((state) => [state.name, state]))
  const parentOf = new Map<StateInfo, StateInfo>()
  const childrenOf = new Map<StateInfo, StateInfo[]>()
  // A shared child appears once, under the first parent to claim it in source order.
  for (const state of all) {
    const children: StateInfo[] = []
    for (const name of state.children) {
      const child = byName.get(name)
      if (child && child !== owner) {
        children.push(child)
        if (!parentOf.has(child)) parentOf.set(child, state)
      }
    }
    childrenOf.set(state, children)
  }

  // Check the entire graph, including edges ignored by first-mount traversal.
  const cycles = new Set<StateInfo>()
  const active = new Set<StateInfo>()
  const finished = new Set<StateInfo>()
  const inspect = (state: StateInfo): void => {
    if (finished.has(state)) return
    if (active.has(state)) {
      const path = [...active]
      for (const participant of path.slice(path.indexOf(state))) cycles.add(participant)
      return
    }
    active.add(state)
    for (const child of childrenOf.get(state) ?? []) inspect(child)
    active.delete(state)
    finished.add(state)
  }
  for (const state of all) inspect(state)

  const treeOf = new Map<StateInfo, Tree>()
  const startTree = (root: StateInfo) => {
    const members: StateInfo[] = []
    const tree = { root, members }
    const walk = (state: StateInfo): void => {
      if (treeOf.has(state)) return
      treeOf.set(state, tree)
      members.push(state)
      for (const child of childrenOf.get(state) ?? []) {
        if (parentOf.get(child) === state) walk(child)
      }
    }
    walk(root)
  }
  for (const root of all) if (!parentOf.has(root)) startTree(root)
  // Keep independent CS1 findings visible even in a block containing a topology cycle.
  for (const state of all) if (!treeOf.has(state)) startTree(state)
  return { byName, parentOf, treeOf, cycles }
}

interface ScopeModel {
  readonly entries: ReadonlyArray<Entry>
  readonly groups: ReadonlyMap<Statement, ReadonlyArray<Statement>>
  readonly references: ReadonlyMap<Entry, References>
  readonly topology: Topology
}

const groupFor = (model: ScopeModel, entry: Entry): ReadonlyArray<Statement> =>
  model.groups.get(entry.statement) ?? [entry.statement]

const componentStates = (body: ReadonlyArray<Statement>, scope: Scope): StateInfo[] =>
  body.flatMap((statement) => {
    const declaration = declarationOf(statement)
    if (declaration.type !== "ClassDeclaration") return []
    const entry = classifyClass(statement, declaration, scope, false)
    return isState(entry) ? [entry.state] : []
  })

const foldComponent = (
  component: ComponentInfo,
  builder: ArrowFunctionExpression,
  rootName: string,
  model: ScopeModel,
): FoldIntent | string => {
  const root = model.topology.byName.get(rootName)
  const tree = root && model.topology.treeOf.get(root)
  if (!tree || !root || tree.root !== root)
    return `returned root '${rootName}' does not head a local state tree`
  const states = model.entries
    .filter(isState)
    .filter((entry) => model.topology.treeOf.get(entry.state) === tree)
  const moving = new Set<Entry>(states)
  const citizens = model.entries
    .filter(isCitizen)
    .filter((entry) => entry.statement !== component.statement)
  // Close over chart-specific definitions used by other moved citizens too.
  for (const entry of moving) {
    const refs = model.references.get(entry)?.all
    for (const citizen of citizens) {
      if (refs?.has(citizen.name) || citizen.rulesRoot === rootName) moving.add(citizen)
    }
  }
  const params = parameterNames(builder.params)
  const foldedCitizens = citizens.filter((entry) => moving.has(entry))
  const declarations = new Map(
    [...foldedCitizens, ...tree.members].map((member, index) => [member.name, index]),
  )
  const componentIndex = model.entries.findIndex((entry) => entry.statement === component.statement)
  const positions = [component.statement.start, ...[...moving].map((entry) => entry.statement.start)]
  const first = Math.min(...positions)
  const last = Math.max(...positions)
  if (
    model.entries.some(
      (entry) =>
        (entry.kind === "other" || entry.kind === "unclassifiable") &&
        entry.statement.start > first &&
        entry.statement.start < last,
    )
  )
    return "moving the state tree would cross an evaluation barrier"
  for (const param of params) {
    if (declarations.has(param)) return `component parameter '${param}' collides with a folded declaration`
  }
  for (const entry of moving) {
    if (
      entry.statement.type === "ExportNamedDeclaration" ||
      entry.statement.type === "ExportDefaultDeclaration"
    ) {
      return `'${entry.name}' is exported and must remain at module scope`
    }
    if (groupFor(model, entry).length > 1) return `'${entry.name}' must stay with its merged namespace`
    if (entry.kind === "state") {
      if (entry.pinned) return `'${entry.name}' is produced by an opaque call`
      if (model.topology.cycles.has(entry.state)) return `'${entry.name}' participates in a topology cycle`
      if (entry.state.dynamicChildren) return `'${entry.name}' has dynamic children`
    }
    const refs = model.references.get(entry)
    for (const param of params) {
      if (refs?.all.has(param))
        return `component parameter '${param}' would capture a reference in '${entry.name}'`
    }
    for (const name of refs?.eager ?? []) {
      if ((declarations.get(name) ?? -1) > (declarations.get(entry.name) ?? -1))
        return `'${entry.name}' eagerly reads '${name}' before its initialization in the folded tree`
    }
    for (const other of model.entries.slice(componentIndex + 1)) {
      if (moving.has(other) || other.kind === "neutral" || (other.kind === "movable" && other.hoisted))
        continue
      if (refs?.eager.has(other.name))
        return `'${entry.name}' needs '${other.name}' initialized before capture`
    }
  }
  for (const entry of model.entries) {
    if (moving.has(entry) || entry.statement === component.statement) continue
    for (const reference of model.references.get(entry)?.all ?? []) {
      if (declarations.has(reference)) return `'${reference}' is referenced outside the folded tree`
    }
  }
  return {
    component,
    rootName,
    root,
    members: tree.members,
    citizens: foldedCitizens.map((entry) => entry.statement),
  }
}

const checkComponent = (
  component: ComponentInfo,
  model: ScopeModel,
  scope: Scope,
  report: Report,
  folds: FoldIntent[],
  bindingRenames: BindingRenameIntent[],
): ReadonlySet<string> => {
  const { statement, name, call } = component
  const childMembers = new Set<string>()
  const refuse = (reason: string, span: Span = statement) => {
    report("CS3", span, name, `Component '${name}' cannot use this definition because ${reason}`, false)
    return childMembers
  }
  const builder = argument(call.arguments[0])
  if (call.arguments.length !== 1) return refuse("Component.make must receive exactly one arrow body")
  if (builder?.type !== "ArrowFunctionExpression" || builder.async)
    return refuse("the body must be an arrow function that returns synchronously")
  if (builder.body.type !== "BlockStatement") {
    const rootName = identifier(builder.body)
    if (!rootName) return refuse("the expression body does not return a plain state identifier")
    const fold = foldComponent(component, builder, rootName, model)
    if (typeof fold === "string") return refuse(`the fold is refused. ${fold}`)
    report(
      "CS3",
      statement,
      name,
      `Component '${name}' uses an expression body. Use a block, rename the binding to the root state's name, declare its tree locally and end with 'return ${rootName}'`,
      true,
    )
    folds.push(fold)
    return childMembers
  }
  const body = builder.body.body
  const last = body.at(-1)
  if (last?.type !== "ReturnStatement")
    return refuse("the block body must end with a return of the root state class")
  if (!last.argument) return refuse("the block body must return the root state")
  const returned = identifier(last.argument)
  if (!returned) return refuse("the block body must return the root state by name")
  const inner = scopeFor(callbackScope(scope, builder, false), body)
  const states = componentStates(body, inner)
  const root = states.find((state) => state.name === returned)
  if (!root)
    return refuse(`returned root '${returned}' is not a state class declared in the block body`, last)
  if (states.some((other) => other.children.includes(root.name))) {
    return refuse(`returned state '${returned}' is a child of another local state`, last)
  }
  for (const child of root.children) {
    const state = states.find((item) => item.name === child) ?? model.topology.byName.get(child)
    childMembers.add(state?.tag ?? child)
  }
  if (name !== returned) {
    report(
      "CS3",
      statement,
      name,
      `Component binding '${name}' must be renamed to its root state's name '${returned}' so the inner class shadows the binding`,
      true,
    )
    bindingRenames.push({ component, target: returned })
  }
  return childMembers
}

// Sorting by the house order alone can introduce reads before initialization. Select the
// highest-priority declaration whose prerequisites are all satisfied, breaking ties by source order.
const topologicalOrder = <A>(
  nodes: ReadonlyArray<A>,
  dependencies: ReadonlyMap<A, ReadonlySet<A>>,
  priority: (node: A) => number,
): A[] => {
  const out = new Map<A, A[]>()
  const degree = new Map<A, number>()
  const available: A[] = []
  for (const node of nodes) {
    const needs = dependencies.get(node)
    if (!needs?.size) available.push(node)
    else {
      degree.set(node, needs.size)
      for (const dep of needs) {
        const next = out.get(dep)
        if (next) next.push(node)
        else out.set(dep, [node])
      }
    }
  }
  const order: A[] = []
  const source = new Map(nodes.map((node, index) => [node, index]))
  const before = (a: A, b: A) => priority(a) - priority(b) || (source.get(a) ?? 0) - (source.get(b) ?? 0)
  while (available.length > 0) {
    let best = 0
    for (const [index, candidate] of available.entries()) {
      const first = available[best]
      if (first !== undefined && before(candidate, first) < 0) best = index
    }
    const [node] = available.splice(best, 1)
    if (node === undefined) break
    order.push(node)
    for (const dependent of out.get(node) ?? []) {
      const remaining = (degree.get(dependent) ?? 1) - 1
      degree.set(dependent, remaining)
      if (remaining === 0) available.push(dependent)
    }
  }
  return order
}

interface Ownership {
  readonly owner: ReadonlyMap<Entry, Tree>
  readonly assemblies: ReadonlyMap<Entry, ReadonlyArray<Tree>>
  readonly orderedTrees: ReadonlyArray<Tree>
  readonly cycle: Tree | undefined
}

const ownersOf = (nodes: ReadonlyArray<Entry>, model: ScopeModel): Ownership => {
  const { topology, references } = model
  const owner = new Map<Entry, Tree>()
  const assemblies = new Map<Entry, Tree[]>()
  const users = new Map<string, Tree>()
  const constructions = new Map<string, Tree>()
  const handles = new Map<string, Tree>()
  const trees = new Set<Tree>()
  for (const node of nodes.filter(isState)) {
    const tree = topology.treeOf.get(node.state)
    if (!tree) continue
    owner.set(node, tree)
    trees.add(tree)
    for (const name of references.get(node)?.runtime ?? []) if (!users.has(name)) users.set(name, tree)
  }
  const treeFor = (name: string | undefined): Tree | undefined => {
    const state = name && topology.byName.get(name)
    const tree = state ? topology.treeOf.get(state) : undefined
    return tree && trees.has(tree) ? tree : undefined
  }
  for (const node of nodes) {
    if (node.kind !== "construction") continue
    const tree = treeFor(node.rootRef)
    if (tree) {
      owner.set(node, tree)
      constructions.set(node.name, tree)
      if (node.handle) handles.set(node.handle, tree)
      assemblies.set(node, [tree])
    } else if (node.groupRoots) {
      const roots = node.groupRoots.flatMap((name) => {
        const root = treeFor(name)
        return root ? [root] : []
      })
      assemblies.set(node, roots)
      // A recursive group with several trees assembles after its last member.
      const last = [...trees].filter((candidate) => roots.includes(candidate)).at(-1)
      if (last) owner.set(node, last)
    }
  }
  const requires = new Map<Tree, Set<Tree>>()
  const first = [...trees][0]
  for (const entry of nodes.filter(isCitizen)) {
    const inline = treeFor(entry.sourceRootRef)
    const source = entry.occurrenceOf ? constructions.get(entry.occurrenceOf) : inline
    const tree =
      treeFor(entry.rulesRoot) ?? users.get(entry.name) ?? handles.get(entry.name) ?? source ?? first
    if (tree) owner.set(entry, tree)
    if (inline) assemblies.set(entry, [inline])
    if (source && tree && source !== tree) {
      const needs = requires.get(tree) ?? new Set<Tree>()
      needs.add(source)
      requires.set(tree, needs)
    }
  }
  const firstPosition = new Map<Tree, number>()
  for (const [index, node] of nodes.entries()) {
    const tree = owner.get(node)
    if (tree && !firstPosition.has(tree)) firstPosition.set(tree, index)
  }
  const orderedTrees = topologicalOrder([...trees], requires, (tree) => firstPosition.get(tree) ?? 0)
  return { owner, assemblies, orderedTrees, cycle: [...trees].find((tree) => !orderedTrees.includes(tree)) }
}

const dependenciesOf = (
  nodes: ReadonlyArray<Entry>,
  model: ScopeModel,
  ownership: Ownership,
  componentChildren: ReadonlyMap<string, ReadonlySet<string>>,
): Map<Entry, Set<Entry>> => {
  const declared = new Map<string, Entry>()
  for (const node of nodes) {
    if (node.kind === "movable") {
      if (!node.hoisted) for (const name of node.names) declared.set(name, node)
    } else if (node.name !== "export") declared.set(node.name, node)
  }
  const dependencies = new Map<Entry, Set<Entry>>()
  for (const node of nodes) {
    const refs = model.references.get(node)
    if (!refs) continue
    const needs = new Set<Entry>()
    const discovery = new Set<Entry>()
    const add = (name: string, target: Set<Entry>) => {
      const dep = declared.get(name)
      if (dep && dep !== node) target.add(dep)
    }
    for (const name of refs.eager) add(name, needs)
    for (const [name, reads] of refs.reads) {
      const dep = declared.get(name)
      const component =
        dep?.kind === "state"
          ? dep.state.placementOf
          : dep?.kind === "citizen"
            ? dep.component?.name
            : undefined
      if (!component) continue
      const children = componentChildren.get(component)
      for (const member of reads) {
        if (discoveryMembers.has(member) || children?.has(member)) add(name, discovery)
      }
    }
    for (const tree of ownership.assemblies.get(node) ?? []) {
      for (const state of tree.members) add(state.name, discovery)
    }
    // Iterating the growing set computes the closure, including nested component placements.
    // Schema statics such as Placement.ast require the class alone and never enter this walk.
    for (const dep of discovery) {
      needs.add(dep)
      if (dep.kind !== "state" && !(dep.kind === "citizen" && dep.component)) continue
      for (const name of model.references.get(dep)?.runtime ?? []) add(name, discovery)
    }
    dependencies.set(node, needs)
  }
  return dependencies
}

const prioritiesFor = (
  nodes: ReadonlyArray<Entry>,
  ownership: Ownership,
  dependencies: ReadonlyMap<Entry, ReadonlySet<Entry>>,
): Map<Entry, number> => {
  const { owner, orderedTrees } = ownership
  const priority = new Map<Entry, number>()
  const sequence = (entry: Entry) => priority.set(entry, (priority.size + 1) * 2)
  for (const node of nodes) if (node.kind === "alphabet") sequence(node)
  const entriesByTree = groupBy(nodes, (entry) => owner.get(entry))
  const stateEntries = new Map(nodes.filter(isState).map((node) => [node.state, node]))
  for (const tree of orderedTrees) {
    const members = entriesByTree.get(tree) ?? []
    for (const node of members) if (node.kind === "citizen") sequence(node)
    for (const state of tree.members) {
      const node = stateEntries.get(state)
      if (node) sequence(node)
    }
    for (const node of members) if (node.kind === "construction") sequence(node)
  }
  for (const node of nodes) if (node.kind !== "movable" && !priority.has(node)) sequence(node)

  // A helper moves immediately before the earliest chart declaration that needs it, transitively.
  // An unrelated helper stays attached to the following source declaration.
  for (const [entry, rank] of priority) {
    const pending = new Set(dependencies.get(entry))
    for (const dependency of pending) {
      if (dependency.kind !== "movable" || priority.has(dependency)) continue
      priority.set(dependency, rank - 1)
      for (const nested of dependencies.get(dependency) ?? []) pending.add(nested)
    }
  }
  let next = Number.MAX_SAFE_INTEGER
  for (const node of [...nodes].reverse()) {
    if (node.kind !== "movable") next = (priority.get(node) ?? next) - 1
    else if (!priority.has(node)) priority.set(node, next)
  }
  return priority
}

const refusalFor = (entries: ReadonlyArray<Entry>, topology: Topology): string | undefined => {
  for (const entry of entries) {
    if (entry.kind === "unclassifiable") return `'${entry.name}' cannot be classified`
    if (entry.kind !== "state") continue
    if (topology.cycles.has(entry.state)) return `'${entry.name}' participates in a topology cycle`
    if (entry.pinned) return `'${entry.name}' is produced by an opaque call whose evaluation is pinned`
    if (entry.state.dynamicChildren) return `'${entry.name}' has dynamic children`
  }
  return undefined
}

// Keep the longest subsequence already in group order. One interloper between a parent and
// several children should point at the interloper, not at every remaining child and the assembly.
const interleavedEntries = (entries: ReadonlyArray<Entry>, rank: ReadonlyMap<Entry, number>) => {
  const tails: Entry[] = []
  const predecessor = new Map<Entry, Entry | undefined>()
  for (const entry of entries) {
    const position = rank.get(entry) ?? 0
    let left = 0
    let right = tails.length
    while (left < right) {
      const middle = (left + right) >>> 1
      const candidate = tails[middle]
      if (candidate && (rank.get(candidate) ?? 0) < position) left = middle + 1
      else right = middle
    }
    predecessor.set(entry, tails[left - 1])
    tails[left] = entry
  }
  const displaced = new Set(entries)
  for (let last = tails.at(-1); last; last = predecessor.get(last)) displaced.delete(last)
  return displaced
}

const checkRun = (
  run: ReadonlyArray<Entry>,
  model: ScopeModel,
  componentChildren: ReadonlyMap<string, ReadonlySet<string>>,
  splitTrees: ReadonlySet<Tree>,
  report: Report,
  reorders: ReorderIntent[],
): void => {
  const nodes = run.filter((entry) => entry.kind !== "neutral" && entry.kind !== "unclassifiable")
  if (!nodes.some(isChartAnchor)) return
  const ownership = ownersOf(nodes, model)
  const { owner, cycle } = ownership
  if (cycle) {
    report(
      "CS1",
      cycle.root.statement,
      cycle.root.name,
      "Chart trees in this block form a mounting dependency cycle",
      false,
    )
    return
  }
  const dependencies = dependenciesOf(nodes, model, ownership, componentChildren)
  const priority = prioritiesFor(nodes, ownership, dependencies)
  const order = topologicalOrder(
    nodes,
    dependencies,
    (entry) => priority.get(entry) ?? Number.MAX_SAFE_INTEGER,
  )
  if (order.length !== nodes.length) {
    const blocked = nodes.find((entry) => !order.includes(entry))
    if (blocked)
      report(
        "CS1",
        blocked.statement,
        blocked.name,
        `Declarations in this block form an eager reference cycle through '${blocked.name}'. No order can satisfy it`,
        false,
      )
    return
  }
  const first = nodes.find((entry, index) => entry !== order[index])
  if (!first) return

  const split = ownership.orderedTrees.find((tree) => splitTrees.has(tree))
  const refusal = split
    ? `'${split.root.name}' is split across an evaluation barrier`
    : refusalFor(run, model.topology)
  const feasible = refusal === undefined
  const required = order.map((entry) => entry.name).join(", ")
  const explain = (rule: "CS1" | "CS2", entry: Entry) =>
    report(
      rule,
      entry.statement,
      entry.name,
      `Declaration '${entry.name}' is out of chart house order. The required order: ${required}${refusal ? `. Reorder refused because ${refusal}` : ""}`,
      feasible,
    )

  // CS2 compares the state subsequence of each tree, independent of alphabet and citizen positions.
  const sourceStates = groupBy(nodes.filter(isState), (entry) => owner.get(entry))
  const sortedStates = groupBy(order.filter(isState), (entry) => owner.get(entry))
  let topologyMismatch = false
  for (const [tree, states] of sourceStates) {
    const sorted = sortedStates.get(tree)
    const displaced = states.find((entry, index) => entry !== sorted?.[index])
    if (!displaced) continue
    topologyMismatch = true
    if (tree && !splitTrees.has(tree) && !states.some((entry) => model.topology.cycles.has(entry.state)))
      explain("CS2", displaced)
  }

  // For CS1, interchangeable state slots erase *only* the within-tree permutation. An inversion
  // now identifies a late alphabet/citizen or interleaved tree, even if CS2 also diagnosed the run.
  const offsets = new Map<Tree, number>()
  const rank = new Map<Entry, number>()
  for (const [index, entry] of order.entries()) {
    const tree = owner.get(entry)
    if (tree && entry.kind === "state") {
      const offset = offsets.get(tree) ?? 0
      rank.set(sourceStates.get(tree)?.[offset] ?? entry, index)
      offsets.set(tree, offset + 1)
    } else rank.set(entry, index)
  }
  const misplaced = new Set<Entry>()
  // An assembly can precede its last dependency even if another tree intervenes. Pin the
  // diagnostic to the eager reader itself, independently of the nearest group inversion.
  for (const entry of nodes) {
    if (entry.kind !== "movable" && !ownership.assemblies.has(entry)) continue
    for (const dependency of dependencies.get(entry) ?? []) {
      if (
        entry.statement.start < dependency.statement.start &&
        (entry.kind === "movable" || dependency.kind === "state")
      ) {
        misplaced.add(entry)
        break
      }
    }
  }
  // A late event or citizen has an unambiguous location. Diagnose it there before breaking
  // ties among interleaved trees, even when moving an earlier state would take fewer edits.
  let latest = -1
  const latestInTree = new Map<Tree | undefined, number>()
  for (const entry of nodes) {
    if (entry.kind === "movable") continue
    const position = rank.get(entry) ?? 0
    const tree = owner.get(entry)
    const prior = latestInTree.get(tree) ?? -1
    if (entry.kind === "alphabet" && position < latest) misplaced.add(entry)
    if (entry.kind === "citizen" && position < prior) misplaced.add(entry)
    if (entry.kind === "construction" || entry.kind === "state")
      latestInTree.set(tree, Math.max(prior, position))
    latest = Math.max(latest, position)
  }
  const remaining = nodes.filter((entry) => entry.kind !== "movable" && !misplaced.has(entry))
  for (const entry of interleavedEntries(remaining, rank)) misplaced.add(entry)
  if (!topologyMismatch && misplaced.size === 0) misplaced.add(first)
  for (const entry of misplaced) explain("CS1", entry)
  reorders.push({
    slots: run.map((entry) => groupFor(model, entry)),
    order: order.map((entry) => groupFor(model, entry)),
    feasible,
  })
}

const runsOf = (entries: ReadonlyArray<Entry>): Entry[][] => {
  const runs: Entry[][] = []
  let current: Entry[] = []
  for (const entry of entries) {
    if (entry.kind === "other") {
      if (current.length) runs.push(current)
      current = []
    } else current.push(entry)
  }
  if (current.length) runs.push(current)
  return runs
}

/** Analyze one source. Every intent points into the returned program, including export wrappers. */
export const analyzeChartStyleIntents = (path: string, text: string): ChartStyleAnalysis => {
  const result = parseSync(path, text, { lang: /[jt]sx$/.test(path) ? "tsx" : "ts" })
  const { program, comments } = result
  const position = lineIndex(text)
  const diagnostics: ChartStyleDiagnostic[] = []
  const renames: StateRenameIntent[] = []
  const bindingRenames: BindingRenameIntent[] = []
  const folds: FoldIntent[] = []
  const reorders: ReorderIntent[] = []
  const report: Report = (rule, { start, end }, declaration, message, fixable) => {
    diagnostics.push({ path, ...position(start), start, end, rule, declaration, message, fixable })
  }
  const analysis: ChartStyleAnalysis = {
    sourceFile: program,
    program,
    comments,
    sourceText: text,
    diagnostics,
    intents: { renames, bindingRenames, folds, reorders },
  }
  for (const { severity, labels, message } of result.errors)
    if (severity === "Error") report("syntax", labels[0] ?? { start: 0, end: 0 }, "(file)", message, false)
  if (diagnostics.length > 0) return analysis

  const witnesses = new Set<number>()
  for (const comment of comments) {
    if (comment.type !== "Line" || !/^\s*@ts-expect-error(?:\s|$)/.test(comment.value)) continue
    const { line, column } = position(comment.start)
    if (!text.slice(comment.start - column + 1, comment.start).trim()) witnesses.add(line + 1)
  }

  const namespaceOwners = new Map<TSModuleBlock, StateInfo>()
  const processScope = (statements: ReadonlyArray<Statement>, scope: Scope, owner?: StateInfo) => {
    const classEntries = new Map<Statement, Entry>()
    const namespaces = new Map<string, Statement[]>()
    const childNames = new Set<string>(owner?.children)
    for (const statement of statements) {
      const node = declarationOf(statement)
      if (node.type === "ClassDeclaration") {
        const { line, column } = position(statement.start)
        const guarded =
          witnesses.has(line) && !text.slice(statement.start - column + 1, statement.start).trim()
        const entry = classifyClass(statement, node, scope, guarded)
        classEntries.set(statement, entry)
        if (isState(entry)) {
          checkStatics(entry.state, text, comments, report)
          for (const child of entry.state.children) childNames.add(child)
        }
      }
      if (node.type === "TSModuleDeclaration" && node.id.type === "Identifier" && node.body) {
        const group = namespaces.get(node.id.name) ?? []
        group.push(statement)
        namespaces.set(node.id.name, group)
      }
    }

    const entries: Entry[] = []
    const groups = new Map<Statement, ReadonlyArray<Statement>>()
    for (const [index, statement] of statements.entries()) {
      if (groups.has(statement)) continue
      const entry = classEntries.get(statement) ?? classify(statement, scope, childNames)
      entries.push(entry)
      groups.set(statement, [statement])
      if (!classEntries.has(statement)) continue
      const companions = namespaces.get(entry.name)
      const next = statements[index + 1]
      if (!next || companions?.length !== 1 || companions[0] !== next) continue
      const companion = declarationOf(next)
      if (companion.type !== "TSModuleDeclaration" || !companion.body) continue
      const group = [statement, next]
      groups.set(statement, group)
      groups.set(next, group)
      if (entry.kind === "state") namespaceOwners.set(companion.body, entry.state)
    }
    if (!entries.some(isChartAnchor)) return
    for (const entry of entries) {
      if (entry.kind === "unclassifiable") {
        report(
          "CS1",
          entry.statement,
          entry.name,
          `Declaration '${entry.name}' cannot be classified into the chart narrative because ${entry.reason}`,
          false,
        )
      }
    }
    const states = entries.filter(isState).map((entry) => entry.state)
    const topology = topologyOf(states, owner)
    const references = new Map(
      entries.map((entry) => [entry, referencesOf(groups.get(entry.statement) ?? [entry.statement])]),
    )
    const model: ScopeModel = { entries, groups, references, topology }
    const componentChildren = new Map<string, ReadonlySet<string>>()
    for (const entry of entries.filter(isCitizen)) {
      if (entry.component) {
        componentChildren.set(
          entry.name,
          checkComponent(entry.component, model, scope, report, folds, bindingRenames),
        )
      }
    }
    checkNames(states, entries, scope.names, report, renames)
    for (const state of topology.cycles) {
      report(
        "CS2",
        state.statement,
        state.name,
        `State '${state.name}' participates in a topology cycle. Ordering is ambiguous`,
        false,
      )
    }
    const runs = runsOf(entries)
    const runByTree = new Map<Tree, Entry[]>()
    const splitTrees = new Set<Tree>()
    for (const run of runs) {
      for (const entry of run.filter(isState)) {
        const tree = topology.treeOf.get(entry.state)
        if (!tree) continue
        const previous = runByTree.get(tree)
        if (previous && previous !== run) splitTrees.add(tree)
        runByTree.set(tree, run)
      }
    }
    for (const tree of splitTrees) {
      report(
        "CS1",
        tree.root.statement,
        tree.root.name,
        `The chart tree rooted at '${tree.root.name}' is split across an evaluation barrier. Please keep the tree's declarations contiguous`,
        false,
      )
      // A barrier rules out the rewrite, but it must not hide an inverted parent/child pair.
      const members = states.filter((state) => topology.treeOf.get(state) === tree)
      const expected = tree.members.filter((state) => state !== owner)
      const displaced = members.find((state, index) => state !== expected[index])
      if (displaced && !members.some((state) => topology.cycles.has(state)))
        report(
          "CS2",
          displaced.statement,
          displaced.name,
          `State '${displaced.name}' is out of topology preorder. Reordering '${tree.root.name}' would cross an evaluation barrier`,
          false,
        )
    }
    for (const run of runs) {
      checkRun(run, model, componentChildren, splitTrees, report, reorders)
    }
  }

  const groupCallbacks = new Set<Node>()
  const visit = (node: Node, outer: Scope): void => {
    let scope = outer
    if (
      node.type === "Program" ||
      node.type === "BlockStatement" ||
      node.type === "TSModuleBlock" ||
      node.type === "StaticBlock"
    ) {
      scope = scopeFor(outer, node.body)
      processScope(node.body, scope, node.type === "TSModuleBlock" ? namespaceOwners.get(node) : undefined)
    } else if (node.type === "CallExpression" && isGroup(node)) {
      const callback = argument(node.arguments[1])
      if (callback) groupCallbacks.add(callback)
    } else if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration"
    ) {
      scope = callbackScope(outer, node, groupCallbacks.has(node))
    }
    forChildren(node, (child) => visit(child, scope))
  }
  visit(program, { names: new Set(), namespaces: new Set(), handles: new Set(), groups: new Set() })
  diagnostics.sort(compareDiagnostics)
  return analysis
}

export const analyzeChartStyleSource = (path: string, text: string): ReadonlyArray<ChartStyleDiagnostic> =>
  analyzeChartStyleIntents(path, text).diagnostics

const typedSource = /\.(?:c|m)?tsx?$/
const scriptSource = /\.(?:[cm]?js|jsx)$/
const declarationSource = /\.d\.(?:c|m)?ts$/
const excludedDirectory = (name: string) =>
  name === "node_modules" || name === "dist" || name.startsWith(".")

const collectSourceFiles = Effect.fnUntraced(function* (root: string, includeScripts: boolean) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directories = [root]
  const files: string[] = []
  for (const directory of directories)
    for (const entry of yield* fs.readDirectory(directory)) {
      const file = path.join(directory, entry)
      const source =
        (typedSource.test(entry) && !declarationSource.test(entry)) ||
        (includeScripts && scriptSource.test(entry))
      // Only descend into real directories and select regular files. A link can point into node_modules.
      const { type } = yield* fs.lstat(file)
      if (type === "Directory" && !excludedDirectory(entry)) directories.push(file)
      else if (type === "File" && source) files.push(file)
    }
  return files
})

const sourceDirectories = ["src", "test", "tests", "examples"]

// Normalize aliases of the workspace, never links inside it. Resolving the
// whole input would hide a symlink in e.g. packages/vendor/src.
const sourceDirectory = Effect.fnUntraced(function* (cwd: string, input: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.resolve(cwd, input)
  let relative = path.relative(cwd, directory)
  if (path.isAbsolute(input) && relative.split(path.sep)[0] === "..") {
    const realCwd = yield* fs.realPath(cwd)
    const root = path.parse(directory).root
    let prefix = root
    for (const part of path.relative(root, directory).split(path.sep)) {
      prefix = path.join(prefix, part)
      const real = yield* fs.realPath(prefix)
      if (real === realCwd) {
        relative = path.relative(prefix, directory)
        break
      }
      // macOS also aliases /var and /tmp for paths outside this workspace.
      if (path.dirname(prefix) === root && real === "/private" + prefix)
        relative = path.relative(cwd, path.join(real, path.relative(prefix, directory)))
    }
  }
  let current = path.resolve(cwd)
  for (const part of relative.split(path.sep)) {
    current = path.resolve(current, part)
    if (!part || part === "..") continue
    if (excludedDirectory(part) || (yield* fs.lstat(current)).type !== "Directory") return
  }
  return current
})

/** Expand explicit files and directories. With no arguments, look for typed sources in
 * the project's usual source, test, example and workspace directories. */
export const discoverSourceFiles = Effect.fnUntraced(function* (
  cwd: string,
  inputs: readonly string[] = [],
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  if (inputs.length) {
    const files = new Set<string>()
    for (const input of inputs) {
      const file = path.resolve(cwd, input)
      const { type } = yield* fs.lstat(file)
      if (type === "Directory") {
        const directory = yield* sourceDirectory(cwd, input)
        if (!directory) continue
        for (const source of (yield* collectSourceFiles(directory, true)).sort()) files.add(source)
      } else if (type === "File" || (type === "SymbolicLink" && (yield* fs.stat(file)).type === "File")) {
        files.add(file)
      }
    }
    return [...files]
  }
  const directories = [...sourceDirectories, "scripts"].map((name) => path.join(cwd, name))
  for (const root of ["packages", "apps"]) {
    const directory = path.join(cwd, root)
    if (!(yield* fs.exists(directory)) || (yield* fs.lstat(directory)).type !== "Directory") continue
    for (const entry of yield* fs.readDirectory(directory)) {
      if (excludedDirectory(entry) || (yield* fs.lstat(path.join(directory, entry))).type !== "Directory")
        continue
      directories.push(...sourceDirectories.map((name) => path.join(directory, entry, name)))
    }
  }
  const files: string[] = []
  for (const directory of directories)
    if ((yield* fs.exists(directory)) && (yield* fs.lstat(directory)).type === "Directory")
      files.push(...(yield* collectSourceFiles(directory, false)))
  return files.sort()
})

export const checkChartStyle = Effect.fn("ChartStyle.check")(function* (options: {
  readonly cwd: string
  readonly files: ReadonlyArray<string>
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = yield* discoverSourceFiles(options.cwd, options.files)
  const diagnostics: ChartStyleDiagnostic[] = []
  for (const file of files) {
    diagnostics.push(
      ...analyzeChartStyleSource(path.relative(options.cwd, file), yield* fs.readFileString(file)),
    )
  }
  return {
    files: files.map((file) => path.relative(options.cwd, file)),
    diagnostics: diagnostics.sort(compareDiagnostics),
  } satisfies ChartStyleCheck
})
