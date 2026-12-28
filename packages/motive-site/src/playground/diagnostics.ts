import type { issues } from "@radiantops/motive"
import * as Schema from "effect/Schema"
import ts from "typescript-ts6"

const Position = Schema.Int.check(Schema.isGreaterThan(0))
export const PlaygroundDiagnostic = Schema.Struct({
  source: Schema.Literals(["typescript", "motive-lint", "graph"]),
  code: Schema.String,
  severity: Schema.Literals(["error", "warning", "info"]),
  message: Schema.String,
  line: Position,
  column: Position,
  endLine: Schema.optionalKey(Position),
  endColumn: Schema.optionalKey(Position),
  path: Schema.optionalKey(Schema.String),
})
export type PlaygroundDiagnostic = typeof PlaygroundDiagnostic.Type

export function mergeDiagnostics(
  ...groups: readonly (readonly PlaygroundDiagnostic[])[]
): PlaygroundDiagnostic[] {
  const rank = { error: 0, warning: 1, info: 2 }
  return groups
    .flat()
    .sort(
      (a, b) =>
        a.line - b.line ||
        a.column - b.column ||
        rank[a.severity] - rank[b.severity] ||
        a.source.localeCompare(b.source) ||
        a.code.localeCompare(b.code) ||
        a.message.localeCompare(b.message),
    )
}

function parse(source: string) {
  return ts.createSourceFile("playground.ts", source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS)
}

function span(file: ts.SourceFile, node: ts.Node | undefined) {
  if (!node) return { line: 1, column: 1 }
  const start = file.getLineAndCharacterOfPosition(node.getStart(file))
  const end = file.getLineAndCharacterOfPosition(node.end)
  return {
    line: start.line + 1,
    column: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
  }
}

export function graphIssuesToDiagnostics(
  findings: ReturnType<typeof issues>,
  source = "",
): PlaygroundDiagnostic[] {
  if (!findings.length) return []
  const file = parse(source)
  const owners = new Map<string, ts.Identifier>()
  function visit(node: ts.Node) {
    if (ts.isClassDeclaration(node) && node.name && stateCall(node)?.alphabet === false) {
      owners.set(node.name.text, node.name)
      if (!owners.has("")) owners.set("", node.name)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return findings.map(({ _tag, path, detail }) => ({
    source: "graph",
    code: _tag,
    severity: "error",
    path,
    message: [path || "Root", detail].filter(Boolean).join(" · "),
    ...span(file, owners.get(path.split(".").at(-1) ?? "")),
  }))
}

type Rule = "CS1" | "CS2" | "CS3" | "CS4" | "CS5" | "CS6"
const stateKinds = new Set([
  "Atomic",
  "Compound",
  "Parallel",
  "Done",
  "Error",
  "DeepHistory",
  "ShallowHistory",
])
// Read the syntax tree only. Computed children and runtime factories cannot
// be ordered reliably without executing the user's code.
function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isExpressionWithTypeArguments(node)
  )
    node = node.expression
  return node
}
function call(node?: ts.Expression) {
  const expr = node && unwrap(node)
  return expr && ts.isCallExpression(expr) && !ts.isOptionalChain(expr) ? expr : undefined
}
function member(expr: ts.Expression): expr is ts.PropertyAccessExpression {
  return ts.isPropertyAccessExpression(expr) && !expr.questionDotToken && ts.isIdentifier(expr.name)
}
function qualifiedName(expr: ts.Expression): string | undefined {
  expr = unwrap(expr)
  if (ts.isIdentifier(expr)) return expr.text
  if (!member(expr)) return undefined
  const owner = qualifiedName(expr.expression)
  return owner === undefined ? undefined : owner + "." + expr.name.text
}
function nameOf(expr: ts.Expression) {
  return qualifiedName(expr) ?? ""
}
function stateCall(node: ts.ClassLikeDeclaration) {
  const clause = node.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword)
  const init = call(clause?.types[0]?.expression)
  const base = init && call(init.expression)
  if (!init || !base) return
  const expr = unwrap(base.expression)
  if (!member(expr)) return
  const owner = qualifiedName(expr.expression)
  const method = expr.name.text
  const placement = method === "as" && owner !== undefined
  const alphabet = owner === "Schema" && (method === "TaggedClass" || method === "TaggedError")
  if (placement || alphabet || (owner === "State" && stateKinds.has(method)))
    return {
      init,
      alphabet,
      placementOf: placement ? owner : undefined,
      branded: (base.typeArguments?.length ?? 0) > 1,
    }
}

function pure(node: ts.Expression): boolean {
  const expr = unwrap(node)
  if (ts.isOptionalChain(expr)) return false
  if (ts.isArrayLiteralExpression(expr)) return expr.elements.every(pure)
  if (ts.isObjectLiteralExpression(expr))
    return expr.properties.every(
      (p) =>
        ts.isShorthandPropertyAssignment(p) ||
        (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && pure(p.initializer)),
    )
  if (ts.isCallExpression(expr)) return nameOf(expr.expression) === "Symbol" && expr.arguments.every(pure)
  return (
    ts.isIdentifier(expr) ||
    (ts.isLiteralExpression(expr) && !ts.isRegularExpressionLiteral(expr)) ||
    ts.isArrowFunction(expr) ||
    ts.isFunctionExpression(expr) ||
    (member(expr) && pure(expr.expression)) ||
    [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(expr.kind)
  )
}

// The CLI uses the native Oxc parser. Keep the graph, canonical naming and
// ordering algorithms aligned with motive-lint/src/style.ts, supplying the
// same declarations and lexical references from Monaco’s TypeScript AST.
type Statement = ts.Statement
type Report = (rule: Rule, node: ts.Node, declaration: string, message: string, fixable: boolean) => void
interface ComponentInfo {
  name: string
  statement: Statement
  call: ts.CallExpression
}
interface StateInfo {
  statement: Statement
  name: string
  nameNode: ts.Identifier
  tag: string | undefined
  tagNode: ts.Expression | undefined
  placementOf: string | undefined
  children: readonly string[]
  dynamicChildren?: boolean
  branded?: boolean
  expectError: boolean
}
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
  | { readonly kind: "state"; readonly state: StateInfo }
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
interface References {
  /** Includes type uses, which must remain in scope if a declaration moves into a component. */
  readonly all: Set<string>
  readonly runtime: Set<string>
  readonly eager: Set<string>
  readonly reads: Map<string, Set<string>>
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
  occupied: ReadonlySet<string>,
  report: Report,
): void => {
  const sharing = groupBy(states, (state) => state.tag)
  for (const state of states) {
    const { name, tag, nameNode, tagNode } = state
    if (tag === undefined || state.expectError) continue
    if (
      name !== tag &&
      !state.branded &&
      isIdentifierName(tag) &&
      !occupied.has(tag) &&
      sharing.get(tag)?.length === 1
    )
      report("CS4", nameNode, name, `State class '${name}' must match its tag '${tag}'`, false)
    if (forbiddenSuffix.test(name) || forbiddenSuffix.test(tag))
      report(
        "CS5",
        forbiddenSuffix.test(name) ? nameNode : (tagNode ?? nameNode),
        name,
        `State '${name}' (tag '${tag}') must drop the Root/Region suffix`,
        false,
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
  readonly groups: ReadonlyMap<Entry, readonly Statement[]>

  readonly references: ReadonlyMap<Entry, References>
  readonly topology: Topology
}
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
  const refusal = split ? `'${split.root.name}' is split across an evaluation barrier` : undefined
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
        entry.statement.getStart() < dependency.statement.getStart() &&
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

function bindings(nodes: readonly (Statement | ts.ParameterDeclaration | ts.VariableDeclaration)[]) {
  const names = new Set<string>()
  function add(name?: ts.BindingName) {
    if (!name) return
    if (ts.isIdentifier(name)) names.add(name.text)
    else for (const element of name.elements) if (ts.isBindingElement(element)) add(element.name)
  }
  for (const node of nodes) {
    if (ts.isVariableStatement(node)) for (const v of node.declarationList.declarations) add(v.name)
    else if (ts.isImportDeclaration(node)) {
      add(node.importClause?.name)
      const spec = node.importClause?.namedBindings
      if (spec && ts.isNamespaceImport(spec)) add(spec.name)
      else if (spec) for (const item of spec.elements) add(item.name)
    } else if (ts.isParameter(node) || ts.isVariableDeclaration(node)) add(node.name)
    else if (
      ts.isClassDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isInterfaceDeclaration(node)
    )
      add(node.name)
    else if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name)) add(node.name)
  }
  return names
}

const isGroup = (node: ts.CallExpression) =>
  !ts.isOptionalChain(node) &&
  nameOf(node.expression) === "Statechart.contract" &&
  node.arguments.length === 2
function environment(scope: Scope, statements: readonly Statement[]) {
  const next = nestedScope(scope, bindings(statements))
  for (const node of statements) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const ns = node.importClause?.namedBindings
      if (ns && ts.isNamespaceImport(ns)) next.namespaces.add(ns.name.text)
    }
    if (ts.isVariableStatement(node))
      for (const variable of node.declarationList.declarations) {
        const init = call(variable.initializer)
        if (
          init &&
          nameOf(init.expression) === "Statechart.contract" &&
          init.arguments.length === 1 &&
          ts.isIdentifier(variable.name)
        )
          next.handles.add(variable.name.text)
      }
  }
  return next
}
function innerScope(scope: Scope, fn: ts.SignatureDeclaration, group = false) {
  const next = nestedScope(scope, bindings(fn.parameters))
  const first = fn.parameters[0]
  if (group && first) {
    if (ts.isIdentifier(first.name)) next.groups.add(first.name.text)
    else if (ts.isObjectBindingPattern(first.name))
      for (const name of bindings([first])) next.handles.add(name)
  }
  return next
}
function idOf(expr?: ts.Expression) {
  const node = expr && unwrap(expr)
  return node && ts.isIdentifier(node) ? node.text : undefined
}
function construction(init: ts.CallExpression, scope: Scope): Construction | undefined {
  const callee = unwrap(init.expression)
  if (!member(callee) || callee.name.text !== "make") return
  const receiver = unwrap(callee.expression)
  const handle = nameOf(receiver)
  if (
    handle === "Statechart" ||
    scope.handles.has(handle) ||
    (handle.includes(".") && scope.groups.has(handle.split(".")[0]!)) ||
    (ts.isCallExpression(receiver) &&
      !ts.isOptionalChain(receiver) &&
      nameOf(receiver.expression) === "Statechart.contract" &&
      receiver.arguments.length === 1)
  )
    return { kind: "construction", rootRef: idOf(init.arguments[0]), handle }
}
function groupRoots(init: ts.CallExpression, scope: Scope) {
  const callback = init.arguments[1] && unwrap(init.arguments[1])
  const roots = new Set<string>()
  function walk(node: ts.Node, env: Scope, locals: Set<string>) {
    if (ts.isBlock(node)) {
      env = environment(env, node.statements)
      locals = new Set([...locals, ...bindings(node.statements)])
    } else if (ts.isFunctionLike(node)) {
      env = innerScope(env, node)
      locals = new Set([...locals, ...bindings(node.parameters)])
    } else if (ts.isCallExpression(node)) {
      const root = construction(node, env)?.rootRef
      if (root && !locals.has(root)) roots.add(root)
    }
    ts.forEachChild(node, (child) => walk(child, env, locals))
  }
  if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)))
    walk(callback.body, innerScope(scope, callback, true), bindings(callback.parameters))
  return [...roots]
}
function classifyCall(
  statement: Statement,
  name: string,
  init: ts.CallExpression,
  scope: Scope,
): DeclarationKind | undefined {
  const maker = nameOf(init.expression)
  if (maker.startsWith("Schema.") || maker === "Namespace.make" || maker === "namespace")
    return { kind: "alphabet" }
  if (isGroup(init)) return { kind: "construction", groupRoots: groupRoots(init, scope) }
  const build = construction(init, scope)
  if (build) return build
  if (maker === "Component.make") return { kind: "citizen", component: { statement, name, call: init } }
  const anchor = init.typeArguments?.[0]
  if (maker === "Rules.of")
    return {
      kind: "citizen",
      rulesRoot:
        anchor && ts.isTypeQueryNode(anchor) && ts.isIdentifier(anchor.exprName)
          ? anchor.exprName.text
          : undefined,
    }
  if (citizenMakers.has(maker)) return { kind: "citizen" }
  const callee = unwrap(init.expression)
  if (
    !member(callee) ||
    !occurrenceMethods.has(callee.name.text) ||
    init.arguments.length !== 1 ||
    !ts.isStringLiteral(unwrap(init.arguments[0]!))
  )
    return
  const receiver = unwrap(callee.expression)
  if (ts.isIdentifier(receiver)) return { kind: "citizen", occurrenceOf: receiver.text }
  if (ts.isCallExpression(receiver) && !ts.isOptionalChain(receiver)) {
    const source = construction(receiver, scope)
    if (source || citizenMakers.has(nameOf(receiver.expression)))
      return { kind: "citizen", sourceRootRef: source?.rootRef }
  }
}

function classifyClass(
  statement: Statement,
  node: ts.ClassLikeDeclaration,
  scope: Scope,
  report?: Report,
): Entry {
  const factory = stateCall(node)
  if (!factory) return other(statement)
  const { init, alphabet, placementOf, branded } = factory
  if (!node.name)
    return {
      statement,
      kind: "unclassifiable",
      reason: "anonymous class",
      anchor: !alphabet,
      name: "(anonymous)",
    }
  const name = node.name.text
  if (alphabet) return { kind: "alphabet", statement, name }
  const children: string[] = []
  let foundStates = false
  let dynamicChildren = false
  for (const member of node.members) {
    if (
      !ts.isPropertyDeclaration(member) ||
      !ts.isIdentifier(member.name) ||
      !declarationStatics.has(member.name.text) ||
      !member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
    )
      continue
    const modifier = member.modifiers.find((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)
    if (modifier)
      report?.(
        "CS6",
        modifier,
        name,
        "Remove readonly from static " + member.name.text + ". It already preserves its declaration type.",
        true,
      )
    if (member.name.text !== "states" || foundStates) continue
    foundStates = true
    const states = call(member.initializer)
    const callback = states?.arguments[0] && unwrap(states.arguments[0])
    if (
      !states ||
      nameOf(states.expression) !== "States.make" ||
      !callback ||
      !ts.isArrowFunction(callback) ||
      callback.parameters.length ||
      ts.isBlock(callback.body) ||
      callback.modifiers?.length
    ) {
      dynamicChildren = true
      continue
    }
    const body = unwrap(callback.body)
    if (!ts.isArrayLiteralExpression(body)) {
      dynamicChildren = true
      continue
    }
    for (const element of body.elements) {
      const ref = unwrap(element)
      const path = qualifiedName(ref)?.split(".")
      if (ts.isIdentifier(ref)) children.push(ref.text)
      else if (path?.[0] && scope.namespaces.has(path[0])) continue
      else if (path?.length === 2 && path[0] === name && path[1]) children.push(path[1])
      else dynamicChildren = true
    }
  }
  const tagNode = init.arguments[0] && unwrap(init.arguments[0])
  const file = statement.getSourceFile()
  const start = statement.getStart(file)
  const line = file.getLineAndCharacterOfPosition(start).line
  const previous = file.getLineStarts()[line - 1]
  const expectError =
    previous !== undefined &&
    ts
      .getLeadingCommentRanges(file.text, statement.getFullStart())
      ?.some(
        (comment) => comment.kind === ts.SyntaxKind.SingleLineCommentTrivia && comment.pos >= previous,
      ) === true &&
    /^\s*\/\/\s*@ts-expect-error(?=\s|$)[^\r\n\u2028\u2029]*\s*$/u.test(file.text.slice(previous, start))
  return {
    statement,
    name,
    kind: "state",
    state: {
      statement,
      name,
      nameNode: node.name,
      tagNode,
      tag: tagNode && ts.isStringLiteral(tagNode) ? tagNode.text : undefined,
      children,
      dynamicChildren,
      branded,
      expectError,
      placementOf,
    },
  }
}

function classify(statement: Statement, scope: Scope, children: Set<string>): Entry {
  if (ts.isVariableStatement(statement)) {
    const variables = statement.declarationList.declarations
    const names = [...bindings(variables)]
    const name = names.join(", ")
    const kinds = variables.flatMap((v) => {
      const init = call(v.initializer)
      const kind = init && ts.isIdentifier(v.name) && classifyCall(statement, v.name.text, init, scope)
      return kind ? [kind] : []
    })
    if (variables.length > 1 && kinds.length)
      return {
        statement,
        name,
        kind: "unclassifiable",
        anchor: kinds.some((k) => k.kind !== "alphabet"),
        reason: "split mixed declarations onto separate lines",
      }
    if (kinds[0]) return { statement, name, ...kinds[0] }
    for (const v of variables) {
      if (!ts.isIdentifier(v.name) || !v.initializer) return other(statement)
      const init = unwrap(v.initializer)
      if (ts.isClassExpression(init) && !init.name) {
        const entry = classifyClass(statement, init, scope)
        if (entry.kind === "unclassifiable") return { ...entry, name }
      }
      if (call(init) && children.has(v.name.text))
        return {
          statement,
          name,
          kind: "state",
          state: {
            statement,
            name,
            nameNode: v.name,
            children: [],
            dynamicChildren: true,
            tag: undefined,
            tagNode: undefined,
            expectError: false,
            placementOf: undefined,
          },
        }
      if (!(statement.declarationList.flags & ts.NodeFlags.Const) || !pure(init)) return other(statement)
    }
    return { statement, name, kind: "movable", names, hoisted: false }
  }
  if (ts.isFunctionDeclaration(statement) && statement.name && statement.body)
    return {
      statement,
      name: statement.name.text,
      names: [statement.name.text],
      kind: "movable",
      hoisted: true,
    }
  if (
    ts.isImportDeclaration(statement) ||
    ts.isImportEqualsDeclaration(statement) ||
    ts.isEmptyStatement(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    (ts.isExportDeclaration(statement) && (statement.moduleSpecifier || statement.isTypeOnly))
  )
    return { statement, name: "", kind: "neutral" }
  if (ts.isExportAssignment(statement) || ts.isExportDeclaration(statement)) {
    const expr = ts.isExportAssignment(statement) ? unwrap(statement.expression) : undefined
    if (expr && ts.isClassExpression(expr) && !expr.name) {
      const entry = classifyClass(statement, expr, scope)
      if (entry.kind === "unclassifiable") return entry
    }
    const init = call(expr)
    const kind = init && classifyCall(statement, "export", init, scope)
    return kind && kind.kind === "construction"
      ? { statement, name: "export", ...kind }
      : { statement, name: "export", kind: "construction", exportOnly: true }
  }
  return other(statement)
}

function referencesOf(group: readonly Statement[]) {
  const refs: References = { all: new Set(), runtime: new Set(), eager: new Set(), reads: new Map() }
  function visit(node: ts.Node, hidden: Set<string>, eager: boolean, execute = false, typeOnly = false) {
    if (
      (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node)
    )
      typeOnly = true
    if (ts.isIdentifier(node)) {
      if (!hidden.has(node.text)) {
        refs.all.add(node.text)
        if (!typeOnly) refs.runtime.add(node.text)
        if (eager && !typeOnly) refs.eager.add(node.text)
      }
      return
    }
    if (!typeOnly && eager && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))) {
      const root = idOf(node.expression)
      const key = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteral(node.argumentExpression)
          ? node.argumentExpression.text
          : undefined
      if (root && key && !hidden.has(root)) {
        const reads = refs.reads.get(root) ?? new Set()
        reads.add(key)
        refs.reads.set(root, reads)
      }
    }
    if (ts.isBlock(node) || ts.isModuleBlock(node))
      hidden = new Set([...hidden, ...bindings(node.statements)])
    // Computed keys run in the enclosing scope, before method parameters bind.
    const keyScope = hidden
    const keyEager = eager
    if (ts.isFunctionLike(node)) {
      hidden = new Set([...hidden, ...bindings(node.parameters)])
      if ((ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && node.name)
        hidden.add(node.name.text)
      eager = eager && execute
    }
    if (ts.isClassExpression(node) && node.name) hidden = new Set([...hidden, node.name.text])
    if (ts.isCatchClause(node) && node.variableDeclaration)
      hidden = new Set([...hidden, ...bindings([node.variableDeclaration])])
    ts.forEachChild(node, (child) => {
      if (ts.isComputedPropertyName(child))
        return visit(child.expression, keyScope, keyEager, false, typeOnly)
      if (
        "name" in node &&
        child === node.name &&
        !ts.isShorthandPropertyAssignment(node) &&
        !(ts.isExportSpecifier(node) && !node.propertyName)
      )
        return
      if (ts.isQualifiedName(node) && node.right === child) return
      const lazy =
        ts.isPropertyDeclaration(node) &&
        child === node.initializer &&
        !node.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
      const invoked =
        ts.isCallExpression(node) &&
        (child === node.expression ||
          isGroup(node) ||
          (nameOf(node.expression) === "Component.make" &&
            ts.isArrowFunction(child) &&
            ts.isBlock(child.body)))
      visit(
        child,
        hidden,
        eager && !lazy,
        invoked || (execute && ts.isExpression(node) && unwrap(node) !== node),
        typeOnly || (ts.isHeritageClause(child) && child.token === ts.SyntaxKind.ImplementsKeyword),
      )
    })
  }
  for (const node of group) visit(node, new Set(), true)
  return refs
}

const foldRefusal = (
  component: ComponentInfo,
  builder: ts.ArrowFunction,
  rootName: string,
  model: ScopeModel,
): string | undefined => {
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
  const params = bindings(builder.parameters)
  const foldedCitizens = citizens.filter((entry) => moving.has(entry))
  const declarations = new Map(
    [...foldedCitizens, ...tree.members].map((member, index) => [member.name, index]),
  )
  const componentIndex = model.entries.findIndex((entry) => entry.statement === component.statement)
  const positions = [
    component.statement.getStart(),
    ...[...moving].map((entry) => entry.statement.getStart()),
  ]
  const first = Math.min(...positions)
  const last = Math.max(...positions)
  if (
    model.entries.some(
      (entry) =>
        (entry.kind === "other" || entry.kind === "unclassifiable") &&
        entry.statement.getStart() > first &&
        entry.statement.getStart() < last,
    )
  )
    return "moving the state tree would cross an evaluation barrier"
  for (const param of params) {
    if (declarations.has(param)) return `component parameter '${param}' collides with a folded declaration`
  }
  for (const entry of moving) {
    if (
      ts.canHaveModifiers(entry.statement) &&
      ts.getModifiers(entry.statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      return `'${entry.name}' is exported and must remain at module scope`
    }
    if (model.groups.get(entry)!.length > 1) return `'${entry.name}' must stay with its merged namespace`
    if (entry.kind === "state") {
      if (ts.isVariableStatement(entry.statement)) return `'${entry.name}' is produced by an opaque call`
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
}
function checkComponent(component: ComponentInfo, scope: Scope, model: ScopeModel, report: Report) {
  const { topology } = model
  const { statement, name, call } = component
  const children = new Set<string>()
  const fail = (message: string, node: ts.Node = statement) => {
    report("CS3", node, name, message, false)
    return children
  }
  const fn = call.arguments[0] && unwrap(call.arguments[0])
  if (call.arguments.length !== 1 || !fn || !ts.isArrowFunction(fn) || fn.modifiers?.length)
    return fail("Use a single synchronous arrow function to build this component.")
  if (!ts.isBlock(fn.body)) {
    const root = idOf(fn.body)
    if (!root) return fail("Return a local state class from a block arrow.")
    const reason = foldRefusal(component, fn, root, model)
    if (reason) return fail("Cannot fold the component because " + reason + ".")
    return fail(
      "Move the " +
        root +
        " tree into a local block, name the component " +
        root +
        " and end with return " +
        root +
        ".",
    )
  }
  const statements = fn.body.statements
  const last = statements.at(-1)
  if (!last || !ts.isReturnStatement(last) || !last.expression)
    return fail("End the block by returning the root state.")
  const returned = idOf(last.expression)
  if (!returned) return fail("Return the root state by name.")
  const inner = environment(innerScope(scope, fn), statements)
  const states = statements
    .filter(ts.isClassDeclaration)
    .map((s) => classifyClass(s, s, inner))
    .filter(isState)
    .map((e) => e.state)
  const root = states.find((s) => s.name === returned)
  if (!root || states.some((s) => s.children.includes(returned)))
    return fail("Return the root of a local state tree.", last)
  for (const child of root.children)
    children.add((states.find((s) => s.name === child) ?? topology.byName.get(child))?.tag ?? child)
  if (name !== returned)
    report("CS3", statement, name, "Name this component after its root state, " + returned + ".", true)
  return children
}
export function analyzeBrowserChartStyle(source: string): PlaygroundDiagnostic[] {
  const file = parse(source)
  const diagnostics: PlaygroundDiagnostic[] = []
  const report: Report = (code, node, _, message) => {
    diagnostics.push({ source: "motive-lint", code, severity: "warning", message, ...span(file, node) })
  }
  const owners = new Map<ts.ModuleBody, StateInfo>()
  function processScope(statements: readonly Statement[], scope: Scope, owner?: StateInfo) {
    const classes = new Map<Statement, Entry>()
    const children = new Set(owner?.children)
    const modules = groupBy(
      statements.filter(ts.isModuleDeclaration).filter((s) => ts.isIdentifier(s.name) && s.body),
      (s) => s.name.text,
    )
    for (const statement of statements)
      if (ts.isClassDeclaration(statement)) {
        const entry = classifyClass(statement, statement, scope, report)
        classes.set(statement, entry)
        if (isState(entry)) for (const child of entry.state.children) children.add(child)
      }
    const entries: Entry[] = []
    const groups = new Map<Entry, Statement[]>()
    for (let i = 0; i < statements.length; i++) {
      const item = statements[i]!
      const entry = classes.get(item) ?? classify(item, scope, children)
      entries.push(entry)
      const companion = statements[i + 1]
      const group = [item]
      if (
        classes.has(item) &&
        companion &&
        ts.isModuleDeclaration(companion) &&
        companion.body &&
        companion.name.text === entry.name &&
        modules.get(entry.name)?.length === 1
      ) {
        group.push(companion)
        i++
        if (isState(entry)) owners.set(companion.body, entry.state)
      }
      groups.set(entry, group)
    }
    if (!entries.some(isChartAnchor)) return
    for (const e of entries)
      if (e.kind === "unclassifiable")
        report("CS1", e.statement, e.name, "Cannot classify this declaration. " + e.reason, false)
    const states = entries.filter(isState).map((e) => e.state)
    const topology = topologyOf(states, owner)
    const references = new Map(entries.map((entry) => [entry, referencesOf(groups.get(entry)!)]))
    const model = { entries, groups, references, topology }
    const componentChildren = new Map<string, ReadonlySet<string>>()
    for (const e of entries.filter(isCitizen))
      if (e.component) componentChildren.set(e.name, checkComponent(e.component, scope, model, report))
    checkNames(states, scope.names, report)
    for (const state of topology.cycles)
      report("CS2", state.statement, state.name, state.name + " participates in a topology cycle.", false)
    const runs = runsOf(entries)
    const split = new Set<Tree>()
    const byTree = new Map<Tree, Entry[]>()
    for (const run of runs)
      for (const entry of run.filter(isState)) {
        const tree = topology.treeOf.get(entry.state)!
        if (byTree.has(tree) && byTree.get(tree) !== run) split.add(tree)
        byTree.set(tree, run)
      }
    for (const tree of split) {
      report(
        "CS1",
        tree.root.statement,
        tree.root.name,
        "Keep the " + tree.root.name + " tree together across evaluation barriers.",
        false,
      )
      const members = states.filter((s) => topology.treeOf.get(s) === tree)
      const order = tree.members.filter((s) => s !== owner)
      const wrong = members.find((s, i) => s !== order[i])
      if (wrong && !members.some((s) => topology.cycles.has(s)))
        report("CS2", wrong.statement, wrong.name, "Declare states in topology preorder.", false)
    }
    for (const run of runs) checkRun(run, model, componentChildren, split, report)
  }
  function visit(node: ts.Node, scope: Scope) {
    if (ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node)) {
      scope = environment(scope, node.statements)
      processScope(node.statements, scope, ts.isModuleBlock(node) ? owners.get(node) : undefined)
    } else if (ts.isFunctionLike(node)) {
      let parent = node.parent
      while (ts.isExpression(parent) && unwrap(parent) !== parent) parent = parent.parent
      scope = innerScope(
        scope,
        node,
        ts.isCallExpression(parent) && isGroup(parent) && unwrap(parent.arguments[1]!) === node,
      )
    }
    ts.forEachChild(node, (child) => visit(child, scope))
  }
  visit(file, { names: new Set(), namespaces: new Set(), handles: new Set(), groups: new Set() })
  return diagnostics.sort((a, b) => a.line - b.line || a.column - b.column || a.code.localeCompare(b.code))
}
