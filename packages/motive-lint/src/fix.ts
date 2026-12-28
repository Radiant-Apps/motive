import { posix } from "node:path"
import { visitorKeys } from "oxc-parser"
import type {
  BindingIdentifier,
  Node,
  ParamPattern,
  Span,
  Statement,
  ModuleExportName,
  VariableDeclarator,
} from "oxc-parser"
import {
  analyzeChartStyleIntents,
  type ChartStyleAnalysis,
  type ChartStyleDiagnostic,
  type FoldIntent,
  type ReorderIntent,
} from "./style.js"

/**
 * A workspace package whose name, directory, and exports map scope cross-file rename rewrites.
 */
export interface WorkspacePackage {
  readonly name: string
  readonly directory: string
  readonly exports: Readonly<Record<string, string | null>>
}

/**
 * A fixer refusal: the declaration it would not rewrite and the law-stating reason.
 */
export interface ChartStyleFixRefusal {
  readonly path: string
  readonly declaration: string
  readonly reason: string
}

/**
 * Explicit authority granted to one codemod run.
 * Source-only rewrites preserve both exported bindings and durable literals.
 * API and durable-identity changes are independent decisions.
 */
export interface ChartStyleFixAuthority {
  readonly publicApi: "preserve" | "change"
  readonly durableIdentity: "preserve" | "change"
}

/**
 * Ordinary codemod authority: restructure source without changing public API
 * or durable identity.
 */
export const sourceFixAuthority: ChartStyleFixAuthority = {
  publicApi: "preserve",
  durableIdentity: "preserve",
}

/**
 * Explicit migration authority for callers that have separately approved both
 * consumer API updates and durable identity migration.
 */
export const migrationFixAuthority: ChartStyleFixAuthority = {
  publicApi: "change",
  durableIdentity: "change",
}

/**
 * One exported binding rename and every source file updated with it.
 */
export interface ChartStyleApiChange {
  readonly path: string
  readonly declaration: string
  readonly from: string
  readonly to: string
  readonly files: ReadonlyArray<string>
}

/**
 * One durable literal change emitted for migration planning.
 */
export interface ChartStyleIdentityChange {
  readonly path: string
  readonly kind: "StateTag"
  readonly declaration: string
  readonly from: string
  readonly to: string
}

/**
 * Result of a fix run: rewritten file contents, changed paths, applied count, refusals, and remaining diagnostics.
 */
export interface ChartStyleFixResult {
  readonly files: ReadonlyMap<string, string>
  readonly changed: ReadonlyArray<string>
  readonly applied: number
  readonly refusals: ReadonlyArray<ChartStyleFixRefusal>
  readonly remaining: ReadonlyArray<ChartStyleDiagnostic>
  readonly apiChanges: ReadonlyArray<ChartStyleApiChange>
  readonly identityChanges: ReadonlyArray<ChartStyleIdentityChange>
}

interface Edit {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly bindingScope?: Scope
}

const sourceExtensions: Readonly<Record<string, readonly string[]>> = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".tsx", ".ts"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
}

/** Resolve sources in the supplied map only. NodeNext authors import .js from .ts files. */
const resolveSpecifier = (
  files: ReadonlyMap<string, string>,
  packages: ReadonlyArray<WorkspacePackage>,
  importer: string,
  specifier: string,
): string | undefined => {
  const resolve = (base: string) => {
    const stem = base.replace(/\.[cm]?jsx?$/, "")
    if (/\.[cm]?tsx?$/.test(importer))
      for (const extension of sourceExtensions[posix.extname(base)] ?? [])
        if (files.has(stem + extension)) return stem + extension
    const candidates = [
      base,
      stem + ".ts",
      stem + ".tsx",
      stem + ".mts",
      stem + ".cts",
      stem + "/index.ts",
      stem + "/index.tsx",
      stem + ".js",
      stem + ".jsx",
      stem + ".mjs",
      stem + ".cjs",
      stem + "/index.js",
      stem + "/index.jsx",
      stem + "/index.mjs",
      stem + "/index.cjs",
    ]
    return candidates.find((path) => files.has(path))
  }
  if (specifier.startsWith(".")) return resolve(posix.join(posix.dirname(importer), specifier))
  for (const pkg of packages) {
    if (specifier !== pkg.name && !specifier.startsWith(pkg.name + "/")) continue
    const sub = "." + specifier.slice(pkg.name.length)
    let target = pkg.exports[sub]
    if (target === undefined && sub !== ".") {
      const wildcard = pkg.exports["./*"]
      if (typeof wildcard === "string") target = wildcard.replace("*", sub.slice(2))
    }
    if (typeof target !== "string") return undefined
    return (
      resolve(posix.join(pkg.directory, target)) ??
      (target.startsWith("./dist/")
        ? resolve(posix.join(pkg.directory, "src", target.slice(7)))
        : undefined)
    )
  }
  return undefined
}

interface Binding {
  readonly name: BindingIdentifier
  readonly owner: Node
}
interface Scope {
  readonly parent: Scope | undefined
  readonly bindings: Map<string, Binding[]>
  readonly namespace?: BindingIdentifier
  readonly functionScope: boolean
}

interface Reference {
  readonly name: string
  readonly token: Span
  readonly scope: Scope
  readonly shorthand: boolean
  /** Static segments following this reference, including TS qualified names. */
  readonly members: ReadonlyArray<BindingIdentifier>
  readonly dynamicMember: boolean
}

interface FileIndex {
  readonly analysis: ChartStyleAnalysis
  readonly module: Scope
  readonly declared: Map<BindingIdentifier, Scope>
  readonly namespaces: Map<BindingIdentifier, Scope>
  readonly references: Reference[]
  readonly exported: Set<BindingIdentifier>
  readonly dynamic: Set<string>
}

const scopeFor = (parent: Scope | undefined, functionScope = false): Scope => ({
  parent,
  functionScope,
  bindings: new Map(),
})

const resolveName = (scope: Scope | undefined, name: string): Scope | undefined => {
  for (let current = scope; current; current = current.parent) {
    if (current.bindings.has(name)) return current
  }
  return undefined
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string" &&
  Object.hasOwn(visitorKeys, value.type) &&
  "start" in value &&
  "end" in value

const exportName = (token: ModuleExportName) => (token.type === "Identifier" ? token.name : token.value)

// Index declarations and uses separately. Name lookup happens only after the whole scope is
// populated, including declarations after a use and both halves of a class / namespace merge.
const buildFileIndex = (analysis: ChartStyleAnalysis): FileIndex => {
  const module = scopeFor(undefined, true)
  const declared = new Map<BindingIdentifier, Scope>()
  const namespaces = new Map<BindingIdentifier, Scope>()
  const references: Reference[] = []
  const exported = new Set<BindingIdentifier>()
  const dynamic = new Set<string>()
  const parents = new Map<Node, Node>()
  const bind = (scope: Scope, name: BindingIdentifier, owner: Node) => {
    const bindings = scope.bindings.get(name.name) ?? []
    bindings.push({ name, owner })
    scope.bindings.set(name.name, bindings)
    declared.set(name, scope)
    const parent = parents.get(owner)
    const wrapper = owner.type === "VariableDeclarator" && parent ? parents.get(parent) : parent
    if (wrapper?.type === "ExportNamedDeclaration" || wrapper?.type === "ExportDefaultDeclaration")
      exported.add(name)
  }
  const pattern = (scope: Scope, node: ParamPattern, owner: Node): void => {
    switch (node.type) {
      case "Identifier":
        bind(scope, node, owner)
        break
      case "ObjectPattern":
        for (const item of node.properties)
          pattern(scope, item.type === "RestElement" ? item.argument : item.value, owner)
        break
      case "ArrayPattern":
        for (const item of node.elements) if (item) pattern(scope, item, owner)
        break
      case "AssignmentPattern":
        pattern(scope, node.left, owner)
        break
      case "RestElement":
        pattern(scope, node.argument, owner)
        break
      case "TSParameterProperty":
        pattern(scope, node.parameter, owner)
        break
    }
  }

  const record = (
    node: BindingIdentifier | Extract<Node, { type: "JSXIdentifier" }>,
    scope: Scope,
    parent: Node,
    key: string,
  ) => {
    if (node.type === "Identifier" && declared.has(node)) return
    if (
      key === "label" ||
      key === "exported" ||
      key === "imported" ||
      (key === "key" && !("computed" in parent && parent.computed)) ||
      (key === "property" &&
        (parent.type === "JSXMemberExpression" ||
          (parent.type === "MemberExpression" && !parent.computed))) ||
      (key === "right" && parent.type === "TSQualifiedName") ||
      (parent.type === "JSXAttribute" && key === "name") ||
      (parent.type === "TSEnumMember" && key === "id") ||
      parent.type === "JSXNamespacedName" ||
      parent.type === "MetaProperty" ||
      (node.type === "JSXIdentifier" && parent.type !== "JSXMemberExpression" && /^[a-z]/.test(node.name))
    )
      return
    if (parent.type === "ExportSpecifier") {
      const declaration = parents.get(parent)
      if (declaration?.type === "ExportNamedDeclaration" && declaration.source) return
    }
    const members: BindingIdentifier[] = []
    let dynamicMember = false
    let current: Node = node
    for (let next = parents.get(current); next; next = parents.get(current)) {
      if (next.type === "TSQualifiedName" && next.left === current) members.push(next.right)
      else if (
        next.type === "MemberExpression" &&
        next.object === current &&
        !next.computed &&
        next.property.type === "Identifier"
      )
        members.push(next.property)
      else if (next.type === "MemberExpression" && next.object === current && next.computed) {
        const key = next.property
        if (key.type !== "Literal" || typeof key.value !== "string") {
          dynamicMember = true
          break
        }
        members.push({ type: "Identifier", name: key.value, start: key.start + 1, end: key.end - 1 })
      } else if (next.type === "JSXMemberExpression" && next.object === current)
        members.push({ ...next.property, type: "Identifier" })
      else if (
        (next.type === "ParenthesizedExpression" ||
          next.type === "TSNonNullExpression" ||
          next.type === "ChainExpression") &&
        next.expression === current
      ) {
        // Transparent wrappers preserve the receiver.
      } else break
      current = next
    }
    references.push({
      name: node.name,
      token: node,
      scope,
      members,
      dynamicMember,
      shorthand: parent.type === "Property" && parent.shorthand,
    })
  }
  const visit = (node: Node, outer: Scope, parent?: Node, key = ""): void => {
    if (parent) parents.set(node, parent)
    let scope = outer
    switch (node.type) {
      case "ClassDeclaration":
      case "FunctionDeclaration":
      case "TSDeclareFunction":
      case "TSInterfaceDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSEnumDeclaration":
        if (node.id) bind(outer, node.id, node)
        break
      case "TSModuleDeclaration":
        if (node.id.type === "Identifier") bind(outer, node.id, node)
        break
      case "TSImportEqualsDeclaration":
        bind(outer, node.id, node)
        if (node.moduleReference.type === "TSExternalModuleReference")
          dynamic.add(node.moduleReference.expression.value)
        break
      case "ImportDeclaration":
        for (const item of node.specifiers) bind(outer, item.local, item)
        break
      case "VariableDeclarator": {
        let target = outer
        if (parent?.type === "VariableDeclaration" && parent.kind === "var") {
          while (!target.functionScope && target.parent) target = target.parent
        }
        pattern(target, node.id, node)
        break
      }
      case "TSTypeParameter":
        bind(outer, node.name, node)
        break
      case "ImportExpression":
        if (node.source.type === "Literal" && typeof node.source.value === "string")
          dynamic.add(node.source.value)
        break
      case "TSImportType":
        dynamic.add(node.source.value)
        break
      case "CallExpression": {
        const arg = node.arguments[0]
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          arg?.type === "Literal" &&
          typeof arg.value === "string"
        )
          dynamic.add(arg.value)
        break
      }
      case "Identifier":
      case "JSXIdentifier":
        if (parent) record(node, outer, parent, key)
        break
    }
    switch (node.type) {
      case "TSModuleBlock":
        if (parent?.type === "TSModuleDeclaration" && parent.id.type === "Identifier") {
          scope = { ...scopeFor(outer, true), namespace: parent.id }
          namespaces.set(parent.id, scope)
        } else scope = scopeFor(outer, true)
        break
      case "BlockStatement":
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "SwitchStatement":
      case "TSInterfaceDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSConditionalType":
      case "TSEnumDeclaration":
        scope = scopeFor(outer)
        break
      case "StaticBlock":
        scope = scopeFor(outer, true)
        break
      case "CatchClause":
        scope = scopeFor(outer)
        if (node.param) pattern(scope, node.param, node)
        break
      case "ClassDeclaration":
      case "ClassExpression":
        scope = scopeFor(outer)
        if (node.type === "ClassExpression" && node.id) bind(scope, node.id, node)
        break
      case "ArrowFunctionExpression":
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "TSDeclareFunction":
      case "TSFunctionType":
      case "TSConstructorType":
      case "TSCallSignatureDeclaration":
      case "TSConstructSignatureDeclaration":
      case "TSMethodSignature":
        scope = scopeFor(outer, true)
        if (node.type === "FunctionExpression" && node.id) bind(scope, node.id, node)
        for (const parameter of node.params) pattern(scope, parameter, node)
        break
      case "TSMappedType":
        scope = scopeFor(outer)
        bind(scope, node.key, node)
        break
    }
    for (const childKey of visitorKeys[node.type] ?? []) {
      if (node.type === "TSImportType" && childKey === "qualifier") continue
      const child: unknown = Reflect.get(node, childKey)
      if (Array.isArray(child)) {
        for (const item of child) if (isNode(item)) visit(item, scope, node, childKey)
      } else if (isNode(child)) visit(child, scope, node, childKey)
    }
  }
  visit(analysis.program, module)
  for (const statement of analysis.program.body) {
    if (statement.type !== "ExportNamedDeclaration" || statement.source) continue
    for (const spec of statement.specifiers) {
      if (spec.exported.start !== spec.local.start) continue
      for (const binding of module.bindings.get(exportName(spec.local)) ?? []) exported.add(binding.name)
    }
  }
  return { analysis, module, declared, namespaces, references, exported, dynamic }
}

const edit = ({ start, end }: Span, text: string): Edit => ({ start, end, text })
const rename = (token: BindingIdentifier, name: string) =>
  edit({ start: token.start, end: token.typeAnnotation?.start ?? token.end }, name)

const namespaceOf = (index: FileIndex, scope: Scope | undefined, name: string) => {
  const declarations = scope?.bindings.get(name) ?? []
  return declarations
    .map((binding) => index.namespaces.get(binding.name))
    .find((nested) => nested !== undefined)
}

// Does the route to this reference reach the declaration before an intervening binding?
const visible = (origin: Scope, target: Scope, name: string) => {
  for (let scope: Scope | undefined = origin; scope; scope = scope.parent) {
    if (scope === target) return true
    if (scope.bindings.has(name)) return false
  }
  return false
}

const renameSymbol = (
  index: FileIndex,
  token: BindingIdentifier,
  target: string,
  planned?: readonly Edit[],
): Edit[] | string => {
  const scope = index.declared.get(token)
  const name = token.name
  if (!scope) return `declaration binding for '${name}' was not indexed`
  const bindings = scope.bindings.get(name) ?? []
  if (
    bindings.length !== 1 &&
    !(
      bindings.length === 2 &&
      bindings.some(({ owner }) => owner.type === "ClassDeclaration") &&
      bindings.some((item) => index.namespaces.has(item.name))
    )
  ) {
    return `'${name}' has declarations that do not form one class-plus-namespace unit`
  }
  const occupied = scope.bindings.get(target)
  const vacating =
    occupied?.length === 1 &&
    planned?.some((item) => item.bindingScope === scope && item.start === occupied[0]?.name.start)
  if (occupied && !vacating) return `target name '${target}' is already bound in the declaring scope`
  const edits: Edit[] = bindings.map((binding) => ({
    ...rename(binding.name, target),
    bindingScope: scope,
  }))
  for (const ref of index.references) {
    if (!vacating && ref.name === target && visible(ref.scope, scope, target))
      return `renaming to '${target}' would capture an existing '${target}' reference`
    const declaring = resolveName(ref.scope, ref.name)
    if (ref.name === name && declaring === scope) {
      if (!visible(ref.scope, scope, target))
        return `a nested '${target}' declaration would shadow the renamed symbol at an existing reference`
      // Object keys belong to the consumer. Only the binding on the value side changes.
      edits.push(edit(ref.token, ref.shorthand ? `${name}: ${target}` : target))
    }
    if (!scope.namespace) continue
    let receiver = namespaceOf(index, declaring, ref.name)
    for (const property of ref.members) {
      if (!receiver) break
      if (receiver === scope && property.name === name) edits.push(rename(property, target))
      receiver = namespaceOf(index, receiver, property.name)
    }
    if (receiver === scope && ref.dynamicMember)
      return `dynamic access to namespace '${scope.namespace.name}' cannot be resolved`
  }
  return edits
}

type World = ReadonlyMap<string, FileIndex>
type Unit = Map<string, Edit[]>

interface RenameRequest {
  readonly path: string
  readonly token: BindingIdentifier
  readonly target: string
  readonly kind: "state" | "component" | "binding"
}

const exportedPath = (index: FileIndex, token: BindingIdentifier): string[] | undefined => {
  if (!index.exported.has(token)) return undefined
  const path = [token.name]
  let scope = index.declared.get(token)
  while (scope?.namespace) {
    const owner = scope.namespace
    if (
      !index.exported.has(owner) &&
      !scope.parent?.bindings.get(owner.name)?.some((b) => index.exported.has(b.name))
    )
      return undefined
    path.unshift(owner.name)
    scope = scope.parent
  }
  return scope === index.module ? path : undefined
}

const buildRenameUnit = (
  files: ReadonlyMap<string, string>,
  world: World,
  packages: ReadonlyArray<WorkspacePackage>,
  request: RenameRequest,
  api: ReadonlyArray<string> | undefined,
  planned?: Unit,
): Unit | string => {
  const { path, token, target } = request
  const index = world.get(path)
  if (!index) return "declaring file is not indexed"
  const local = renameSymbol(index, token, target, planned?.get(path))
  if (typeof local === "string") return local
  const unit: Unit = new Map([[path, local]])
  if (!api) return unit
  const push = (file: string, ...edits: Edit[]) => {
    const existing = unit.get(file) ?? []
    existing.push(...edits)
    unit.set(file, existing)
  }

  // Follow a name through both barrel files and import-then-export lists. An explicit alias
  // ends propagation of the spelling, but a member of an aliased namespace still changes.
  const queue = [{ file: path, route: api }]
  const visited = new Set<string>()
  for (const { file, route } of queue) {
    const key = JSON.stringify([file, ...route])
    if (visited.has(key)) continue
    visited.add(key)
    if (route.length > world.size + api.length) return "cyclic namespace re-export cannot be proven safe"
    const [remote, ...members] = route
    for (const [consumer, other] of world) {
      const pointsHere = (source: string) => resolveSpecifier(files, packages, consumer, source) === file
      for (const spec of other.dynamic) {
        if (pointsHere(spec))
          return `'${consumer}' dynamically imports the renamed module; references cannot be proven`
      }
      const propagate = (names: readonly string[]) => {
        queue.push({ file: consumer, route: names })
      }
      const updateMembers = (
        binding: BindingIdentifier,
        segments: readonly string[],
      ): string | undefined => {
        for (const ref of other.references) {
          if (ref.name !== binding.name || resolveName(ref.scope, ref.name) !== other.module) continue
          for (const [i, part] of segments.entries()) {
            const member = ref.members[i]
            if (!member)
              return `importer '${consumer}' uses namespace '${binding.name}' outside property access; member references cannot be proven`
            if (member.name !== part) break
            if (i === segments.length - 1) push(consumer, rename(member, target))
          }
        }
        return undefined
      }
      for (const statement of other.analysis.program.body) {
        if (statement.type === "ImportDeclaration" && pointsHere(statement.source.value)) {
          for (const spec of statement.specifiers) {
            if (spec.type === "ImportNamespaceSpecifier") {
              const reason = updateMembers(spec.local, route)
              if (reason) return reason
              continue
            }
            if (spec.type !== "ImportSpecifier" || exportName(spec.imported) !== remote) continue
            if (members.length) {
              const reason = updateMembers(spec.local, members)
              if (reason) return reason
            } else if (spec.imported.start !== spec.local.start) {
              push(consumer, edit(spec.imported, target))
            } else {
              const edits = renameSymbol(other, spec.local, target, planned?.get(consumer))
              if (typeof edits === "string") return `importer '${consumer}': ${edits}`
              push(consumer, ...edits)
              if (other.exported.has(spec.local)) propagate([spec.local.name])
            }
          }
        } else if (statement.type === "ExportAllDeclaration" && pointsHere(statement.source.value)) {
          propagate(statement.exported ? [exportName(statement.exported), ...route] : route)
        } else if (
          statement.type === "ExportNamedDeclaration" &&
          statement.source &&
          pointsHere(statement.source.value)
        ) {
          for (const spec of statement.specifiers) {
            if (exportName(spec.local) !== remote) continue
            if (members.length) {
              propagate([exportName(spec.exported), ...members])
            } else {
              push(consumer, edit(spec.local, target))
              if (spec.local.start === spec.exported.start) propagate(route)
            }
          }
        }
      }
    }
  }
  return unit
}

class EditLedger {
  private readonly edits = new Map<string, Edit[]>()
  private readonly names = new Map<Scope, Set<string>>()

  // Validate the entire unit, including consumers, before reserving a single span.
  accept(unit: Unit): boolean {
    for (const [path, edits] of unit) {
      const sorted = [...(this.edits.get(path) ?? []), ...edits].sort((a, b) => a.start - b.start)
      let end = 0
      for (const item of sorted) {
        if (item.start < end || item.end < item.start) return false
        end = item.end
      }
      // Two independent exports can converge on one local import without overlapping spans.
      for (const item of edits) {
        if (item.bindingScope && this.names.get(item.bindingScope)?.has(item.text)) return false
      }
    }
    for (const [path, edits] of unit) {
      this.edits.set(path, [...(this.edits.get(path) ?? []), ...edits])
      for (const item of edits) {
        if (!item.bindingScope) continue
        const names = this.names.get(item.bindingScope) ?? new Set()
        names.add(item.text)
        this.names.set(item.bindingScope, names)
      }
    }
    return true
  }

  flush(files: Map<string, string>, world: Map<string, FileIndex>): void {
    for (const [path, edits] of this.edits) {
      const before = files.get(path)
      if (before === undefined) continue
      let after = ""
      let cursor = 0
      for (const item of edits.sort((a, b) => a.start - b.start)) {
        after += before.slice(cursor, item.start) + item.text
        cursor = item.end
      }
      after += before.slice(cursor)
      files.set(path, after)
      world.set(path, buildFileIndex(analyzeChartStyleIntents(path, after)))
    }
  }
}

const unwrap = (node: Node): Node => {
  while (
    node.type === "TSAsExpression" ||
    node.type === "ParenthesizedExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSTypeAssertion"
  )
    node = node.expression
  return node
}

const companionName = (binding: VariableDeclarator, name: string): string | undefined => {
  const call = binding.init && unwrap(binding.init)
  if (call?.type !== "CallExpression" || call.callee.type !== "MemberExpression" || call.callee.computed)
    return undefined
  const { object, property } = call.callee
  if (property.type !== "Identifier") return undefined
  switch (property.name) {
    case "make":
      return object.type === "Identifier" && object.name === "Statechart" ? name + "Chart" : undefined
    case "as":
      return name + "Site"
    case "batch":
    case "each":
      return name + "Family"
    case "slot":
      return name + "Slot"
    default:
      return undefined
  }
}

const lineStart = (text: string, offset: number) =>
  Math.max(text.lastIndexOf("\n", offset - 1), text.lastIndexOf("\r", offset - 1)) + 1

// Own leading documentation and compiler witnesses, plus same-line trailing comments.
// Whitespace separating statements stays with the destination slot.
const extent = (analysis: ChartStyleAnalysis, first: Statement, last = first): Span => {
  const { sourceText: text, comments } = analysis
  let start = first.start
  let end = last.end
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i]
    if (!comment || comment.end > start) continue
    if (
      text.slice(comment.end, start).trim() ||
      text.slice(lineStart(text, comment.start), comment.start).trim()
    )
      break
    if (/\r?\n[ \t]*\r?\n/.test(text.slice(comment.end, start))) break
    start = comment.start
  }
  for (const comment of comments) {
    if (comment.start < end) continue
    if (!/^[ \t]*$/.test(text.slice(end, comment.start))) break
    end = comment.end
  }
  return { start, end }
}

const reorderUnit = (analysis: ChartStyleAnalysis, intent: ReorderIntent): Edit[] => {
  const ranges = new Map<ReadonlyArray<Statement>, Span>()
  for (const group of intent.order) {
    const first = group[0]
    if (first) ranges.set(group, extent(analysis, first, group.at(-1)))
  }
  const edits: Edit[] = []
  let next = 0
  for (const group of intent.slots) {
    const slot = ranges.get(group)
    if (!slot) continue
    const source = intent.order[next++]
    const from = source && ranges.get(source)
    if (!from || slot === from) continue
    // A trailing line comment must never swallow the next declaration at the new slot.
    const text = analysis.sourceText
    const sameLine = /^[ \t]*[^\s]/.test(text.slice(slot.end))
    const separator = sameLine ? (text.includes("\r\n") ? "\r\n" : "\n") : ""
    edits.push(edit(slot, text.slice(from.start, from.end) + separator))
  }
  return edits
}

const foldUnit = (index: FileIndex, fold: FoldIntent): Edit[] | string => {
  const arg = fold.component.call.arguments[0]
  const builder = arg && unwrap(arg)
  if (builder?.type !== "ArrowFunctionExpression" || builder.body.type === "BlockStatement")
    return "the component builder is not a synchronous expression arrow"
  const { analysis } = index
  const text = analysis.sourceText
  const newline = text.includes("\r\n") ? "\r\n" : "\n"
  const indent =
    text
      .slice(lineStart(text, fold.component.statement.start), fold.component.statement.start)
      .match(/^[ \t]*/)?.[0] ?? ""
  const moved = [...fold.citizens, ...fold.members.map((state) => state.statement)]
  const edits: Edit[] = []
  const chunks: string[] = []
  for (const statement of moved) {
    const name =
      statement.type === "ClassDeclaration"
        ? statement.id
        : statement.type === "VariableDeclaration"
          ? statement.declarations[0]?.id
          : undefined
    if (name?.type !== "Identifier" || index.exported.has(name))
      return "the fold would remove an exported or unclassified declaration"
    // The expression is replaced wholesale. References in parameter defaults, annotations
    // or on the binding itself would be stranded outside the new block.
    const scope = index.declared.get(name)
    for (const ref of index.references) {
      if (ref.name !== name.name || resolveName(ref.scope, ref.name) !== scope) continue
      const inside = (node: Span) => ref.token.start >= node.start && ref.token.end <= node.end
      if (!inside(builder.body) && !moved.some(inside))
        return `'${name.name}' is referenced outside the folded tree`
    }
    const range = extent(analysis, statement)
    const begin = lineStart(text, range.start)
    let start = range.start
    let end = range.end
    const prefix = text.slice(begin, start)
    if (!prefix.trim()) {
      start = begin
      end += text.slice(end).match(/^[ \t]*(?:\r\n|\n|\r|$)/)?.[0].length ?? 0
    }
    edits.push({ start, end, text: "" })
    chunks.push(text.slice(range.start, range.end))
  }
  const suffix = text[fold.component.statement.end - 1] === ";" ? ";" : ""
  // Avoid reindenting the interior of template strings or changing a comment's contents.
  const inner = newline + indent + "  "
  const block =
    "{" +
    inner +
    chunks.join(newline + inner) +
    inner +
    "return " +
    fold.rootName +
    suffix +
    newline +
    indent +
    "}"
  edits.push(edit(builder.body, block))
  return edits
}

interface FixRound {
  applied: number
  readonly refusals: ChartStyleFixRefusal[]
  readonly apiChanges: ChartStyleApiChange[]
  readonly identityChanges: ChartStyleIdentityChange[]
}

const runFixRound = (
  files: Map<string, string>,
  world: Map<string, FileIndex>,
  packages: ReadonlyArray<WorkspacePackage>,
  authority: ChartStyleFixAuthority,
  targets: ReadonlyArray<string>,
): FixRound => {
  const result: FixRound = { applied: 0, refusals: [], apiChanges: [], identityChanges: [] }
  const refuse = (path: string, declaration: string, reason: string) => {
    result.refusals.push({ path, declaration, reason })
  }
  const phase = (process: (path: string, index: FileIndex, ledger: EditLedger) => void) => {
    const ledger = new EditLedger()
    for (const path of targets) {
      const index = world.get(path)
      if (index) process(path, index, ledger)
    }
    ledger.flush(files, world)
  }

  phase((path, { analysis }, ledger) => {
    for (const diagnostic of analysis.diagnostics) {
      if (
        diagnostic.rule === "CS6" &&
        diagnostic.fixable &&
        ledger.accept(new Map([[path, [edit(diagnostic, "")]]]))
      )
        result.applied++
    }
  })

  const applyRename = (
    index: FileIndex,
    ledger: EditLedger,
    request: RenameRequest,
    tag?: { readonly value: string; readonly token: Span },
  ) => {
    const { path, kind, token, target } = request
    const name = token.name
    const api = name === target ? undefined : exportedPath(index, token)
    if (api && authority.publicApi !== "change") {
      return refuse(
        path,
        name,
        `renaming exported ${kind} '${name}' to '${target}' requires explicit public API change authority`,
      )
    }
    if (tag && authority.durableIdentity !== "change") {
      return refuse(
        path,
        name,
        `rewriting durable state tag '${tag.value}' to '${target}' requires explicit durable identity change authority`,
      )
    }
    // A chart or occurrence may occupy the shortened name. Plan both renames before
    // accepting either, so a refusal in a consumer leaves the companion untouched.
    const occupied =
      kind === "state" && name !== target ? index.declared.get(token)?.bindings.get(target) : undefined
    const binding = occupied?.length === 1 ? occupied[0] : undefined
    const companion =
      binding?.owner.type === "VariableDeclarator" ? companionName(binding.owner, target) : undefined
    const changes: ChartStyleApiChange[] = []
    const unit: Unit = new Map([[path, []]])
    if (binding && companion) {
      const route = exportedPath(index, binding.name)
      if (route && authority.publicApi !== "change")
        return refuse(
          path,
          name,
          `renaming exported binding '${target}' requires explicit public API change authority`,
        )
      const edits = buildRenameUnit(
        files,
        world,
        packages,
        { path, kind: "binding", token: binding.name, target: companion },
        route,
      )
      if (typeof edits === "string") return refuse(path, name, edits)
      for (const [file, content] of edits) unit.set(file, content)
      if (route)
        changes.push({
          path,
          declaration: target,
          from: target,
          to: companion,
          files: [...edits.keys()].sort(),
        })
    }
    if (name !== target) {
      const edits = buildRenameUnit(files, world, packages, request, api, unit)
      if (typeof edits === "string") return refuse(path, name, edits)
      for (const [file, content] of edits) unit.set(file, [...(unit.get(file) ?? []), ...content])
      if (api)
        changes.push({ path, declaration: name, from: name, to: target, files: [...edits.keys()].sort() })
    }
    if (tag) {
      const quote = index.analysis.sourceText[tag.token.start] ?? '"'
      unit.get(path)?.push(edit(tag.token, quote + target + quote))
    }
    if (!ledger.accept(unit)) return refuse(path, name, "rename edits overlap another accepted fix")
    result.apiChanges.push(...changes)
    if (companion) result.applied++
    if (tag)
      result.identityChanges.push({
        path,
        declaration: name,
        kind: "StateTag",
        from: tag.value,
        to: target,
      })
    result.applied++
  }

  phase((path, index, ledger) => {
    for (const { state, target } of index.analysis.intents.renames) {
      const tag =
        state.tag !== undefined && state.tag !== target && state.tagNode
          ? { value: state.tag, token: state.tagNode }
          : undefined
      applyRename(index, ledger, { path, token: state.nameNode, kind: "state", target }, tag)
    }
  })

  phase((path, index, ledger) => {
    for (const fold of index.analysis.intents.folds) {
      const edits = foldUnit(index, fold)
      if (typeof edits === "string") refuse(path, fold.component.name, edits)
      else if (ledger.accept(new Map([[path, edits]]))) result.applied++
      else refuse(path, fold.component.name, "fold edits overlap another accepted fix")
    }
  })

  phase((path, index, ledger) => {
    const intents = index.analysis.intents.bindingRenames
    for (const intent of intents) {
      const { component, target } = intent
      const scope = index.declared.get(component.nameNode)
      if (
        intents.some(
          (other) =>
            other !== intent &&
            other.target === target &&
            index.declared.get(other.component.nameNode) === scope,
        )
      ) {
        refuse(path, component.name, `multiple component bindings in the same scope rename to '${target}'`)
        continue
      }
      applyRename(index, ledger, { path, kind: "component", token: component.nameNode, target })
    }
  })

  phase((path, { analysis }, ledger) => {
    for (const reorder of analysis.intents.reorders) {
      if (!reorder.feasible) continue
      // A rejected expression-bodied component still reads its external root at capture.
      // Moving it ahead of that class would leave the refusal in place but break execution.
      if (
        analysis.diagnostics.some(
          (diagnostic) =>
            diagnostic.rule === "CS3" &&
            reorder.slots.some(
              ([slot]) =>
                slot?.start === diagnostic.start &&
                (!diagnostic.fixable ||
                  analysis.intents.folds.some((fold) => fold.component.statement === slot)),
            ),
        )
      )
        continue
      const edits = reorderUnit(analysis, reorder)
      if (edits.length && ledger.accept(new Map([[path, edits]]))) result.applied++
    }
  })
  return result
}

/**
 * Apply atomic repairs in at most five rounds. A longer chain of renames needs another run.
 * If the result does not parse, every edit is discarded. Supply all known consumers in input.
 * Independent repairs and remaining diagnostics are restricted to the selected targets.
 */
export const fixChartStyle = (
  input: ReadonlyMap<string, string>,
  packages: ReadonlyArray<WorkspacePackage> = [],
  authority: ChartStyleFixAuthority = sourceFixAuthority,
  targets: ReadonlySet<string> = new Set(input.keys()),
): ChartStyleFixResult => {
  const files = new Map(input)
  const world = new Map<string, FileIndex>()
  for (const [path, text] of files) world.set(path, buildFileIndex(analyzeChartStyleIntents(path, text)))
  const syntaxErrors = () =>
    [...world.values()].flatMap(({ analysis }) =>
      analysis.diagnostics.filter((diagnostic) => diagnostic.rule === "syntax"),
    )
  const unchanged = (
    remaining: ReadonlyArray<ChartStyleDiagnostic>,
    refusals: ReadonlyArray<ChartStyleFixRefusal> = [],
  ): ChartStyleFixResult => ({
    files: new Map(input),
    changed: [],
    applied: 0,
    refusals,
    remaining,
    apiChanges: [],
    identityChanges: [],
  })
  // A file that does not parse could hide a use of a renamed binding.
  const broken = syntaxErrors()
  if (broken.length > 0) return unchanged(broken)
  const selected = [...targets].sort()
  const findings = () => selected.flatMap((path) => world.get(path)?.analysis.diagnostics ?? [])
  const original = findings()
  let applied = 0
  let refusals: ChartStyleFixRefusal[] = []
  const apiChanges: ChartStyleApiChange[] = []
  const identityChanges: ChartStyleIdentityChange[] = []
  for (let round = 0; round < 5; round++) {
    const outcome = runFixRound(files, world, packages, authority, selected)
    applied += outcome.applied
    refusals = outcome.refusals
    apiChanges.push(...outcome.apiChanges)
    identityChanges.push(...outcome.identityChanges)
    if (!outcome.applied) break
  }
  // One rename can edit several files, so a broken result discards all of them.
  const damaged = syntaxErrors()
  if (damaged.length > 0)
    return unchanged(
      original,
      damaged.map(({ path, declaration, message }) => ({
        path,
        declaration,
        reason: `every fix was discarded because the result would not parse: ${message}`,
      })),
    )
  const remaining = findings()
  for (const diagnostic of remaining) {
    if (!diagnostic.fixable)
      refusals.push({
        path: diagnostic.path,
        declaration: diagnostic.declaration,
        reason: diagnostic.message,
      })
  }
  const changed = [...files.keys()].filter((path) => input.get(path) !== files.get(path)).sort()
  return { files, changed, applied, refusals, remaining, apiChanges, identityChanges }
}
