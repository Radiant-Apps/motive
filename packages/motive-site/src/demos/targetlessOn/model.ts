import { Rules, State, Statechart, States } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import * as silent from "../../lessons/wave2b/charts/targetlessOn01.js"
import * as listening from "../../lessons/wave2b/charts/targetlessOn02.js"
import { refEnd, send, start, type Run } from "../../lessons/wave2b/trials.js"
import { sources } from "../../lessons/wave2b/sources.js"

const { Disconnected, Heartbeat, Idle, Keepalive, StartStream, Streaming } = listening
const counter = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))

export const modes = ["bare", "update", "restart"] as const
export type Mode = (typeof modes)[number]
export const variants = ["silent", ...modes, "self", "reenter"] as const
export type Variant = (typeof variants)[number]

function variant(kind: Exclude<Variant, "silent" | "bare">) {
  const rules = Rules.of<typeof Connection>()
  class Connection extends State.Compound<Connection>()("Connection", {
    entries: counter,
    heartbeats: counter,
  }) {
    static states = States.make(() => [Connected, Disconnected])
  }
  class Connected extends State.Compound<Connected>()("Connected") {
    static states = States.make(() => [Idle, Streaming])
    static rules = rules(this, ({ arm, entry, on }) => [
      entry().update(Connection, ({ target }) => ({ entries: target.entries + 1 })),
      arm(Keepalive),
      on(Keepalive.Done),
      kind === "update"
        ? on(Heartbeat).update(Connection, ({ target }) => ({ heartbeats: target.heartbeats + 1 }))
        : kind === "restart"
          ? on(Heartbeat).restart(Keepalive)
          : kind === "self"
            ? on(Heartbeat, Connected)
            : on(Heartbeat, Connected).reenter(),
    ])
  }
  const ConnectionChart = Statechart.make(Connection, { accepts: [Heartbeat, StartStream] })
  return { Connection, ConnectionChart, Heartbeat, StartStream }
}

export const rulesShown = {
  silent: "None",
  bare: "on(Heartbeat)",
  update: "on(Heartbeat).update(Connection, ({ target }) => ({ heartbeats: target.heartbeats + 1 }))",
  restart: "on(Heartbeat).restart(Keepalive)",
  self: "on(Heartbeat, Connected)",
  reenter: "on(Heartbeat, Connected).reenter()",
}

export function program(kind: Variant) {
  if (kind === "silent") return sources.targetlessOn01
  if (kind === "bare") return sources.targetlessOn02
  return sources.targetlessOn02
    .replace("    on(Heartbeat),", "    " + rulesShown[kind] + ",")
    .replace(
      "  entries:",
      "  heartbeats: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),\n  entries:",
    )
}

export function source(kind: Variant, full: boolean) {
  const text = program(kind)
  const code = full
    ? text
    : kind === "silent"
      ? text
          .slice(text.indexOf("export class Disconnected"), text.indexOf("export const ConnectionChart"))
          .trimEnd()
      : text.slice(text.indexOf("export class Connected"), text.indexOf("export class Idle")).trimEnd()
  const line = code.split("\n").findIndex((s) => s.includes("on(Heartbeat")) + 1
  return { code, highlightLines: [{ startLine: line, endLine: line, label: "Heartbeat" }] }
}

type Command = "Heartbeat" | "StartStream" | "advance"

function lane(kind: Variant) {
  const model = kind === "silent" ? silent : kind === "bare" ? listening : variant(kind)
  const initial = start(model.ConnectionChart, { Keepalive: "1 minute" })
  const streaming = send(initial, model.StartStream.make({}))
  let run = Result.getOrThrow(streaming.advance("20 seconds"))
  let previous = run.snapshot
  let event: string | undefined
  let last: Run | undefined
  const data = (s: Run["snapshot"]) => Option.getOrThrow(s.at(model.Connection))
  return {
    kind,
    dispatch(command: Command) {
      if (command === "StartStream" && !run.snapshot.configuration.includes("Connected.Idle")) return
      const before = run.snapshot
      run =
        command === "advance"
          ? Result.getOrThrow(run.advance("20 seconds"))
          : send(run, model[command].make({}))
      if (!run.trace.at(-1)?.step) return
      previous = before
      last = run
      event = command === "advance" ? "Keepalive.Done" : command
    },
    read() {
      const { snapshot } = run
      const step = last?.trace.at(-1)?.step
      const path = snapshot.configuration.at(-1)!
      const state = data(snapshot)
      const timer = snapshot.timers[0]
      const now = DateTime.toEpochMillis(run.now)
      const tags = (phase: "entries" | "exits") =>
        step?.trace?.flatMap((micro) => micro[phase].map((i) => snapshot.program.nodes[i]!.tag)) ?? []
      return {
        kind,
        event,
        now,
        outcome: step?.outcome,
        before: previous.seq,
        seq: snapshot.seq,
        path,
        moved: previous.configuration.at(-1) !== path,
        exits: tags("exits"),
        enters: tags("entries"),
        entries: state.entries,
        entered: state.entries !== data(previous).entries,
        heartbeats: "heartbeats" in state ? state.heartbeats : undefined,
        ref: timer && refEnd(timer.ref),
        lifetime: !timer
          ? "Spent"
          : timer.ref === initial.snapshot.timers[0]!.ref
            ? "Original"
            : "Replaced",
        deadline: timer?.deadline,
        remaining: timer ? timer.deadline! - now : 0,
      }
    },
  }
}

export type Evidence = ReturnType<ReturnType<typeof lane>["read"]>

export function startBench() {
  // Run the three targetless alternatives against identical inputs, so switching
  // rules compares the same sends even after a deadline has passed.
  const runs = variants.map(lane)
  return {
    dispatch(command: Command) {
      for (const run of runs) run.dispatch(command)
    },
    read(mode: Mode) {
      return runs
        .filter(({ kind }) => kind === mode || kind === "silent" || kind === "self" || kind === "reenter")
        .map((run) => run.read())
    },
  }
}

export type Local = "none" | "bare" | "guarded"

export function startProbe(local: Local, absorbing: boolean, fallback: boolean) {
  const rules = Rules.of<typeof Connection>()
  class Connection extends State.Compound<Connection>()("Connection", { parentHandled: counter }) {
    static states = States.make(() => [Connected, Disconnected])
  }
  class Connected extends State.Compound<Connected>()("Connected") {
    static states = States.make(() => [Streaming])
    static rules = fallback
      ? rules(this, ({ on }) => [
          on(Heartbeat).update(Connection, ({ target }) => ({ parentHandled: target.parentHandled + 1 })),
        ])
      : undefined
  }
  class Streaming extends State.Atomic<Streaming>()("Streaming", {
    absorbing: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(absorbing))),
  }) {
    static rules =
      local === "none"
        ? undefined
        : rules(this, ({ on }) => [
            local === "bare" ? on(Heartbeat) : on(Heartbeat).when(({ state }) => state.absorbing),
          ])
  }
  const chart = Statechart.make(Connection, { accepts: [Heartbeat] })
  let run = start(chart)
  return {
    local,
    absorbing: Option.getOrThrow(run.snapshot.at(Streaming)).absorbing,
    fallback,
    send() {
      run = send(run, Heartbeat.make({}))
    },
    read() {
      const { snapshot, trace } = run
      const row = trace.at(-1)!
      const step = row.op === "send" ? row.step : undefined
      const winner = step?.trace?.[0]?.winners[0]
      return {
        owner: winner && snapshot.program.nodes[winner.source]!.tag,
        outcome: step?.outcome,
        seq: snapshot.seq,
        count: Option.getOrThrow(snapshot.at(Connection)).parentHandled,
      }
    },
  }
}
