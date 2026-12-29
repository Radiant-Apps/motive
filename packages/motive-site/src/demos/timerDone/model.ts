import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"

export const interval = 1000
const counter = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
export const Timeout = Timer.relative("Timeout")
const sessionFields = { waitingEntries: counter }
const countEntry = ({ target }: { readonly target: { readonly waitingEntries: number } }) => ({
  waitingEntries: target.waitingEntries + 1,
})

// JSON.stringify omits properties with undefined values.
function formatDoneEvent(event: { readonly value: void }) {
  const pairs = Object.entries(event).map(([key, value]) => key + ": " + String(value))
  return "{ " + pairs.join(", ") + " }"
}

interface Firing {
  readonly event: { readonly value: void }
  readonly meta: { readonly receivedAt: number }
}

function capture({ event, meta }: Firing) {
  return { eventShape: formatDoneEvent(event), firedAt: meta.receivedAt }
}

function recordBeat({ event, meta, target }: Firing & { readonly target: { readonly beats: number } }) {
  return { beats: target.beats + 1, lastEvent: formatDoneEvent(event), lastBeatAt: meta.receivedAt }
}

function transition() {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Compound<Session>()("Session", sessionFields) {
    static states = States.make(() => [Waiting, Expired])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, entry, on }) => [
      arm(Timeout),
      entry().update(Session, countEntry),
      on(Timeout.Done, Expired, capture),
    ])
  }
  class Expired extends State.Atomic<Expired>()("Expired", {
    eventShape: Schema.String,
    firedAt: Schema.Int,
  }) {}
  return { chart: Statechart.make(Session), Session, Expired }
}

function silent() {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Compound<Session>()("Session", sessionFields) {
    static states = States.make(() => [Waiting])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, entry, on }) => [
      arm(Timeout),
      entry().update(Session, countEntry),
      on(Timeout.Done),
    ])
  }
  return { chart: Statechart.make(Session), Session }
}

function heartbeat() {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Compound<Session>()("Session", sessionFields) {
    static states = States.make(() => [Waiting])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting", {
    beats: counter,
    lastEvent: Schema.NullOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(null))),
    lastBeatAt: Schema.NullOr(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed(null))),
  }) {
    static rules = rules(this, ({ arm, entry, on }) => [
      arm(Timeout),
      entry().update(Session, countEntry),
      on(Timeout.Done).update(Waiting, recordBeat).restart(Timeout),
    ])
  }
  return { chart: Statechart.make(Session), Session, Waiting }
}

const machines = { transition: transition(), silent: silent(), heartbeat: heartbeat() }
export const modes = ["transition", "silent", "heartbeat"] as const
export type Mode = (typeof modes)[number]
export const charts: Record<Mode, Statechart.AnyStatechart> = {
  transition: machines.transition.chart,
  silent: machines.silent.chart,
  heartbeat: machines.heartbeat.chart,
}
function boot(mode: Mode) {
  return Effect.runSync(Simulator.make(charts[mode], { timers: { Timeout: interval } }))
}
type Run = ReturnType<typeof boot>
type Runs = Readonly<Record<Mode, Run>>

export function startTimerDone(): Runs {
  return { transition: boot("transition"), silent: boot("silent"), heartbeat: boot("heartbeat") }
}

// Noop and Stale have no committed snapshot. Find the last *different*
// occurrence, retaining the engine's opaque ref for an actual redelivery.
function retired(run: Run) {
  const live = run.snapshot.timers[0]
  return run.trace.findLast(({ step }) => {
    const timer = step?.snapshot.timers[0]
    return timer && timer.ref !== live?.ref
  })?.step?.snapshot.timers[0]
}

export function stepTimerDone(runs: Runs, mode: Mode, command: "Advance" | "Replay" | "Reset"): Runs {
  const run = runs[mode]
  switch (command) {
    case "Reset":
      return { ...runs, [mode]: boot(mode) }
    case "Advance":
      return { ...runs, [mode]: Result.getOrThrow(run.advance(interval)) }
    case "Replay": {
      const prior = retired(run)
      if (!prior) return runs
      return { ...runs, [mode]: Result.getOrThrow(run.fireTimer(Timeout, { ref: prior.ref })) }
    }
  }
}

export function describeTimerDone(run: Run, mode: Mode) {
  const { snapshot, trace } = run
  const session = Option.getOrThrow(snapshot.at(machines[mode].Session))
  const expired =
    mode === "transition" ? Option.getOrUndefined(snapshot.at(machines.transition.Expired)) : undefined
  const waiting =
    mode === "heartbeat" ? Option.getOrThrow(snapshot.at(machines.heartbeat.Waiting)) : undefined
  // A bare handler has no callback. Its firing time is still in the trace.
  const spentAt =
    mode === "silent" ? trace.findLast((row) => row.op === "advance" && row.step)?.to : undefined
  const last = trace.at(-1)!
  return {
    path: [snapshot.chartName, ...snapshot.configuration.slice(1)].join(" → "),
    waitingEntries: session.waitingEntries,
    beats: waiting?.beats,
    firedAt: expired?.firedAt ?? waiting?.lastBeatAt ?? spentAt,
    event: expired?.eventShape ?? waiting?.lastEvent,
    clock: DateTime.toEpochMillis(run.now),
    seq: snapshot.seq,
    live: snapshot.timers[0],
    retired: retired(run),
    last,
  }
}
