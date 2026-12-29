import {
  type Frame,
  Query,
  Simulator,
  Statechart,
  StatechartEngine,
  View,
  Violation,
} from "@radiantops/motive"
import { Effect, Exit, Layer, Result, Schema, Scope } from "effect"
import { Close, Probe, Receiver, ReceiverChart, Return } from "./receiver.js"

export const phases = ["Listening", "Routed", "Closed"] as const
const phase = ReceiverChart.select(
  Query.gen(function* () {
    return (yield* Query.substate(Receiver))._tag
  }),
)
const surface = View.make(ReceiverChart)
  .withView("phase", phase, { schema: Schema.Literals(phases), error: Schema.Never })
  .withSend([Probe, Return, Close])
const live = ReceiverChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
const connect = Effect.gen(function* () {
  const engine = yield* StatechartEngine.StatechartEngine
  const client = (yield* ReceiverChart.client)(Statechart.id("client"))
  yield* client.start()
  yield* engine.start(ReceiverChart.name, "view")
  return { engine, client, view: View.bind(surface, engine, "view") }
})

function open() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  return {
    ...Effect.runSync(Effect.provide(connect, context)),
    close: () => Effect.runSync(Scope.close(scope, Exit.void)),
  }
}

export const commands = ["Probe", "Return", "Close", "Bad", "InternalAudit", "Bogus"] as const
export type Command = (typeof commands)[number]
type Fields = { local: boolean; fallback: boolean }
type Tone = "ok" | "warn" | "error" | "muted" | "active"
export interface Reading {
  label: string
  detail: string
  tone: Tone
}
export interface Response extends Reading {
  channel: string
}
type Step = NonNullable<Simulator.TraceEntry["step"]>

function path(frame: Frame) {
  const { nodes } = frame.program
  const leaf = nodes[frame.active.at(-1)!]!
  return leaf.ancestors.map((index) => nodes[index]!)
}

// This chart has one leaf and at most one rule per state for each address.
// The trace records winners, not guard evaluations. Reconstruct the walk from
// the pre-send dispatch tables without running a guard a second time.
function walk(frame: Frame, address: string, fields: Fields, step?: Step): Reading[] {
  const winner = step?.trace?.[0]?.winners[0]
  let stopped = false
  const rows = path(frame).map((node): Reading => {
    const edge = node.dispatch["e:" + address]?.[0]
    if (!edge)
      return { label: node.tag, detail: stopped ? "Walk stopped" : "No rule for " + address, tone: "muted" }
    const target = edge.targets.map((i) => frame.program.nodes[i]!.tag).join(", ")
    const guard = node.tag === "Listening" ? "local" : "fallback"
    const rule = "on(" + address + (target ? ", " + target : "") + ")"
    const test = edge.guards.length ? guard + " = " + fields[guard] : ""
    const label = node.tag + " · " + rule
    if (!step) return { label, detail: test, tone: "active" }
    if (stopped) return { label, detail: test + " · Preempted, guard skipped", tone: "muted" }
    stopped = winner?.source === node.index && winner.position === edge.position
    if (!stopped) return { label, detail: test + " · Declined", tone: "warn" }
    const move = !target
      ? "targetless"
      : target === frame.configuration.at(-1)
        ? "re-enter " + target
        : frame.configuration.at(-1) + " → " + target
    return { label, detail: (test ? test + " · " : "") + "Selected (" + move + ")", tone: "ok" }
  })
  for (const micro of step?.trace?.slice(1) ?? []) {
    for (const { source } of micro.winners)
      rows.push({
        label: "Microstep " + micro.index + " · " + micro.trigger.slice(2),
        detail: "Raised and handled by " + frame.program.nodes[source]!.tag + " in the same commit",
        tone: "ok",
      })
  }
  return rows
}

function response<A extends { _tag: string; position?: { seq: number } }, E extends { _tag: string }>(
  send: Effect.Effect<A, E>,
): Response {
  const result = Effect.runSync(Effect.result(send))
  if (Result.isSuccess(result)) {
    const { _tag, position } = result.success
    return {
      channel: "Effect.succeed",
      label: _tag,
      detail: position ? "position.seq = " + position.seq : "",
      tone: position ? "ok" : "warn",
    }
  }
  const e = result.failure
  const detail =
    "status" in e
      ? 'status: "' + String(e.status) + '"'
      : "address" in e
        ? String(e.address) + ("field" in e ? ' · field: "' + String(e.field) + '"' : "")
        : ""
  return { channel: "Effect.fail", label: e._tag, detail, tone: "error" }
}

function dispatch(handles: ReturnType<typeof open>, command: Command, fields: Fields & { note: string }) {
  const { client, view, engine } = handles
  switch (command) {
    case "InternalAudit":
    case "Bogus": {
      // Neither typed handle has a method for this address.
      const raw = (id: string) =>
        response(
          engine
            .send(ReceiverChart.name, id, { _tag: command })
            .pipe(Effect.map((ack) => ({ _tag: ack.outcome }))),
        )
      return { client: raw("client"), view: raw("view"), raw: true }
    }
    case "Return":
      return { client: response(client.send.Return()), view: response(view.send.Return()) }
    case "Close":
      return { client: response(client.send.Close()), view: response(view.send.Close()) }
    default:
      return { client: response(client.send.Probe(fields)), view: response(view.send.Probe(fields)) }
  }
}

const start = () => Effect.runSync(Simulator.make(ReceiverChart, { name: "sim" }))
export function gauntlet() {
  let sim = start()
  // SSR and untouched panels only need the compiled initial snapshot.
  let handles: ReturnType<typeof open> | undefined
  const close = () => {
    handles?.close()
    handles = undefined
  }
  function send(command: Command, guards: Fields) {
    const before = sim.snapshot
    const fields = { ...guards, note: command === "Bad" ? "" : "ok" }
    const address = command === "Bad" ? "Probe" : command
    const result =
      address === "InternalAudit" || address === "Bogus"
        ? // @ts-expect-error Deliberately exercise untyped Simulator ingress for non-public tags.
          sim.send({ _tag: address })
        : sim.send(address === "Probe" ? { _tag: address, ...fields } : { _tag: address })
    const replies = dispatch((handles ??= open()), command, fields)
    let stage: "admission" | "selection"
    let simulator: Response
    let rows: Reading[]
    if (Result.isFailure(result)) {
      stage = "admission"
      const error = result.failure
      simulator = {
        channel: "Result.fail",
        label: error._tag,
        detail: error instanceof Violation ? error.detail : error.message,
        tone: "error",
      }
      rows = [
        {
          label: replies.raw ? "Gate 1 · Vocabulary" : "Gate 2 · Schema",
          detail: replies.client.label + " · " + replies.client.detail,
          tone: "error",
        },
        { label: "Candidate walk", detail: "Skipped before rule selection", tone: "muted" },
      ]
    } else {
      sim = result.success
      const entry = sim.trace.at(-1)!
      const step = entry.step!
      const terminal = entry.outcome === "AlreadyTerminal"
      stage = terminal ? "admission" : "selection"
      simulator = {
        channel: "Result.succeed",
        label: entry.outcome,
        detail: terminal ? "committed: " + step.committed : step.outcome + " · seq = " + sim.snapshot.seq,
        tone: terminal ? "error" : step.committed ? "ok" : "warn",
      }
      rows = terminal
        ? [
            { label: "Vocabulary and schema", detail: "Passed", tone: "ok" },
            {
              label: "Gate 5 · Lifecycle",
              detail: "Terminal (" + before._tag + ") · rule selection skipped",
              tone: "error",
            },
          ]
        : walk(before, address, fields, step)
    }
    return { ...replies, simulator, rows, address, stage, from: before.seq, to: sim.snapshot.seq }
  }
  return {
    send,
    close,
    snapshot: () => sim.snapshot,
    preview: (fields: Fields) => walk(sim.snapshot, "Probe", fields),
  }
}
