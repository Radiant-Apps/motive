import { Simulator } from "@radiantops/motive"
import { DateTime, Duration, Effect, Option, Result, Schema } from "effect"
import * as seat from "./holdChart.js"
import * as box from "./holdWithCutoff.js"

const interval = Duration.minutes(15)
export function startHold() {
  return Effect.runSync(
    Simulator.make(seat.HoldChart, {
      startAt: DateTime.makeUnsafe("2026-06-01T18:00:00Z"),
      timers: { HoldExpiry: interval },
    }),
  )
}
type HoldRun = ReturnType<typeof startHold>

function retired(run: HoldRun) {
  const live = run.snapshot.timers[0]?.ref
  return run.trace.findLast(({ step }) => {
    const timer = step?.snapshot.timers[0]
    return timer && timer.ref !== live
  })?.step?.snapshot.timers[0]
}

function reserve(run: HoldRun) {
  const count = run.trace.filter(
    (row) => row.outcome === "Step" && Schema.is(seat.Reserve)(row.event),
  ).length
  return Result.getOrThrow(run.send(seat.Reserve.make({ orderId: "ord-" + (402 + count) })))
}

export function stepHold(run: HoldRun, command: string): HoldRun {
  switch (command) {
    case "reset":
      return startHold()
    case "reserve":
      return reserve(run)
    case "confirm":
      return Result.getOrThrow(run.send(seat.Confirm.make({})))
    case "release":
      return Result.getOrThrow(run.send(seat.Release.make({})))
    case "5":
    case "10":
    case "15":
      return Result.getOrThrow(run.advance(Duration.minutes(Number(command))))
    case "fire": {
      const timer = retired(run)
      return timer ? Result.getOrThrow(run.fireTimer(seat.HoldExpiry, { ref: timer.ref })) : run
    }
    case "expiry":
      return ["reserve", "15"].reduce(stepHold, startHold())
    case "early":
      return ["reserve", "5", "confirm", "fire"].reduce(stepHold, startHold())
    case "replace":
      return ["reserve", "release", "reserve", "fire"].reduce(stepHold, startHold())
    default:
      return run
  }
}

export function describeHold(run: HoldRun) {
  const { snapshot, trace } = run
  const last = trace.at(-1)!
  const active = snapshot.configuration.at(-1)!
  const order =
    Option.getOrUndefined(snapshot.at(seat.Held))?.orderId ??
    Option.getOrUndefined(snapshot.at(seat.Confirmed))?.orderId ??
    Option.getOrUndefined(snapshot.at(seat.Expired))?.lastOrderId
  const source = last.step?.trace?.flatMap((step) => step.exits.map((i) => snapshot.program.nodes[i]!.path))
  const rules: ("reserve" | "again" | "confirm" | "arm" | "release" | "expire")[] =
    last.outcome !== "Step" || last.op === "make"
      ? []
      : active === "Held"
        ? [source?.includes("Expired") ? "again" : "reserve", "arm"]
        : active === "Confirmed"
          ? ["confirm"]
          : active === "Available"
            ? ["release"]
            : ["expire"]
  return { active, order, last, rules, previous: retired(run), live: snapshot.timers[0] }
}

export const startAt = DateTime.makeUnsafe("2026-06-01T18:50:00Z")
export const timers = {
  HoldExpiry: interval,
  WindowCutoff: DateTime.makeUnsafe("2026-06-01T19:00:00Z"),
}
type CutoffRun = Simulator.Simulator<typeof box.HoldWithCutoffChart>
interface Race {
  readonly run: CutoffRun
  readonly checkpoint?: CutoffRun
  readonly branch?: "crash" | "fork"
}

export function startRace(): Race {
  return { run: Effect.runSync(Simulator.make(box.HoldWithCutoffChart, { startAt, timers })) }
}

export function stepRace(state: Race, command: string): Race {
  const { run, checkpoint } = state
  switch (command) {
    case "reset":
      return startRace()
    case "reserve":
      return { run: Result.getOrThrow(run.send(box.Reserve.make({ orderId: "ord-402" }))) }
    case "5": {
      const saved = Result.getOrThrow(run.advance(Duration.minutes(5)))
      return { run: saved, checkpoint: saved }
    }
    // Both choices start from the same branch, even when toggling back from a fork.
    case "crash":
    case "fork":
      if (!checkpoint) return state
      return {
        checkpoint,
        branch: command,
        run:
          command === "crash"
            ? Result.getOrThrow(checkpoint.crash())
            : Effect.runSync(
                Simulator.fromSnapshot(box.HoldWithCutoffChart, checkpoint.snapshot, {
                  startAt: checkpoint.now,
                  timers,
                }),
              ),
      }
    case "next": {
      const deadlines = run.snapshot.timers.map((t) => t.deadline!)
      if (!deadlines.length) return state
      return { run: Result.getOrThrow(run.advanceTo(DateTime.makeUnsafe(Math.min(...deadlines)))) }
    }
    default:
      return state
  }
}

export function describeRace({ run }: Race) {
  const { snapshot } = run
  const now = DateTime.toEpochMillis(run.now)
  const expired = Option.getOrUndefined(snapshot.at(box.Expired))
  const rows = snapshot.timers.map((timer) => {
    const { tag, site } = snapshot.program.mounts[timer.mount]!
    if (site.kind !== "Timer" || timer.deadline === undefined) throw new Error("Missing timer deadline")
    return { tag, clock: site.clock, deadline: timer.deadline, remaining: (timer.deadline - now) / 60000 }
  })
  return { now, rows, expired, active: snapshot.configuration.at(-1)! }
}
