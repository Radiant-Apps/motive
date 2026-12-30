import {
  HistoryDefault,
  Query,
  Selection,
  Simulator,
  State,
  Statechart,
  States,
  Violation,
} from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import * as inside from "../../lessons/wave2a/charts/call-inside.js"
import * as beside from "./beside.js"

const maybeConnected = inside.CallChart.at(inside.Call).select(
  Query.option(Query.compound(inside.Connected)),
)
const outsideView = beside.CallChart.at(beside.Call).select(Query.option(Query.compound(beside.Connected)))
const timers = { Keepalive: 30_000 }
const event = Schema.decodeUnknownSync(inside.CallEvent)

function start() {
  return {
    inside: Effect.runSync(Simulator.make(inside.CallChart, { timers })),
    beside: Effect.runSync(Simulator.make(beside.CallChart, { timers })),
  }
}

type Calls = ReturnType<typeof start>
export function dispatch(calls: Calls, command: string): Calls {
  if (command === "Reset") return start()
  if (command === "Jump") return staged
  if (command === "Advance")
    return {
      inside: Result.getOrThrow(calls.inside.advance(30_000)),
      beside: Result.getOrThrow(calls.beside.advance(30_000)),
    }
  const input = event({ _tag: command })
  return {
    inside: Result.getOrThrow(calls.inside.send(input)),
    beside: Result.getOrThrow(calls.beside.send(input)),
  }
}

export const staged = dispatch(dispatch(start(), "Connect"), "DropNetwork")
export type Placement = keyof Calls
export function inspect(calls: Calls, placement: Placement) {
  const { snapshot, trace, now } = calls[placement]
  const connected =
    placement === "inside"
      ? Option.getOrUndefined(calls.inside.snapshot.at(inside.Connected))
      : Option.getOrUndefined(calls.beside.snapshot.at(beside.Connected))
  const view =
    placement === "inside"
      ? Option.getOrThrow(Selection.option(maybeConnected, calls.inside.snapshot))
      : Option.getOrThrow(Selection.option(outsideView, calls.beside.snapshot))
  const timer = snapshot.timers[0]
  const row = trace.at(-1)!
  const { nodes } = snapshot.program
  const tag = (i: number) => nodes[i]!.tag
  const active = snapshot.active.map(tag).reverse()
  // These calls have one active branch and no guards. Lookup visits the
  // previous leaf's ancestors only as far as the actual winning source.
  const prior = trace.findLast((entry, i) => i < trace.length - 1 && entry.step)?.step?.snapshot
  const winner = row.step?.trace?.[0]?.winners[0]
  const edge =
    winner &&
    Object.values(nodes[winner.source]!.dispatch)
      .flat()
      .find((e) => e.position === winner.position)
  const walk = prior && row.step ? prior.active.map(tag).reverse() : []
  const owner = winner && tag(winner.source)
  const trigger =
    row.op === "send"
      ? event(row.event)._tag
      : row.op === "advance" && row.step
        ? "Keepalive.Done"
        : undefined
  const cancelled =
    !timer && trace.some((entry) => entry.step?.plan.some((intent) => intent._tag === "Stop"))
  return {
    active,
    advanced: row.op === "advance",
    previous: trace.at(-2)?.op === "send" ? event(trace.at(-2)!.event)._tag : undefined,
    owner,
    trigger,
    cancelled,
    walk: owner ? walk.slice(0, walk.indexOf(owner) + 1) : walk,
    target: edge?.targets.map(tag).join(", "),
    outcome: row.step?.outcome,
    configuration: snapshot.configuration,
    bitrate: connected?.bitrate,
    remaining:
      timer?.deadline === undefined ? undefined : (timer.deadline - DateTime.toEpochMillis(now)) / 1000,
    query: Option.getOrUndefined(view),
    restarted: row.op === "advance" && timer && timer.ref !== prior?.timers[0]?.ref,
  }
}

export const targets = ["None", "Muted", "Connected", "LastCall"] as const
export type Initial = (typeof targets)[number]
export function enter(connectedFirst: boolean, mutedFirst: boolean, initial: Initial) {
  const options =
    initial === "None" ? undefined : { initial: () => ({ Muted, Connected, LastCall })[initial] }
  class Call extends State.Compound<Call>()("Call") {
    static states = connectedFirst
      ? States.make(() => [Connected, Idle], options)
      : States.make(() => [Idle, Connected], options)
  }
  class Idle extends State.Atomic<Idle>()("Idle") {}
  class Connected extends State.Compound<Connected>()("Connected") {
    // Put the bookmark deep enough that only its kind disqualifies it.
    static states =
      initial === "LastCall"
        ? mutedFirst
          ? States.make(() => [Muted, Live, LastCall])
          : States.make(() => [Live, Muted, LastCall])
        : mutedFirst
          ? States.make(() => [Muted, Live])
          : States.make(() => [Live, Muted])
  }
  class Live extends State.Atomic<Live>()("Live") {}
  class Muted extends State.Atomic<Muted>()("Muted") {}
  class LastCall extends State.DeepHistory()("LastCall") {
    static default = HistoryDefault.make(this, () => Live)
  }
  const names = { Idle, Connected, Live, Muted, LastCall }
  const tuple = (refs: readonly State.Ref[]) =>
    "[" + refs.map((ref) => Object.entries(names).find(([, state]) => state === ref)![0]).join(", ") + "]"
  const call = tuple(Call.states.build())
  const connected = tuple(Connected.states.build())
  try {
    // @ts-expect-error InvalidStateTopology: let assembly check the two invalid choices.
    const chart = Statechart.make(Call)
    const { snapshot, trace } = Effect.runSync(Simulator.make(chart))
    const entries = trace[0]!.step!.trace![0]!.entries.map((i) => snapshot.program.nodes[i]!.tag)
    return { call, connected, entries, configuration: snapshot.configuration }
  } catch (error) {
    if (!(error instanceof Violation) || error._tag !== "InitialMustBeDeepDescendant") throw error
    return { call, connected, error }
  }
}
