import { Schema, SchemaAST as AST } from "effect"
import type * as State from "./State.js"
import * as Occurrence from "./Occurrence.js"
import * as Resource from "./Resource.js"
import * as Projection from "./Projection.js"
import { definition } from "./State.js"
import type { Event } from "./Event.js"
import type { RecordEdge } from "./Rules.js"
import type { Spec } from "./Child.js"
import type { Any as Fallback } from "./HistoryDefault.js"
import { fail, isRecord } from "./Types.js"

/** Assembly captures lazy callbacks once. Compilation never rereads the author's statics. */
export interface Model {
  readonly init?:
    | ((args: { readonly input: unknown; readonly instanceId: string }) => readonly object[])
    | undefined
  readonly children: ReadonlyMap<State.Ref, readonly State.Ref[]>
  readonly parents: ReadonlyMap<State.Ref, State.Ref>
  readonly initials: ReadonlyMap<State.Ref, readonly State.Ref[]>
  readonly history: ReadonlyMap<State.Ref, { readonly target: State.Ref; readonly declaration: Fallback }>
  readonly rules: ReadonlyMap<State.Ref, readonly RecordEdge[]>
  readonly roots: ReadonlyMap<ReadonlyMap<State.Ref, State.Ref>, State.Ref>
}
export interface Chart {
  readonly name: string
  readonly root: State.Ref
  readonly spec: Spec
  readonly input: Schema.Constraint | undefined
  readonly accepts: readonly Event[]
  readonly published: readonly Event[]
  readonly paths: ReadonlyMap<State.Ref, string>
  readonly initial: readonly State.Ref[]
  readonly initialize: (input: never, id?: string) => readonly object[]
}
const models = new WeakMap<object, Model>()
export function capture<T extends object>(chart: T, model: Model): T {
  models.set(chart, model)
  return chart
}
export function isChart(chart: unknown): chart is Chart {
  return typeof chart === "object" && chart !== null && models.has(chart)
}
export function model(chart: Chart): Model {
  return models.get(chart) ?? fail("InvalidRegistrable")
}

// Effect's Void parser discards *any* value. As a union alternative it must
// accept only undefined, with the same null JSON representation. Follow the
// regional Exits of explicit Parallel contracts as well as inferred outcomes.
function exact(ast: AST.AST): AST.AST {
  if (ast._tag === "Union") {
    const types = ast.types.map((t) =>
      t._tag === "Void" ? new AST.Undefined(t.annotations, t.checks, t.encoding, t.context) : exact(t),
    )
    if (types.some((t, i) => t !== ast.types[i]))
      return new AST.Union(
        types,
        ast.options,
        ast.annotations,
        ast.checks,
        ast.encoding,
        ast.context,
        ast.encodingChecks,
      )
  } else if (ast._tag === "Objects") {
    const fields = ast.propertySignatures.map((p) => {
      const exit = p.type
      const repr = exit.annotations?.representation
      if (exit._tag !== "Declaration" || !isRecord(repr) || repr.id !== "effect/schema/Exit") return p
      const types = exit.typeParameters.map((t, i) => (i < 2 ? exact(t) : t))
      if (types.every((t, i) => t === exit.typeParameters[i])) return p
      return new AST.PropertySignature(
        p.name,
        new AST.Declaration(
          types,
          exit.run,
          exit.annotations,
          exit.checks,
          exit.encoding,
          exit.context,
          exit.encodingChecks,
          exit.encodingRun,
        ),
      )
    })
    if (fields.some((p, i) => p !== ast.propertySignatures[i]))
      return new AST.Objects(
        fields,
        ast.indexSignatures,
        ast.annotations,
        ast.checks,
        ast.encoding,
        ast.context,
        ast.encodingChecks,
      )
  }
  return ast
}
export function outcomeCodec(schema: Schema.Constraint): Schema.Top {
  const ast = exact(schema.ast)
  return ast === schema.ast && Schema.isSchema(schema) ? schema : Schema.make(ast)
}

export function outcome(s: State.Ref, children: Model["children"], kind: "Done" | "Error"): Schema.Top {
  const def = definition(s)
  if (def.kind === kind && def.result) return outcomeCodec(def.result)
  if (def.kind === "Parallel" && kind === "Done") {
    const fields: Record<string, Schema.Top> = Object.create(null)
    for (const c of children.get(s) ?? []) {
      const success = outcome(c, children, "Done")
      const error = outcome(c, children, "Error")
      if (success.ast._tag === "Never" && error.ast._tag === "Never") return Schema.Never
      fields[definition(c).tag] = Schema.Exit(success, error, Schema.Defect())
    }
    return Schema.Struct(fields)
  }
  if (def.kind !== "Compound") return Schema.Never
  const cases = (children.get(s) ?? [])
    .filter((c) => definition(c).kind === kind)
    .map((c) => outcome(c, children, kind))
  return !cases.length ? Schema.Never : cases.length === 1 ? cases[0]! : outcomeCodec(Schema.Union(cases))
}
export function contract(
  root: State.Ref,
  children: Model["children"],
  input: Schema.Constraint | undefined,
  accepts: readonly Event[],
  emits: readonly Event[],
): Spec {
  return {
    name: definition(root).tag,
    ...(input && { input }),
    accepts,
    emits,
    output: outcome(root, children, "Done"),
    error: outcome(root, children, "Error"),
  }
}

function union(cases: readonly Schema.Constraint[]): Schema.Top {
  const unique = Array.from(
    new Map(cases.filter((s) => s.ast._tag !== "Never").map((s) => [s.ast, s])).values(),
  )
  return !unique.length
    ? Schema.Never
    : unique.length === 1
      ? outcomeCodec(unique[0]!)
      : outcomeCodec(Schema.Union(unique))
}
export function activityFailure(spec: import("./Activity.js").Spec) {
  const alternatives: Schema.Constraint[] = []
  if (spec.error) alternatives.push(Projection.plan(spec.error, "Output").durable)
  const seen = new Set<string>()
  for (const schema of [spec.input, spec.success, spec.error]) {
    if (!schema) continue
    for (const marker of Projection.plan(schema).uses) {
      const key = marker.resource.tag + "." + marker.direction
      if (seen.has(key)) continue
      seen.add(key)
      const input = marker.direction === "Input"
      const error = input ? marker.resource.spec.acquisitionError : marker.resource.spec.preparationError
      if (error) alternatives.push(error)
      alternatives.push(
        input ? Resource.unavailable(marker.resource) : Resource.publicationRefused(marker.resource),
      )
    }
  }
  return union(alternatives)
}
/** Escalation preserves the producer's contract, even when a preceding
 * microstep triggered the failure with a different payload. */
export function boundary(
  failure: Schema.Constraint,
  children: Model["children"],
  rules: readonly RecordEdge[],
) {
  const cases = [failure]
  function visit(r: RecordEdge, inherited?: RecordEdge["trigger"]) {
    const source = r.trigger ?? inherited
    for (const branch of r.branches) visit(branch, source)
    if (!source || !r.actions.some((a) => a.kind === "escalate")) return
    const triggers: readonly import("./Event.js").Trigger[] = Array.isArray(source)
      ? source
      : [source as import("./Event.js").Trigger]
    for (const trigger of triggers) {
      if (!("channel" in trigger) || (trigger.kind !== "Error" && trigger.kind !== "MemberError")) continue
      if (trigger.channel === "State") cases.push(outcome(trigger.source, children, "Error"))
      else {
        const site = Occurrence.site(trigger)
        if (site?.kind === "Child") cases.push((site as import("./Child.js").Any).spec.error)
        if (site?.kind === "Activity")
          cases.push(activityFailure((site as import("./Activity.js").Any).spec))
      }
    }
  }
  for (const r of rules) visit(r)
  return union(cases)
}
