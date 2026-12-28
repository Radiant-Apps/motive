import {
  Namespace,
  Simulator,
  State,
  Statechart,
  States,
  Violation,
  check,
  type SnapshotOf,
} from "@radiantops/motive"
import { DateTime, Effect, Option, Result } from "effect"
import { createDescent, type Descent } from "./descent.js"
import { magazine } from "./layout.js"
import {
  Board,
  Bounded,
  BoundedQueue,
  Detent,
  Eject,
  Escapement,
  Fifo,
  FifoQueue,
  Flip,
  GateA,
  GateB,
  HalfReady,
  Lift,
  Load,
  MarbleMachineChart,
  Passed,
  Queue,
  Rejected,
  Released,
  Rocker,
  RouteA,
  Seated,
  Snap,
  StrictPriority,
  StrictQueue,
  Turn,
  WeightedQueue,
  ticketKey,
} from "./marbleMachine.js"

export type LaneName = "L1" | "L2" | "L3" | "L4"
export type PolicyName = "Fifo" | "StrictPriority" | "Bounded" | "WeightedFair"
export type LiftPhase = "Idle" | "Lifting" | "Discharging" | "Returning"
export type Command =
  | { readonly _tag: "Flip" | "Turn" | "Detent" | "Eject" }
  | { readonly _tag: "Passed" | "GateA/Load" | "GateB/Load" | "Lift/Board"; readonly ball: number }
  | { readonly _tag: "Queue"; readonly ball: number; readonly lane: LaneName }
  | { readonly _tag: "Snap"; readonly tag: string }

/** One line of Motive's trace, reduced to what the machine and the readout need. */
export interface Commit {
  readonly id: number
  readonly at: number
  readonly seq: number
  readonly trigger: string
  readonly outcome: Simulator.TraceEntry["outcome"]
  readonly entered: readonly string[]
  readonly exited: readonly string[]
}

/** A plain projection of the committed snapshot. Every actuator reads this and nothing else. */
export interface MachineState {
  readonly seq: number
  readonly configuration: readonly string[]
  readonly route: "A" | "B"
  readonly gates: { readonly A: number | null; readonly B: number | null }
  readonly rocker: "Idle" | "HalfReady" | "Released"
  readonly policy: PolicyName
  readonly queue: ReadonlyArray<{ readonly ball: number; readonly lane: LaneName }>
  readonly beats: number
  /** Permits the outlet offers: none while the dial turns, then one. */
  readonly outlet: number
  /** The ball Motive's scheduler has granted the one outlet permit. */
  readonly holder: number | null
  readonly lift: {
    readonly phase: LiftPhase
    readonly waiting: readonly number[]
    readonly treads: ReadonlyArray<number | null>
  }
  readonly socket:
    | { readonly state: "Open" }
    | { readonly state: "Seated"; readonly tag: string }
    | { readonly state: "Rejected"; readonly tag: string; readonly law: string }
}

export interface Controller {
  readonly now: () => number
  readonly state: () => MachineState
  readonly commits: () => readonly Commit[]
  readonly send: (command: Command) => Commit
  /** The recursive chart behind the nested well. */
  readonly descent: Descent
  /** Complete the permit holder's Meter activity. */
  readonly release: (ball: number) => Commit
  readonly advance: (ms: number) => void
  readonly ticking: () => boolean
  /** Fork the running chart and let its scheduler name the next balls. */
  readonly forecast: () => readonly number[]
}

export const strokeMs = { Stroke: 820, Settle: 260, Lower: 360, RockerReturn: 860 }
const lanes = ["L1", "L2", "L3", "L4"] as const
export const laneName = (lane: number): LaneName => lanes[lane - 1] ?? "L1"

/** Mount a candidate beside the gates and their rocker, and return Motive's verdict, if it has one. */
export function lawFor(tag: string): string | null {
  class Bay extends State.Parallel<Bay>()("Bay") {
    static states = States.make(() => [GateA, GateB, Rocker, Candidate])
  }
  class Candidate extends State.Atomic<Candidate>()(tag as "Candidate") {}
  try {
    check(Statechart.make(Bay, { accepts: [GateA.events.Load, GateB.events.Load] }))
    return null
  } catch (error) {
    if (error instanceof Violation) return error._tag
    throw error
  }
}

type Run = Simulator.Simulator<typeof MarbleMachineChart>
type Snapshot = SnapshotOf<typeof MarbleMachineChart>

const queueOf = (snapshot: Snapshot) => Option.getOrThrow(snapshot.at(Escapement)).queue
function holderOf(snapshot: Snapshot) {
  for (const provider of Object.values(snapshot.facets.providers))
    for (const entry of provider.ledger.entries)
      if (entry.status === "Granted")
        return queueOf(snapshot).find(({ ticket }) => ticketKey(ticket) === entry.key)?.ball ?? null
  return null
}

function project(snapshot: Snapshot): MachineState {
  const active = <S extends Parameters<Snapshot["at"]>[0]>(state: S) => Option.isSome(snapshot.at(state))
  const { queue, beats, outlet } = Option.getOrThrow(snapshot.at(Escapement))
  const { waiting, treads } = Option.getOrThrow(snapshot.at(Lift))
  const loaded = (gate: typeof GateA.Loaded | typeof GateB.Loaded) =>
    Option.match(snapshot.at(gate), { onNone: () => null, onSome: ({ ball }) => ball })
  const seated = snapshot.at(Seated)
  const rejected = snapshot.at(Rejected)
  return {
    seq: snapshot.seq,
    configuration: snapshot.configuration,
    route: active(RouteA) ? "A" : "B",
    gates: { A: loaded(GateA.Loaded), B: loaded(GateB.Loaded) },
    rocker: active(Released) ? "Released" : active(HalfReady) ? "HalfReady" : "Idle",
    policy: active(Fifo)
      ? "Fifo"
      : active(StrictPriority)
        ? "StrictPriority"
        : active(Bounded)
          ? "Bounded"
          : "WeightedFair",
    queue,
    beats,
    outlet,
    holder: holderOf(snapshot),
    lift: {
      phase: active(Lift.Lifting)
        ? "Lifting"
        : active(Lift.Discharging)
          ? "Discharging"
          : active(Lift.Returning)
            ? "Returning"
            : "Idle",
      waiting,
      treads,
    },
    socket: Option.isSome(seated)
      ? { state: "Seated", tag: seated.value.tag }
      : Option.isSome(rejected)
        ? { state: "Rejected", tag: rejected.value.tag, law: rejected.value.law }
        : { state: "Open" },
  }
}

function complete(run: Run, policy: PolicyName, ball: number) {
  const waiting = queueOf(run.snapshot).find((item) => item.ball === ball)
  if (!waiting) throw new Error(`Ball ${ball} is not waiting for the outlet`)
  const key = { key: ticketKey(waiting.ticket) }
  switch (policy) {
    case "Fifo":
      return run.resolve(FifoQueue, undefined, key)
    case "StrictPriority":
      return run.resolve(StrictQueue, undefined, key)
    case "Bounded":
      return run.resolve(BoundedQueue, undefined, key)
    case "WeightedFair":
      return run.resolve(WeightedQueue, undefined, key)
  }
}

function deliver(run: Run, command: Command) {
  switch (command._tag) {
    case "Flip":
      return run.send(Flip.make({}))
    case "Turn":
      return run.send(Turn.make({}))
    case "Detent":
      return run.send(Detent.make({}))
    case "Eject":
      return run.send(Eject.make({}))
    case "Passed":
      return run.send(Passed.make({ ball: command.ball }))
    case "Queue":
      return run.send(Queue.make({ ball: command.ball, lane: command.lane }))
    case "Snap":
      return run.send(Snap.make({ tag: command.tag, law: lawFor(command.tag) }))
    case "GateA/Load":
      return run.send(Namespace.prepare(GateA.events.Load, Load.make({ ball: command.ball })))
    case "GateB/Load":
      return run.send(Namespace.prepare(GateB.events.Load, Load.make({ ball: command.ball })))
    case "Lift/Board":
      return run.send(Namespace.prepare(Lift.events.Board, Board.make({ ball: command.ball })))
  }
}

/** The machine's controller is the chart itself, run on a clock the renderer advances. */
export function createController(): Controller {
  const input = { magazine: magazine.map(({ ball, lane }) => ({ ball, lane: laneName(lane) })) }
  let run: Run = Effect.runSync(Simulator.make(MarbleMachineChart, { input, timers: strokeMs }))
  const descent = createDescent()
  let state = project(run.snapshot)
  let now = 0
  let id = 0
  const log: Commit[] = []

  function adopt(next: Run, trigger: string): Commit {
    const before = state
    const entry = next.trace.at(-1)
    // The first new row answers the command. Later rows are its settled follow-ups.
    const answer = next.trace[run.trace.length] ?? entry
    run = next
    if (run.snapshot.seq !== before.seq) state = project(run.snapshot)
    const was = new Set(before.configuration)
    const is = new Set(state.configuration)
    const commit: Commit = {
      id: ++id,
      at: now,
      seq: state.seq,
      trigger,
      outcome: answer?.outcome ?? "Noop",
      entered: state.configuration.filter((path) => !was.has(path)),
      exited: before.configuration.filter((path) => !is.has(path)),
    }
    log.push(commit)
    if (log.length > 64) log.splice(0, log.length - 64)
    // A long session keeps its snapshot and drops the diary behind it.
    if (run.trace.length > 600 && !running())
      run = Effect.runSync(
        Simulator.fromSnapshot(MarbleMachineChart, run.snapshot, {
          startAt: DateTime.makeUnsafe(now),
          timers: strokeMs,
        }),
      )
    return commit
  }
  const deadlines = () =>
    run.snapshot.timers.flatMap((timer) =>
      timer.status === "Running" && timer.deadline !== undefined ? [timer.deadline] : [],
    )
  const running = () => deadlines().length > 0
  function catchUp() {
    if (DateTime.toEpochMillis(run.now) < now)
      run = Result.getOrThrow(run.advanceTo(DateTime.makeUnsafe(now)))
  }
  function forecast() {
    const order: number[] = []
    let fork = state.outlet ? run : Result.getOrThrow(run.send(Detent.make({})))
    for (let i = 0; i < 6; i++) {
      const ball = holderOf(fork.snapshot)
      if (ball === null) break
      order.push(ball)
      fork = Result.getOrThrow(complete(fork, state.policy, ball))
    }
    return order
  }

  return {
    now: () => now,
    state: () => state,
    commits: () => log,
    ticking: running,
    descent,
    forecast,
    send(command) {
      catchUp()
      return adopt(Result.getOrThrow(deliver(run, command)), command._tag)
    },
    release(ball) {
      catchUp()
      return adopt(Result.getOrThrow(complete(run, state.policy, ball)), "Meter.Done")
    },
    advance(ms) {
      const target = now + ms
      // Commit each deadline at its own instant, so no frame can merge two strokes.
      for (;;) {
        const due = Math.min(...deadlines())
        if (due > target) break
        const timer = run.snapshot.timers.find((item) => item.deadline === due)
        now = Math.max(now, due)
        const name = timer ? run.snapshot.program.mounts[timer.mount]!.tag : "Timer"
        adopt(Result.getOrThrow(run.advanceTo(DateTime.makeUnsafe(due))), name + ".Done")
      }
      now = target
      descent.advance(now)
    },
  }
}
