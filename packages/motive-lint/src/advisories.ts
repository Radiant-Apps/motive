import type { CallExpression, Expression, Span, Statement } from "oxc-parser"
import { argument, callName, declarationOf, identifier, literal, qualifiedName, unwrap } from "./ast.js"
import type { StateInfo } from "./style.js"

export interface ChartAdvisories {
  /** Find listeners without an accepted command, internal raise or mounted Activity send. */
  readonly unsourcedListeners?: boolean
  /** Find triggers that an earlier rule on the same state always handles. */
  readonly shadowedHandlers?: boolean
  /** Find unguarded eventless transitions back to their source state. */
  readonly unconditionalSelfLoops?: boolean
}

export type ChartAdvisory = "ListenerMustHaveSource" | "ShadowedHandler" | "UnconditionalSelfLoop"

type Report = (rule: ChartAdvisory, span: Span, owner: string, message: string) => void

// A listener can live on one state and its sender on another. Only infer absence
// when the whole tree and all possible sources are visible in the same scope.
interface StateRules {
  readonly children: readonly string[]
  readonly listeners: Map<string, Span>
  readonly sources: Set<string>
  complete: boolean
}

function references(value: Expression | undefined): string[] | undefined {
  if (!value) return
  if (value.type !== "ArrayExpression") {
    const name = qualifiedName(value)
    return name ? [name] : undefined
  }
  const result: string[] = []
  for (const element of value.elements) {
    const names = references(argument(element))
    if (!names) return
    result.push(...names)
  }
  return result
}

function vocabulary(call: CallExpression, field: string): string[] | undefined {
  if (call.arguments.length === 1 && field === "accepts") return []
  const options = argument(call.arguments[1])
  if (options?.type !== "ObjectExpression") return
  let names: string[] | undefined = []
  for (const property of options.properties) {
    if (property.type !== "Property" || property.computed || property.kind !== "init") return
    const key = property.key.type === "Identifier" ? property.key.name : literal(property.key)
    if (key === field) names = references(unwrap(property.value))
  }
  return names
}

// Follow action links only along the receiver, never into guards or producers.
function inspectTable(
  table: Expression | undefined,
  owner: string,
  facts: StateRules,
  localStates: ReadonlySet<string>,
  activities: ReadonlyMap<string, string[]>,
  options: ChartAdvisories,
  report: Report,
) {
  if (table?.type !== "CallExpression" || argument(table.arguments[0])?.type !== "ThisExpression")
    return false
  const build = argument(table.arguments[1])
  if (build?.type !== "ArrowFunctionExpression" || build.body.type === "BlockStatement") return false
  const params = build.params[0]
  const rows = unwrap(build.body)
  if (params?.type !== "ObjectPattern" || rows.type !== "ArrayExpression") return false
  const helpers = new Map<string, string>()
  for (const prop of params.properties)
    if (
      prop.type === "Property" &&
      !prop.computed &&
      prop.key.type === "Identifier" &&
      prop.value.type === "Identifier"
    )
      helpers.set(prop.value.name, prop.key.name)

  const handled = new Map<string, number>()
  for (const [index, item] of rows.elements.entries()) {
    const row = argument(item)
    if (row?.type !== "CallExpression") {
      facts.complete = false
      continue
    }
    let call = row
    let guarded = false
    while (
      call.callee.type === "MemberExpression" &&
      !call.callee.computed &&
      call.callee.property.type === "Identifier"
    ) {
      const method = call.callee.property.name
      const base = unwrap(call.callee.object)
      if (base.type !== "CallExpression") break
      if (method === "when") guarded = true
      if (method === "raise") {
        const source = identifier(call.arguments[0])
        if (source) facts.sources.add(source)
        else facts.complete = false
      }
      call = base
    }
    const helper = helpers.get(callName(call))
    if (helper === "invoke") {
      const sends = activities.get(identifier(call.arguments[0]) ?? "")
      if (sends) for (const name of sends) facts.sources.add(name)
      else facts.complete = false
      continue
    }
    if (helper !== "on" && helper !== "always") {
      if (!helper || helper === "extend") facts.complete = false
      continue
    }
    const targetArg = call.arguments[helper === "on" ? 1 : 0]
    const target = argument(targetArg)
    // A callable target can be a named match that raises from any arm.
    // Count it as one handler, but infer no missing senders unless it is a known state target.
    if (
      targetArg &&
      target?.type !== "ThisExpression" &&
      target?.type !== "ArrayExpression" &&
      !(target?.type === "Identifier" && localStates.has(target.name))
    )
      facts.complete = false
    if (
      helper === "always" &&
      options.unconditionalSelfLoops &&
      !guarded &&
      (target?.type === "ThisExpression" || (target?.type === "Identifier" && target.name === owner))
    )
      report(
        "UnconditionalSelfLoop",
        call,
        owner,
        `always targets ${owner}. Add a guard or wait for an event.`,
      )

    const triggers = helper === "always" ? [""] : references(argument(call.arguments[0]))
    for (const trigger of new Set(triggers)) {
      if (trigger && !facts.listeners.has(trigger)) facts.listeners.set(trigger, call)
      const first = handled.get(trigger)
      if (first === undefined) {
        if (!guarded) handled.set(trigger, index + 1)
      } else if (options.shadowedHandlers)
        report(
          "ShadowedHandler",
          call,
          owner,
          `${trigger || "always"} in rule ${index + 1} is already handled by rule ${first}`,
        )
    }
  }
  return true
}

export function inspectRules(
  statements: readonly Statement[],
  states: readonly StateInfo[],
  options: ChartAdvisories,
  report: Report,
) {
  if (
    !states.length ||
    !(options.unsourcedListeners || options.shadowedHandlers || options.unconditionalSelfLoops)
  )
    return
  const events = new Set<string>()
  const activities = new Map<string, string[]>()
  const charts: CallExpression[] = []
  for (const statement of statements) {
    const node = declarationOf(statement)
    if (
      node.type === "ClassDeclaration" &&
      node.id &&
      node.superClass?.type === "CallExpression" &&
      node.superClass.callee.type === "CallExpression" &&
      callName(node.superClass.callee) === "Schema.TaggedClass"
    )
      events.add(node.id.name)
    if (node.type === "CallExpression" && callName(node) === "Statechart.make") charts.push(node)
    if (
      node.type === "ExpressionStatement" &&
      node.expression.type === "CallExpression" &&
      callName(node.expression) === "Statechart.make"
    )
      charts.push(node.expression)
    if (node.type !== "VariableDeclaration" || node.kind !== "const") continue
    for (const { id, init } of node.declarations) {
      const call = argument(init)
      if (id.type !== "Identifier" || call?.type !== "CallExpression") continue
      switch (callName(call)) {
        case "Schema.TaggedStruct":
          events.add(id.name)
          break
        case "Activity.make": {
          const sends = vocabulary(call, "sends")
          if (sends) activities.set(id.name, sends)
          break
        }
        case "Statechart.make":
          charts.push(call)
          break
      }
    }
  }

  const localStates = new Set(states.map((state) => state.name))
  const tables = new Map<string, StateRules>()
  for (const state of states) {
    const node = declarationOf(state.statement)
    if (node.type !== "ClassDeclaration" || state.placementOf) continue
    const facts: StateRules = {
      children: state.children,
      sources: new Set(),
      listeners: new Map(),
      complete: !state.dynamicChildren && !state.importedChildren,
    }
    for (const prop of node.body.body) {
      if (prop.type !== "PropertyDefinition" && !(prop.type === "MethodDefinition" && prop.kind === "get"))
        continue
      if (!prop.static) continue
      if (prop.computed || prop.key.type !== "Identifier" || prop.key.name === "default")
        facts.complete = false
      else if (prop.type === "MethodDefinition") {
        if (prop.key.name === "rules" || prop.key.name === "states") facts.complete = false
      } else if (
        prop.key.name === "rules" &&
        !inspectTable(argument(prop.value), state.name, facts, localStates, activities, options, report)
      )
        facts.complete = false
    }
    tables.set(state.name, facts)
  }
  if (!options.unsourcedListeners) return
  const reported = new Set<string>()
  for (const chart of charts) {
    const root = identifier(chart.arguments[0])
    const accepted = vocabulary(chart, "accepts")
    if (!root || !accepted) continue
    const sources = new Set(accepted)
    const tree = new Set([root])
    const listeners = new Map<string, StateRules["listeners"]>()
    for (const name of tree) {
      const facts = tables.get(name)
      if (!facts?.complete) break
      listeners.set(name, facts.listeners)
      for (const child of facts.children) tree.add(child)
      for (const source of facts.sources) sources.add(source)
    }
    // An opaque reference may stand for a union, alias or imported vocabulary.
    if (listeners.size !== tree.size || [...sources].some((name) => !events.has(name))) continue
    for (const [name, triggers] of listeners)
      for (const [event, span] of triggers) {
        const key = `${root}:${name}:${event}`
        if (events.has(event) && !sources.has(event) && !reported.has(key)) {
          reported.add(key)
          report(
            "ListenerMustHaveSource",
            span,
            name,
            `${event} has no source in ${root}. Accept it, raise it or send it from a mounted Activity.`,
          )
        }
      }
  }
}
