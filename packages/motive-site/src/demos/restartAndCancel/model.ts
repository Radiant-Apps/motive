import type { Simulator } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import {
  ExtendLease,
  Hold,
  HoldChart,
  Holding,
  Lease,
  PauseLease,
  SetHeartbeat,
  SetLeaseDuration,
  start,
} from "./hold.js"

type Run = Simulator.Simulator<typeof HoldChart>
type TimerRow = Run["snapshot"]["timers"][number]
interface Retired {
  readonly timer: TimerRow
  readonly reason: "Fired" | "Restarted" | "Cancelled"
  readonly verdict?: string
}
export const command = Schema.Union([
  Schema.Literals([
    "advance",
    "deadline",
    "restart",
    "cancel",
    "expire",
    "heartbeat",
    "short",
    "long",
    "reset",
  ]),
  Schema.Struct({ ref: Schema.String }),
])
type Command = typeof command.Type

function act(run: Run, action: Exclude<Command, "reset">) {
  const due = run.snapshot.timers[0]?.deadline
  if (typeof action !== "string") return run.fireTimer(Lease, action)
  switch (action) {
    case "advance":
      return run.advance(600)
    case "deadline":
      return run.advance(due === undefined ? 1600 : due - DateTime.toEpochMillis(run.now))
    case "restart":
      return run.send(ExtendLease.make({}))
    case "cancel":
      return run.send(PauseLease.make({}))
    case "heartbeat":
    case "expire":
      return run.send(SetHeartbeat.make({ enabled: action === "heartbeat" }))
    case "short":
    case "long":
      return run.send(SetLeaseDuration.make({ durationMs: action === "short" ? 800 : 1600 }))
  }
}

export class Bench extends Schema.Class<Bench, { readonly brand: unique symbol }>("LeaseBench")({}) {
  run: Run = Effect.runSync(start)
  retired: Retired[] = []
  delta = this.run.snapshot.seq
  alreadyUnarmed = false

  step(action: Command) {
    if (action === "reset") return new Bench()
    const previous = this.run.snapshot
    const timer = previous.timers[0]
    const next = Result.getOrThrow(act(this.run, action))
    const last = next.trace.at(-1)!
    this.run = next
    this.delta = next.snapshot.seq - previous.seq
    this.alreadyUnarmed = action === "cancel" && !timer && last.step?.outcome === "Handled"
    if (timer?.ref !== next.snapshot.timers[0]?.ref) {
      // A probe describes the live occurrence (or its absence) at the time it ran.
      this.retired = this.retired.map(({ timer, reason }) => ({ timer, reason }))
      if (timer) {
        const reason = last.op === "advance" ? "Fired" : action === "cancel" ? "Cancelled" : "Restarted"
        this.retired.unshift({ timer, reason })
        this.retired.length = Math.min(this.retired.length, 4)
      }
    }
    if (typeof action !== "string") {
      const verdict = last.outcome + " · " + last.reason + " · seq +" + this.delta
      this.retired = this.retired.map((row) => (row.timer.ref === action.ref ? { ...row, verdict } : row))
    }
    return this
  }

  read() {
    const { snapshot, now, trace } = this.run
    const live = snapshot.timers[0]
    const active = Option.getOrUndefined(snapshot.at(Holding))
    const last: Simulator.TraceEntry = trace.at(-1)!
    return {
      path: [snapshot.chartName, ...snapshot.configuration.slice(1)].join(" → "),
      entries: Option.getOrThrow(snapshot.at(Hold)).entries,
      active,
      live,
      armedAt: live && trace.findLast((row) => row.step?.snapshot.seq === live.revision)?.to,
      clock: DateTime.toEpochMillis(now),
      seq: snapshot.seq,
      last,
    }
  }
}
