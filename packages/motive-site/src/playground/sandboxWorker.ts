import * as Motive from "@radiantops/motive"
import * as Experimental from "@radiantops/motive/experimental"
import { eventName, type Mount } from "@radiantops/motive/driver"
import * as UI from "@radiantops/motive-ui"
import * as EffectModules from "effect"
import { Cause, DateTime, Duration, Effect, Result, Schema } from "effect"
import { Route, Router } from "effect/ui"
import { BrowserRouter, HtmlHydrate } from "effect/ui/html"
import ts from "typescript-ts6"

const { ModelCheck, Namespace, Simulator, Statechart, issues } = Motive
const { ReadModel } = UI
type Chart = Motive.Statechart.AnyStatechart
type Model = UI.ReadModel.StatechartReadModel

const modules = new Map<string, object>([
  ["@radiantops/motive", Motive],
  ["@radiantops/motive/experimental", Experimental],
  ["@radiantops/motive-ui", UI],
  ["effect", EffectModules],
  ["effect/ui", { Route, Router }],
  ["effect/ui/html", { BrowserRouter, HtmlHydrate }],
  ["effect/Schema", Schema],
  ["effect/Effect", Effect],
  ["effect/Duration", EffectModules.Duration],
  ["effect/Option", EffectModules.Option],
  ["effect/Cause", EffectModules.Cause],
  ["effect/DateTime", DateTime],
  ["effect/Result", Result],
  ["effect/Match", EffectModules.Match],
])

function resolveModule(name: string) {
  const value = modules.get(name)
  if (!value) throw new Error("Sandbox blocked import of " + name)
  return value
}

const blocked = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "EventSource",
  "WebTransport",
  "indexedDB",
  "caches",
  "importScripts",
  "BroadcastChannel",
  "localStorage",
  "sessionStorage",
  "navigator",
  "Worker",
  "SharedWorker",
  "postMessage",
  "close",
]
const shadowed = [...blocked, "globalThis", "self", "window", "document", "global", "process", "Function"]

function deny(name: string): never {
  throw new Error("Sandbox blocked access to " + name)
}

// Monaco emits ESNext. Let its own compiler handle module syntax (including
// re-exports and aliases) so a comment or string cannot become executable code.
export function executeTranspiledModule(source: string): Chart {
  return evaluateProgram(source).chart
}

/** Leaves room inside the frame's two-second limit for a chart that never stops growing. */
export const checkLimit = 2000

interface Check {
  readonly target: Chart
  readonly method: "explore" | "verify"
  readonly options: Motive.ModelCheck.Options<Chart>
  /** The program asked for more states than the Playground searches. */
  readonly capped: boolean
  outcome?: Result.Result<Motive.ModelCheck.Report<Chart>, unknown>
}

function evaluateProgram(source: string, instanceId?: string) {
  // Node is a trusted-fixture adapter only. Browser execution is permitted
  // exclusively in the opaque worker, even if this entry is imported directly.
  if (
    typeof document !== "undefined" ||
    ("WorkerGlobalScope" in globalThis && globalThis.origin !== "null")
  )
    deny("non-isolated execution")
  const file = ts.createSourceFile("playground.js", source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS)
  function inspect(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier
      if (specifier && ts.isStringLiteral(specifier)) resolveModule(specifier.text)
    }
    if (node.kind === ts.SyntaxKind.ImportKeyword) deny("dynamic import")
    if (
      ts.isIdentifier(node) &&
      (node.text === "eval" || shadowed.includes(node.text)) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    )
      deny(node.text)
    ts.forEachChild(node, inspect)
  }
  inspect(file)
  const { outputText, diagnostics } = ts.transpileModule(source, {
    fileName: "playground.js",
    compilerOptions: { allowJs: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  })
  const failure = diagnostics?.find((item) => item.category === ts.DiagnosticCategory.Error)
  if (failure) throw new Error(ts.flattenDiagnosticMessageText(failure.messageText, "\n"))
  const exports: Record<string, unknown> = Object.create(null)
  // oxlint-disable-next-line typescript/no-implied-eval -- Execution is confined to the opaque browser worker or trusted Node fixtures.
  const evaluate = new Function("exports", "require", ...shadowed, '"use strict";\n' + outputText)
  // Remember simulator bindings supplied by the program itself, including
  // startAt and input-dependent timers. Never run arbitrary exported Effects.
  const settings = new Map<Chart, Motive.Simulator.MakeOptions<Chart> | undefined>()
  const simulations = new Map<Chart, ReturnType<typeof Simulator.make<Chart>>>()
  function make(target: Chart, options?: Motive.Simulator.MakeOptions<Chart>) {
    settings.set(target, options)
    const simulation = Simulator.make(target, instanceId ? { ...options, name: instanceId } : options)
    simulations.set(target, simulation)
    return simulation
  }
  // Remember every check the program asks for, whether or not it runs the Effect itself.
  const checks: Check[] = []
  const effects = new Map<unknown, Check>()
  function checker(method: Check["method"]) {
    return (target: Chart, options?: Motive.ModelCheck.Options<Chart>) => {
      const asked = options?.maxStates ?? checkLimit
      const limited = { ...options, maxStates: Math.min(asked, checkLimit) } as Check["options"]
      const check: Check = { target, method, options: limited, capped: !(asked < checkLimit) }
      const effect = ModelCheck[method](target, limited).pipe(
        Effect.tap((report) => Effect.sync(() => (check.outcome = Result.succeed(report)))),
        Effect.tapError((error) =>
          Effect.sync(() => {
            check.outcome =
              error instanceof ModelCheck.ModelCheckFailure
                ? Result.succeed(error.report)
                : Result.fail(error)
          }),
        ),
      )
      checks.push(check)
      effects.set(effect, check)
      return effect
    }
  }
  const motive = {
    ...Motive,
    Simulator: { ...Simulator, make },
    ModelCheck: { ...ModelCheck, explore: checker("explore"), verify: checker("verify") },
  }
  try {
    evaluate(exports, (name: string) => (name === "@radiantops/motive" ? motive : resolveModule(name)))
  } catch (cause) {
    // A program that runs verify itself stops there when the check fails. That is an answer
    // about the chart, so keep the chart and show it.
    if (!(cause instanceof ModelCheck.ModelCheckFailure)) throw cause
  }
  const chart = Statechart.isStatechart(exports.default)
    ? exports.default
    : (Object.values(exports).find(Statechart.isStatechart) ?? checks[0]?.target)
  if (!chart) throw new Error("Export a Statechart.make(...) value to run the simulator.")
  const names = new Map(
    Object.entries(exports).flatMap(([name, value]) => {
      const check = effects.get(value)
      return check ? [[check, name] as const] : []
    }),
  )
  const prepare = exports.prepare
  const destination = exports.AccountV2
  const migration =
    chart === exports.AccountV1 && Statechart.isStatechart(destination) && typeof prepare === "function"
      ? {
          destination,
          settings: settings.get(destination) ?? settings.get(chart),
          prepare: prepare as (
            run: Motive.Simulator.Simulator,
            currentNow: number,
          ) => Effect.Effect<Motive.Migration.Prepared<Chart>>,
        }
      : undefined
  return {
    chart,
    simulation: simulations.get(chart),
    settings: settings.get(chart) ?? checks.find((check) => check.target === chart)?.options.simulator,
    checks: checks.map((check) => ({ check, name: names.get(check) ?? check.target.name })),
    instanceId,
    migration,
  }
}

export interface PlaygroundCheck {
  /** The exported name, or the chart's when the check has none. */
  readonly name: string
  readonly method: "explore" | "verify"
  readonly status: Motive.ModelCheck.Report<Chart>["status"] | "Failed"
  readonly states: number
  readonly transitions: number
  readonly unreachable: readonly string[]
  /** Which limit ended the search, in the Playground's words when it was the Playground's. */
  readonly bounds: readonly string[]
  /** What the search had no way to do, such as send an Activity's event. */
  readonly untried: readonly string[]
  readonly violation?: {
    readonly kind: Motive.ModelCheck.Violation<Chart>["kind"]
    readonly name: string
    readonly steps: readonly string[]
    readonly cycle: readonly string[]
    /** The whole witness, as verify prints it. */
    readonly text: string
  }
  readonly error?: string
}

/** Run a check once, or reuse the run the program already made. */
function examine(check: Check) {
  return (check.outcome ??= Effect.runSync(Effect.result(ModelCheck.explore(check.target, check.options))))
}

function describeCheck(check: Check, name: string): PlaygroundCheck {
  const { method, capped } = check
  const result = examine(check)
  if (Result.isFailure(result)) {
    const { failure } = result
    const error = failure instanceof Error ? failure.message : String(failure)
    return {
      name,
      method,
      status: "Failed",
      states: 0,
      transitions: 0,
      unreachable: [],
      bounds: [],
      untried: [],
      error,
    }
  }
  const { status, states, transitions, bounds, untried, violations, reachability } = result.success
  const [found] = violations
  return {
    name,
    method,
    status,
    states,
    transitions,
    unreachable: status === "Violated" ? [] : reachability.unreachable,
    bounds: bounds.map((bound) =>
      bound === "maxStates" && capped ? "the Playground limit of 2,000 states" : bound,
    ),
    untried: untried.map(({ event, from }) => "send “" + event + "” from “" + from + "”"),
    ...(found && {
      violation: {
        kind: found.kind,
        name: found.name,
        steps: found.trace.map(ModelCheck.formatStep),
        cycle: (found.cycle ?? []).map(ModelCheck.formatStep),
        text: ModelCheck.formatCounterexample(found),
      },
    }),
  }
}

export type SandboxCommand =
  | {
      readonly type: "load"
      readonly javascript: string
      readonly instanceId?: string
      readonly input?: unknown
    }
  | { readonly type: "send"; readonly tag: string; readonly fields?: Readonly<Record<string, unknown>> }
  | { readonly type: "advance"; readonly milliseconds: number }
  | { readonly type: "fireTimer"; readonly ref: string }
  | {
      readonly type: "resolve" | "reject" | "resolveChild" | "rejectChild"
      readonly ref: string
      readonly payload?: unknown
    }
  | { readonly type: "prepare" }
  /** Put the steps a check found into the timeline. */
  | { readonly type: "witness"; readonly check: number }
  | { readonly type: "reset" }
  | { readonly type: "selectStep" | "forkAt"; readonly seq: number }
  | { readonly type: "forkSend"; readonly tag: string; readonly fields?: Readonly<Record<string, unknown>> }
  | { readonly type: "forkAdvance"; readonly milliseconds: number }
  | { readonly type: "forkFireTimer"; readonly ref: string }
  | { readonly type: "closeFork" }

export interface WorkOutcome {
  readonly ref: string
  readonly label: string
  readonly kind: "Activity" | "Child"
  readonly input: unknown
  readonly outcomes: readonly {
    readonly type: "resolve" | "reject" | "resolveChild" | "rejectChild"
    readonly sample: string
  }[]
}

export interface PlaygroundState {
  readonly id: string
  readonly path: string
  readonly label: string
  readonly kind: UI.ReadModel.StateFact["kind"]
  readonly parentPath?: string
  readonly depth: number
  readonly initial: boolean
}

export interface PlaygroundEdge {
  readonly id: string
  readonly sourcePath: string
  readonly targetPath: string
  readonly label: string
  readonly family: UI.ReadModel.TransitionFamily
  readonly hasGuard: boolean
}

export interface EventField {
  readonly name: string
  readonly kind: "string" | "number" | "boolean" | "json"
  readonly required: boolean
  readonly value: unknown
}

export interface SandboxSnapshot extends SandboxView {
  readonly checks: readonly PlaygroundCheck[]
  readonly selectedSeq: number
  readonly liveSeq: number
  readonly instanceId: string
  readonly steps: readonly {
    seq: number
    trigger: string
    paths: readonly string[]
    entered: readonly string[]
    exited: readonly string[]
  }[]
  readonly pinned: SandboxView | null
  readonly fork: (SandboxView & { readonly baseSeq: number }) | null
  readonly inspection: {
    readonly now: string
    readonly diff: string
    readonly facts: Readonly<Record<"now" | "diff", Readonly<Record<string, string>>>>
    readonly json: string
    readonly visits: number
  } | null
}
export interface SandboxView {
  readonly seq: number
  readonly status: Motive.Snapshot.Status | "Invalid"
  readonly chartName: string
  readonly activePaths: readonly string[]
  readonly states: readonly PlaygroundState[]
  readonly edges: readonly PlaygroundEdge[]
  readonly acceptedEvents: readonly { readonly tag: string; readonly fields: readonly EventField[] }[]
  readonly document?: UI.ReadModel.StatechartDocument
  readonly runningWork: readonly WorkOutcome[]
  readonly canPrepare: boolean
  readonly hasTimers: boolean
  readonly now: number
  readonly runningTimers: readonly {
    readonly ref: string
    readonly label: string
    readonly remaining: number
    readonly deadline: number
  }[]
  readonly issues: ReturnType<typeof issues>
  readonly trace: readonly {
    readonly trigger: string
    readonly outcome: Motive.Simulator.TraceEntry["outcome"]
    readonly seq: number
    readonly at: number
    readonly root: string
    readonly paths: readonly string[]
    readonly entered: readonly string[]
    readonly exited: readonly string[]
    readonly transitions: readonly UI.ReadModel.ExecutedTransition[]
  }[]
  readonly facets: Readonly<Record<string, unknown>>
  readonly error?: string
}

function topology(model: Model) {
  const format = UI.TransitionLabel.make(model)
  const timers = new Map<string, string>()
  const states: PlaygroundState[] = []
  const edges: PlaygroundEdge[] = []
  function visit(state: UI.ReadModel.StateFact, depth: number, initial: boolean) {
    const { identity, parentPath, kind, anatomy } = state
    const { path } = identity
    states.push({
      id: identity.stableId ?? path,
      path,
      label: identity.id,
      kind,
      depth,
      initial,
      ...(parentPath !== undefined && { parentPath }),
    })
    for (const edge of anatomy.transitions) {
      for (const selector of edge.selectors ?? [])
        if (selector.family === "Timer" && selector.trigger)
          timers.set(selector.key, format(selector.trigger))
      for (const [index, arm] of (edge.alternatives ?? [edge]).entries()) {
        for (const target of arm.targets.length ? arm.targets : [{ path, documentOrder: 0 }]) {
          edges.push({
            id: edge.identity.traceId + "/" + index + "/" + target.documentOrder,
            sourcePath: path,
            targetPath: target.path,
            label:
              edge.selectors?.map((s) => s.trigger ?? "always").join(" / ") ?? edge.trigger ?? "default",
            family: edge.identity.family,
            hasGuard: arm.guard !== undefined,
          })
        }
      }
    }
    for (const child of state.children)
      visit(child, depth + 1, kind === "Parallel" || anatomy.initialPaths.includes(child.identity.path))
  }
  visit(model.root, 0, true)
  return { states, edges, timers }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// Structured clone treats Error specially and drops schema fields such as
// _tag and reason. Project only the values exposed by the inspector.
function inspectorValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inspectorValue)
  if (!record(value) || value instanceof Date) return value
  const fields = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inspectorValue(item)]))
  if (value instanceof Error) {
    fields.message = value.message
    for (const key of ["_tag", "reason"] as const) {
      if (key in value && !Object.hasOwn(fields, key)) fields[key] = inspectorValue(value[key])
    }
  }
  return fields
}

function describe(schema: Schema.Constraint) {
  const document = Schema.toJsonSchemaDocument(schema)
  function resolve(node: unknown, depth = 0): Record<string, unknown> {
    if (!record(node) || depth > 8) return {}
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/$defs/"))
      return resolve(document.definitions[node.$ref.slice(8)], depth + 1)
    if (Array.isArray(node.anyOf)) return resolve(node.anyOf[0], depth + 1)
    if (Array.isArray(node.oneOf)) return resolve(node.oneOf[0], depth + 1)
    return node
  }
  function example(node: Record<string, unknown>, name: string, depth = 0): unknown {
    if (depth > 6) return null
    if ("default" in node) return node.default
    if ("const" in node) return node.const
    if (Array.isArray(node.enum) && node.enum.length) return node.enum[0]
    switch (node.type) {
      case "object":
        return Object.fromEntries(
          Object.entries(properties(node))
            .filter(([key]) => required(node, key))
            .map(([key, child]) => [key, example(resolve(child), key, depth + 1)]),
        )
      case "array":
        return []
      case "boolean":
        return true
      case "integer":
      case "number": {
        const min = typeof node.minimum === "number" ? node.minimum : -Infinity
        const max = typeof node.maximum === "number" ? node.maximum : Infinity
        return Math.min(max, Math.max(min, name === "amount" ? 125 : name === "total" ? 42 : 1))
      }
      case "string": {
        const samples: Record<string, string> = {
          approvalCode: "approved-42",
          receiptId: "receipt-42",
          document: "revision-1",
          rejection: "refusal-1",
          key: "draft-42",
          ticketId: "T-42",
          assignee: "Sam",
          name: "Sam",
          reason: "Waiting for review",
          summary: "Fix shipped",
          code: "1234",
        }
        const sample = Object.hasOwn(samples, name) ? samples[name]! : "Example"
        return sample
          .padEnd(typeof node.minLength === "number" ? Math.min(node.minLength, 256) : 0, "x")
          .slice(0, typeof node.maxLength === "number" ? node.maxLength : undefined)
      }
      default:
        return null
    }
  }
  function properties(node: Record<string, unknown>) {
    return record(node.properties) ? node.properties : {}
  }
  function required(node: Record<string, unknown>, name: string) {
    return Array.isArray(node.required) && node.required.includes(name)
  }
  const root = resolve(document.schema)
  const fields: EventField[] = []
  for (const [name, child] of Object.entries(properties(root))) {
    if (name === "_tag") continue
    const node = resolve(child)
    const value = example(node, name)
    const kind = typeof value
    fields.push({
      name,
      required: required(root, name),
      value,
      kind: kind === "string" || kind === "number" || kind === "boolean" ? kind : "json",
    })
  }
  return { fields, sample: schema.ast._tag === "Void" ? undefined : example(root, "") }
}

function hasInput(chart: Chart): chart is Chart & { readonly input: Schema.Constraint } {
  return chart.input !== undefined
}

function boot(program: ReturnType<typeof evaluateProgram>, input: unknown) {
  const { chart, simulation, settings } = program
  const identity = program.instanceId ? { name: program.instanceId } : {}
  if (simulation && input === undefined) return Effect.runSync(simulation)
  // A check already says how to start this chart. Use its input and its timers.
  if (settings && input === undefined)
    return Effect.runSync(Simulator.make(chart, { ...settings, ...identity }))
  if (hasInput(chart)) {
    const value = input === undefined ? describe(chart.input).sample : input
    return Effect.runSync(Simulator.make(chart, { input: value, ...identity }))
  }
  return Effect.runSync(Simulator.make(chart, identity))
}

function label(mount: Mount, member: Motive.Snapshot.Member) {
  return mount.name + (member.key === undefined ? "" : "[" + member.key + "]")
}

function timerLabel(frame: Motive.Snapshot.Frame, member: Motive.Snapshot.Member) {
  const mount = frame.program.mounts[member.mount]!
  const shared = frame.program.mounts.some(
    (other) => other !== mount && other.site.kind === "Timer" && other.name === mount.name,
  )
  const path = frame.program.nodes[mount.owner]!.path
  return (shared && path ? path + "." : "") + label(mount, member)
}

function schemas(mount: Mount) {
  const site = mount.site
  if (site.kind === "Activity") return { success: mount.successPlan?.durable, failure: mount.failure }
  if (site.kind === "Child") return { success: site.spec.output, failure: site.spec.error }
  throw new Error("This occurrence cannot receive an outcome.")
}

function runningWork(frame: Motive.Snapshot.Frame): WorkOutcome[] {
  return [...frame.activities, ...frame.children].flatMap((member) => {
    if (member.status !== "Running") return []
    const mount = frame.program.mounts[member.mount]!
    const kind = mount.site.kind
    if (kind !== "Activity" && kind !== "Child") return []
    const { success, failure } = schemas(mount)
    const outcomes: WorkOutcome["outcomes"][number][] = []
    for (const [schema, type] of [
      [success, kind === "Activity" ? "resolve" : "resolveChild"],
      [failure, kind === "Activity" ? "reject" : "rejectChild"],
    ] as const) {
      if (!schema || schema.ast._tag === "Never") continue
      const sample = schema.ast._tag === "Void" ? undefined : describe(schema).sample
      outcomes.push({ type, sample: JSON.stringify(sample) ?? "" })
    }
    return [
      { ref: member.ref, label: label(mount, member), input: inspectorValue(member.input), kind, outcomes },
    ]
  })
}

function complete(
  sim: Motive.Simulator.Simulator,
  command: Exclude<Extract<SandboxCommand, { ref: string }>, { type: "forkFireTimer" }>,
) {
  const frame = sim.snapshot
  const member = [...frame.activities, ...frame.children, ...frame.timers].find(
    (row) => row.status === "Running" && row.ref === command.ref,
  )
  if (!member) throw new Error("This occurrence is no longer running.")
  const mount = frame.program.mounts[member.mount]!
  const { site } = mount
  const { ref, key } = member
  if (command.type === "fireTimer") {
    if (site.kind !== "Timer") throw new Error("Expected a timer.")
    // A definition shared by two placements is ambiguous even with a ref.
    // Use the occurrence exposed by the owning state, just like Left.Waiting.timers.Pulse.
    const owner = frame.program.nodes[mount.owner]!.ref
    const placed =
      Motive.Component.PlacementTypeId in owner
        ? (owner as { timers?: Readonly<Record<string, typeof site>> }).timers?.[mount.name]
        : undefined
    const timer = placed ?? site
    return key === undefined
      ? sim.fireTimer(timer, { ref })
      : sim.fireTimer(timer as typeof timer & { mode: "each" }, { ref, key })
  }
  const { success, failure } = schemas(mount)
  const reject = command.type === "reject" || command.type === "rejectChild"
  const schema = reject ? failure : success
  if (!schema || schema.ast._tag === "Never") throw new Error("This outcome is not declared.")
  const value = Schema.decodeUnknownSync(Schema.make<Schema.Codec<unknown, unknown>>(schema.ast), {
    onExcessProperty: "error",
  })(command.payload)
  if (site.kind === "Child" && (command.type === "resolveChild" || command.type === "rejectChild")) {
    if (key === undefined)
      return reject ? sim.rejectChild(site, Cause.fail(value)) : sim.resolveChild(site, value)
    const family = site as typeof site & { mode: "batch" | "each" }
    return reject ? sim.rejectChild(family, key, Cause.fail(value)) : sim.resolveChild(family, key, value)
  }
  if (site.kind === "Activity" && (command.type === "resolve" || command.type === "reject")) {
    // The generic Activity.Any erases failure to never. The compiled
    // failure codec above includes acquisition and publication errors too.
    const activity = site as typeof site & { spec: { error: typeof Schema.Unknown } }
    if (key === undefined)
      return reject ? sim.reject(activity, Cause.fail(value), { ref }) : sim.resolve(site, value, { ref })
    const family = activity as typeof activity & { mode: "batch" | "each" }
    return reject
      ? sim.reject(family, Cause.fail(value), { ref, key })
      : sim.resolve(family, value, { ref, key })
  }
  throw new Error("The outcome does not match this occurrence.")
}

function send(
  chart: Chart,
  simulator: Motive.Simulator.Simulator,
  command: Extract<SandboxCommand, { type: "send" }>,
) {
  const event = chart.accepts.find((item) => eventName(item) === command.tag)
  if (!event) throw new Error("Unknown event " + command.tag)
  const schema = "prefix" in event ? event.schema : event
  const codec = Schema.make<Schema.Codec<{ readonly _tag: string }>>(schema.ast)
  const value = Schema.decodeUnknownSync(codec, { onExcessProperty: "error" })({
    ...command.fields,
    _tag: command.tag.split("/").at(-1),
  })
  const address: Motive.Address =
    "prefix" in event ? event : { schema: event, prefix: "", language: "explicit" }
  return simulator.send(Namespace.prepare(address, value))
}

function traceEntry(
  { op, event, outcome, to, step }: Motive.Simulator.TraceEntry,
  fallback: Motive.Snapshot.Frame,
) {
  const snapshot = step?.snapshot
  const trigger =
    record(event) && typeof event._tag === "string"
      ? event._tag
      : op === "make"
        ? "Start"
        : op === "advance"
          ? "Advance clock"
          : op
  return {
    trigger,
    outcome,
    at: to,
    seq: snapshot?.seq ?? 0,
    // The chart name can survive a root rename. Even rows without a
    // decision (e.g. a no-op advance) belong to this simulator's revision.
    root: (snapshot ?? fallback).program.nodes[0]!.tag,
    paths: snapshot?.configuration ?? [],
    entered:
      step?.trace?.flatMap(({ entries }) => entries.map((i) => step.snapshot.program.nodes[i]!.path)) ?? [],
    exited:
      step?.trace?.flatMap(({ exits }) => exits.map((i) => step.snapshot.program.nodes[i]!.path)) ?? [],
    transitions:
      step?.trace?.flatMap(({ winners }) =>
        winners.map(({ source, position, branch }) => ({
          traceId: step.snapshot.program.nodes[source]!.path + "#" + position,
          ...(branch !== undefined && { branch }),
        })),
      ) ?? [],
  }
}

type Sim = Motive.Simulator.Simulator
type Entry = Motive.Simulator.TraceEntry

// Simulator.now passes through Date, which truncates fractional milliseconds.
// The last trace row can also precede the requested target when a timer fires.
const advanceTargets = new WeakMap<Sim, number>()
function virtualTime(run: Sim) {
  return advanceTargets.get(run) ?? run.trace.at(-1)?.to ?? DateTime.toEpochMillis(run.now)
}
function advance(run: Sim, milliseconds: number) {
  const duration = Duration.millis(milliseconds)
  const next = run.advance(duration)
  if (Result.isSuccess(next))
    advanceTargets.set(next.success, virtualTime(run) + Duration.toMillis(duration))
  return next
}

// fromSnapshot re-arms every running timer, including retained provider keys.
// Only that initial pass needs the captured deadline. Later arms use the chart's
// original binding, even when several occurrences share one definition.
function restore(
  chart: Chart,
  frame: Motive.Snapshot.Frame,
  now: number,
  settings?: Motive.Simulator.MakeOptions<Chart>,
) {
  const preserved = new Map<string, { deadline: number; clock: "absolute" | "relative" }>()
  const tags = new Set(Object.keys(settings?.timers ?? {}))
  for (const member of frame.timers) {
    const { site, tag } = frame.program.mounts[member.mount]!
    if (site.kind !== "Timer" || member.status !== "Running") continue
    tags.add(tag)
    if (member.deadline !== undefined)
      preserved.set(member.ref, { deadline: member.deadline, clock: site.clock })
  }
  for (const provider of Object.values(frame.facets.providers)) {
    const timer = provider.resource.expiration
    if (!timer) continue
    tags.add(timer.tag)
    for (const item of Object.values(provider.retention))
      if (item.deadline !== undefined)
        preserved.set(item.generation, { deadline: item.deadline, clock: timer.clock })
  }
  const timers: Record<string, NonNullable<Motive.Simulator.Options["timers"]>[string]> =
    Object.create(null)
  for (const tag of tags) {
    const binding = settings?.timers?.[tag]
    timers[tag] = (args) => {
      const saved = args.meta.messageId === "fromSnapshot" && preserved.get(args.subject.ref)
      if (saved)
        return saved.clock === "absolute"
          ? DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => saved.deadline)
          : Math.max(0, saved.deadline - now)
      if (binding === undefined) throw new Error("Missing timer " + tag)
      return typeof binding === "function" ? binding(args) : binding
    }
  }
  const startAt = DateTime.mapEpochMillis(DateTime.makeUnsafe(now), () => now)
  const run = Effect.runSync(Simulator.fromSnapshot(chart, frame, { ...settings, startAt, timers }))
  advanceTargets.set(run, now)
  return run
}

function inspectRow(entry: Entry) {
  const decision = entry.step!
  const frame = decision.snapshot
  const { program, chartName, instanceId, seq } = frame
  const facets = Object.fromEntries(
    frame.active.map((i) => {
      const node = program.nodes[i]
      if (!node || !Schema.isSchema(node.ref)) throw new Error("Missing state schema")
      const codec = Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown>>(node.ref.ast))
      return [node.path, Schema.encodeUnknownSync(codec)(frame.data[i])]
    }),
  )
  const members = (values: readonly Motive.Snapshot.Member[]) =>
    values.map((m) => {
      const mount = program.mounts[m.mount]
      const owner = mount && program.nodes[mount.owner]
      if (!mount || !owner) throw new Error("Unknown work owner")
      return {
        occurrence: mount.name,
        statePath: owner.path,
        ref: m.ref,
        key: m.key,
        attempt: m.attempt,
        status: m.status,
        deadline: m.deadline,
        position: { revision: m.revision, microstep: m.microstep, ordinal: m.ordinal },
      }
    })

  return ReadModel.inspectStepRow(
    { chartName, instanceId },
    {
      seq,
      occurredAt: decision.meta.receivedAt,
      event: entry.event ?? { _tag: entry.op === "make" ? "Start" : entry.op },
      trace: decision.trace ?? [],
      provenance: { _tag: "ExternalAdmission", admissionId: decision.meta.messageId },
      snapshot: {
        _tag: frame._tag,
        seq,
        configuration: frame.configuration,
        facets,
        history: Object.keys(frame.history),
        timers: members(frame.timers),
        activities: members(frame.activities),
        children: members(frame.children),
      },
    },
    decision,
  )
}
interface Point {
  readonly chart: Chart
  readonly entry: Entry
  readonly run?: Sim
  readonly row: UI.ReadModel.InspectStepRow
  readonly summary: ReturnType<typeof traceEntry>
}

function inspect(points: readonly Point[], model: Model, now: number) {
  const rows = points.map((p) => p.row)
  const selected = rows.at(-1)
  if (!selected) return null
  const index = ReadModel.projectTemporalIndex({
    model,
    rows,
    retainedStartSeq: rows[0]!.seq,
    coherentHeadSeq: selected.seq,
  })
  const result = ReadModel.projectInspection({
    model,
    selected,
    predecessor: rows.at(-2),
    armingRows: rows,
    referenceTime: DateTime.makeUnsafe(now),
  })
  if (Result.isFailure(result) || Result.isFailure(index)) return null
  const { views } = result.success
  const { enteredNames, exitedNames, dataChanges, predecessorAvailable } = views.step.result
  const { configuration, _tag } = views.now.snapshot
  const { trigger, outcome } = points.at(-1)!.summary
  const state = (path: string) => path || model.root.identity.id
  const list = (values: readonly string[]) => values.join(" · ") || "None"
  const value = (item: unknown) => {
    const text = JSON.stringify(item) ?? "—"
    return text.length > 72 ? text.slice(0, 71) + "…" : text
  }
  const facets = views.now.data.flatMap(({ ownerPath, value: data }) =>
    record(data)
      ? Object.entries(data)
          .filter(([key]) => key !== "_tag")
          .map(([key, item]) => state(ownerPath) + "." + key + " = " + value(item))
      : [state(ownerPath) + " = " + value(data)],
  )
  const transitions = views.step.microsteps.flatMap((step) =>
    step.transitions.map(({ transition, branch }) => {
      const { sourcePath, documentPosition } = transition.identity
      return (
        state(sourcePath) +
        " #" +
        documentPosition +
        (branch === undefined ? "" : " · branch #" + branch) +
        " · " +
        (step.event ?? transition.trigger ?? "Always")
      )
    }),
  )
  const changes = dataChanges.map(
    ({ name, before, after }) => name + " · " + value(before) + " → " + value(after),
  )
  return {
    now: list(configuration.map(state)),
    diff: transitions.join("\n") || "None",
    facts: {
      now: {
        Status: _tag,
        Facets: facets.join("\n") || "None",
        "Accepted events":
          _tag === "Running" ? list(views.now.acceptedEvents.map((event) => event.tag)) : "None",
        "Running timers": list(
          views.now.timers.map(
            ({ timer }) => timer.timer + (timer.memberKey === undefined ? "" : "[" + timer.memberKey + "]"),
          ),
        ),
        Activities: list(
          views.now.activities.map((activity) => activity.invokeId + " (" + activity.status + ")"),
        ),
      },
      diff: {
        Trigger: trigger,
        Outcome: outcome + " #" + selected.seq,
        Entered: list(enteredNames),
        Exited: list(exitedNames),
        "Facet changes": predecessorAvailable ? changes.join("\n") || "None" : "No previous step",
      },
    },
    json: JSON.stringify(views.json.value, null, 2),
    visits: index.success.states[configuration.at(-1) ?? ""]?.count ?? 0,
  }
}

export function createSandboxSession() {
  let program: ReturnType<typeof evaluateProgram> | undefined
  let chart: Chart | undefined
  let simulator: Sim | undefined
  let settings: Motive.Simulator.MakeOptions<Chart> | undefined
  let checks: readonly PlaygroundCheck[] = []
  let input: unknown
  let prior: SandboxView["trace"] = []
  let selected: number | undefined
  const points = new Map<number, Point>()
  // A witness names each step in full, such as reject Reserve "SoldOut".
  const labels = new WeakMap<Entry, string>()
  let fork:
    | { baseSeq: number; run: Sim; points: Map<number, Point>; prior: SandboxView["trace"] }
    | undefined
  const models = new Map<
    Chart,
    {
      model: Model
      document: UI.ReadModel.StatechartDocument
      diagram: ReturnType<typeof topology>
      findings: ReturnType<typeof issues>
    }
  >()
  function describeChart(target: Chart) {
    let found = models.get(target)
    if (!found) {
      const model = ReadModel.projectStatechart(target)
      found = {
        model,
        document: ReadModel.exportStatechart(target),
        diagram: topology(model),
        findings: issues(target),
      }
      models.set(target, found)
    }
    return found
  }
  function summary(entry: Entry, frame: Motive.Snapshot.Frame, target: Chart) {
    const row = traceEntry(entry, frame)
    const trigger = entry.step?.trace?.[0]?.trigger
    if (entry.op === "fireTimer" && trigger)
      row.trigger = describeChart(target).diagram.timers.get(trigger) ?? row.trigger
    row.trigger = labels.get(entry) ?? row.trigger
    return row
  }
  function record(points: Map<number, Point>, target: Chart, run: Sim, entries: readonly Entry[]) {
    for (const entry of entries) {
      const frame = entry.step?.snapshot
      if (!entry.step?.committed || !frame) continue
      points.set(frame.seq, {
        chart: target,
        entry,
        row: inspectRow(entry),
        summary: summary(entry, frame, target),
        // An advance may finish after its final timer committed.
        ...(frame.seq === run.snapshot.seq && virtualTime(run) === entry.to && { run }),
      })
    }
  }
  function history(run: Sim, target: Chart, prior: SandboxView["trace"]) {
    return [...prior, ...run.trace.slice(-100).map((e) => summary(e, run.snapshot, target))].slice(-100)
  }
  function view(
    chart: Chart | undefined,
    frame: Motive.Snapshot.Frame | undefined,
    now: number,
    trace: SandboxView["trace"],
    error?: string,
  ): SandboxView {
    const { model, document, diagram, findings } = chart
      ? describeChart(chart)
      : { model: undefined, document: undefined, diagram: { states: [], edges: [] }, findings: [] }
    const activePaths = frame?.configuration ?? []
    const accepted =
      model && frame?._tag === "Running" ? ReadModel.projectAcceptedEvents(model, activePaths) : []

    const runningTimers =
      frame?.timers.flatMap((timer) =>
        timer.status === "Running" && timer.deadline !== undefined
          ? [
              {
                label: timerLabel(frame, timer),
                ref: timer.ref,
                deadline: timer.deadline,
                remaining: Math.max(0, timer.deadline - now),
              },
            ]
          : [],
      ) ?? []
    return {
      seq: frame?.seq ?? 0,
      status: frame?._tag ?? "Invalid",
      chartName: chart?.name ?? "",
      states: diagram.states,
      edges: diagram.edges,
      activePaths,
      acceptedEvents: accepted.map(({ tag }) => {
        const event = chart!.accepts.find((e) => eventName(e) === tag)!
        return { tag, fields: describe("prefix" in event ? event.schema : event).fields }
      }),
      ...(document && { document }),
      canPrepare: !!program?.migration && chart === program.chart && runningTimers.length > 0,
      now,
      hasTimers:
        !!frame &&
        (frame.program.mounts.some(
          ({ site }) => site.kind === "Timer" || (site.kind === "Provider" && !!site.source.expiration),
        ) ||
          runningTimers.length > 0),
      runningWork: frame ? runningWork(frame) : [],
      runningTimers,
      issues: findings,
      trace,
      facets: Object.fromEntries(activePaths.map((path, i) => [path, inspectorValue(frame?.states[i])])),
      ...(error && { error }),
    }
  }

  function snapshot(error?: string): SandboxSnapshot {
    const liveSeq = simulator?.snapshot.seq ?? 0
    const selectedSeq = selected ?? liveSeq
    const point = points.get(selectedSeq)
    const all = [...points.values()]
    const steps = all.map((p) => p.summary)
    const now = simulator ? virtualTime(simulator) : 0
    const pinned =
      point && selected !== undefined
        ? view(
            point.chart,
            point.entry.step!.snapshot,
            point.entry.to,
            steps.slice(Math.max(0, selectedSeq - 100), selectedSeq),
          )
        : null
    const branch =
      fork && point
        ? {
            ...view(
              point.chart,
              fork.run.snapshot,
              virtualTime(fork.run),
              history(fork.run, point.chart, fork.prior),
            ),
            baseSeq: fork.baseSeq,
          }
        : null
    const visible = fork ? [...fork.points.values()] : all.filter((p) => p.row.seq <= selectedSeq)
    return {
      ...view(
        chart,
        simulator?.snapshot,
        now,
        simulator && chart ? history(simulator, chart, prior) : [],
        error,
      ),
      checks,
      selectedSeq,
      liveSeq,
      instanceId: simulator?.snapshot.instanceId ?? "",
      steps,
      pinned,
      fork: branch,
      inspection: point
        ? inspect(
            visible.filter((p) => p.chart === point.chart),
            describeChart(point.chart).model,
            fork ? virtualTime(fork.run) : pinned ? point.entry.to : now,
          )
        : null,
    }
  }
  return (command: SandboxCommand): SandboxSnapshot => {
    try {
      if (
        (command.type === "advance" || command.type === "forkAdvance") &&
        (!Number.isFinite(command.milliseconds) || command.milliseconds < 0)
      )
        throw new Error("Enter a finite, non-negative number of milliseconds.")
      if (command.type === "load" || command.type === "reset") {
        simulator = chart = selected = fork = undefined
        points.clear()
        models.clear()
        prior = []
        checks = []
        if (command.type === "load") {
          input = command.input
          program = undefined
          program = evaluateProgram(command.javascript, command.instanceId)
        }
        if (!program) throw new Error("Run a chart before sending an event.")
        chart = program.chart
        settings = program.settings
        if (describeChart(chart).findings.length) return snapshot()
        checks = program.checks.map(({ check, name }) => describeCheck(check, name))
        simulator = boot(program, input)
        record(points, chart, simulator, simulator.trace)
      } else if (command.type === "witness") {
        const check = program?.checks[command.check]?.check
        const result = check && examine(check)
        const violation = result && Result.isSuccess(result) ? result.success.violations[0] : undefined
        if (!check || !violation) throw new Error("This check has no steps to show.")
        const { target } = check
        const name = program?.instanceId
        const options = {
          ...check.options,
          simulator: { ...check.options.simulator, ...(name && { name }) },
        }
        // Go once round a loop, so the timeline ends where it began to repeat.
        const steps = [...violation.trace, ...(violation.cycle ?? [])]
        const run = Effect.runSync(ModelCheck.replay(target, steps, options))
        chart = target
        settings = check.options.simulator
        simulator = run
        selected = fork = undefined
        points.clear()
        prior = []
        if (run.trace.length === steps.length + 1)
          for (const [i, step] of steps.entries())
            labels.set(run.trace[i + 1]!, ModelCheck.formatStep(step))
        record(points, chart, run, run.trace)
      } else if (command.type === "closeFork") {
        selected = fork = undefined
      } else if (command.type === "selectStep" || command.type === "forkAt") {
        const point = points.get(command.seq)
        if (!point) throw new Error("No committed step at #" + command.seq)
        selected = command.seq === simulator?.snapshot.seq ? undefined : command.seq
        fork = undefined
        if (command.type === "forkAt") {
          const base = new Map([...points].filter(([seq]) => seq <= command.seq))
          // Simulators are persistent values. A live fork includes any elapsed
          // time since the last commit. Historical forks use the pinned instant.
          const frame = point.entry.step!.snapshot
          const run =
            (command.seq === simulator?.snapshot.seq ? simulator : point.run) ??
            restore(
              point.chart,
              frame,
              point.entry.to,
              point.chart === program?.migration?.destination ? program.migration.settings : settings,
            )
          fork = {
            baseSeq: command.seq,
            run,
            points: base,
            prior: [...base.values()]
              .slice(0, base.size - run.trace.filter((e) => e.step?.committed).length)
              .map((p) => p.summary),
          }
        }
      } else if (
        command.type === "forkSend" ||
        command.type === "forkAdvance" ||
        command.type === "forkFireTimer"
      ) {
        if (!fork) throw new Error("Fork a committed step first.")
        const target = points.get(fork.baseSeq)!.chart
        const old = fork.run
        const next =
          command.type === "forkSend"
            ? send(target, old, { ...command, type: "send" })
            : command.type === "forkAdvance"
              ? advance(old, command.milliseconds)
              : complete(old, { type: "fireTimer", ref: command.ref })
        if (Result.isFailure(next)) return snapshot(next.failure.message)
        fork.run = next.success
        record(fork.points, target, fork.run, fork.run.trace.slice(old.trace.length))
      } else if (fork || selected !== undefined) {
        throw new Error("Return to live before changing this instance.")
      } else if (command.type === "prepare") {
        if (!simulator || !program?.migration || program.chart !== chart)
          throw new Error("No migration to prepare.")
        const { destination, prepare } = program.migration
        const decision = Effect.runSync(prepare(simulator, virtualTime(simulator)))
        const now = decision.meta.receivedAt
        const restored = restore(destination, decision.snapshot, now, program.migration.settings)

        const entry: Entry = {
          op: "Migration.prepare",
          outcome: "Step",
          from: now,
          to: now,
          step: decision,
        }
        prior = [...history(simulator, chart, prior), traceEntry(entry, decision.snapshot)]
        chart = destination
        simulator = restored
        record(points, chart, restored, [entry])
      } else {
        if (!simulator || !chart) throw new Error("Run the chart again to start a simulation.")
        const next =
          command.type === "send"
            ? send(chart, simulator, command)
            : command.type === "advance"
              ? advance(simulator, command.milliseconds)
              : "ref" in command
                ? complete(simulator, command)
                : undefined
        if (!next) throw new Error("Unknown simulation command.")
        if (Result.isFailure(next)) return snapshot(next.failure.message)
        const offset = simulator.trace.length
        simulator = next.success
        record(points, chart, simulator, simulator.trace.slice(offset))
      }
      return snapshot()
    } catch (cause) {
      if (command.type === "load" && cause instanceof Motive.Violation && Array.isArray(cause.context)) {
        const findings = cause.context.filter(
          (entry): entry is ReturnType<typeof issues>[number] =>
            entry &&
            typeof entry._tag === "string" &&
            typeof entry.path === "string" &&
            typeof entry.detail === "string",
        )
        if (findings.length) return { ...snapshot(), issues: findings }
      }
      return snapshot(cause instanceof Error ? cause.message : String(cause))
    }
  }
}

// Keep Vitest and SSR imports side-effect free. Harden only this dedicated
// worker, retaining the response channel privately before running any edits.
if (typeof document === "undefined" && "WorkerGlobalScope" in globalThis && globalThis.origin === "null") {
  const run = createSandboxSession()
  for (const name of blocked) {
    const lock = { get: () => deny(name), configurable: false }
    let owner: object | null = globalThis
    while (owner) {
      if (Object.getOwnPropertyDescriptor(owner, name)?.configurable)
        Object.defineProperty(owner, name, lock)
      owner = Object.getPrototypeOf(owner)
    }
    if (!Object.hasOwn(globalThis, name)) Object.defineProperty(globalThis, name, lock)
  }
  globalThis.onmessage = ({ ports }: MessageEvent<unknown>) => {
    const port = ports[0]
    if (!port) return
    globalThis.onmessage = null
    const reply = port.postMessage.bind(port)
    port.onmessage = ({ data }: MessageEvent<SandboxCommand>) => reply(run(data))
  }
}
