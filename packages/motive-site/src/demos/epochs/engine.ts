import {
  type Frame,
  type OccurrenceMember,
  Query,
  Selection,
  Simulator,
  type Statechart,
} from "@radiantops/motive"
import { Delivery, Kernel, type Decision } from "@radiantops/motive/driver"
import { Effect, Exit, Option, Result } from "effect"
import * as single from "../../lessons/wave2c/charts/epochs01.js"
import * as guarded from "../../lessons/wave2c/charts/epochs02.js"
import * as live from "./live.js"
import * as loop from "./loop.js"

const programs = { guarded, single, live, loop }
const selections = {
  guarded: guarded.QueueChart.at(guarded.JobQueue).select(Query.option(guarded.Jobs)),
  single: single.QueueChart.at(single.JobQueue).select(Query.option(single.Jobs)),
  live: live.QueueChart.at(live.JobQueue).select(Query.option(live.Jobs)),
  loop: loop.QueueChart.at(loop.JobQueue).select(Query.option(loop.Jobs)),
}
export type Mode = keyof typeof programs

// Family changes record arming and removal, even for a member that never survives
// to a Start intent. The trace records when its queued notifications were handled.
function explain(step: Decision) {
  if (!step.committed) return [step.outcome]
  const { program } = step.snapshot
  const changes = [...step.family]
  const tag = (index: number) => program.nodes[index]!.tag
  const chain: string[] = []
  for (const { trigger, exits, entries } of step.trace ?? []) {
    const [kind, name, channel] = trigger.split(":")
    if (kind === "w") {
      const change = channel === "MemberDone" ? "Settled" : channel?.slice("Member".length)
      const i = changes.findIndex((item) => item._tag === change)
      const key = i === -1 ? undefined : changes.splice(i, 1)[0]!.key
      chain.push("Jobs." + channel + (key ? "(" + key + ")" : ""))
    } else if (trigger === "reconcile") {
      const armed = step.family.filter((c) => c._tag === "Added").map((c) => "+" + c.key)
      chain.push(armed.length ? "reconcile(" + armed.join(", ") + ")" : trigger)
    } else if (kind === "e") chain.push(name!)
    chain.push(...exits.map((i) => "exit " + tag(i)), ...entries.map((i) => "enter " + tag(i)))
  }
  for (const removed of step.family) {
    if (
      removed._tag === "Removed" &&
      !step.family.some((c) => c.ref === removed.ref && c._tag === "Settled") &&
      program.mounts[removed.mount]!.mode === "each"
    )
      chain.push("cancelled " + removed.key)
  }
  return chain
}

export class EpochRun {
  private readonly chart: Statechart.AnyStatechart
  private sim: Simulator.Simulator
  private held: readonly OccurrenceMember[] = []
  private next = 0
  readonly epochs: { token: string; width: number; keys: string[]; recoveries: string[] }[] = []
  readonly windowLog: string[] = []
  last: string[] = []
  ownerEpoch: number

  constructor(readonly mode: Mode = "guarded") {
    this.chart = programs[mode].QueueChart
    this.sim = Effect.runSync(Simulator.make(this.chart))
    this.ownerEpoch = this.snapshot.activities[0]!.delivery!.epoch
    this.record(this.sim.trace[0]!.step!)
  }
  get snapshot() {
    return this.sim.snapshot
  }
  get running() {
    return this.snapshot.activities.filter((m) => m.status === "Running")
  }
  get stale() {
    return this.held.filter((old) => this.running.some((m) => m.ref === old.ref))
  }
  get nextKey() {
    return this.next < 21 ? String.fromCharCode(70 + this.next) : "J" + (this.next + 1)
  }
  get reading() {
    const frame = this.snapshot
    const { queue, width } = Option.getOrThrow(frame.at(programs[this.mode].JobQueue))
    const optional = Option.getOrThrow(Selection.option(selections[this.mode], frame))
    return {
      queue,
      width,
      optional,
      guarded: this.mode === "live" && Option.getOrThrow(frame.at(live.JobQueue)).guarded,
      state: frame.program.nodes[frame.active.at(-1)!]!.tag,
      token: frame.work[frame.program.locate(programs[this.mode].Jobs)]?.token,
    }
  }
  private record(step: Decision) {
    this.last = explain(step)
    if (!step.committed) return
    if (this.mode === "live") {
      this.windowLog.push("#" + this.snapshot.seq + " " + this.last.join(" → "))
      return
    }
    const { token, width } = this.reading
    if (token && this.epochs.at(-1)?.token !== token)
      this.epochs.push({ token, width, keys: this.snapshot.activities.map((m) => m.key!), recoveries: [] })
  }
  private recover() {
    this.held = this.running
    const crashed = Result.getOrThrow(this.sim.crash())
    let frame: Frame = crashed.snapshot
    // crash() fences the previous owner but normally defers Begin to resolve().
    // Commit those deliveries now so the intermediate cursors are inspectable.
    const ownerEpoch = Math.max(this.ownerEpoch, ...this.held.map((m) => m.delivery!.epoch)) + 1
    this.last = [crashed.trace.at(-1)!.op]
    for (const member of this.held) {
      const cursor = member.delivery!
      const begin = Kernel.step(
        frame.program,
        frame,
        {
          ...member,
          _tag: "Progress",
          packet: { ...cursor, _tag: "Begin", epoch: ownerEpoch, delivery: cursor.delivery + 1 },
        },
        { ownerEpoch, now: 0 },
      )
      if (!begin.committed) throw new Error(begin.outcome)
      frame = begin.snapshot
      this.last.push("Begin(" + member.key + ")")
    }
    this.sim = Effect.runSync(Simulator.fromSnapshot(this.chart, frame, { ownerEpoch }))
    this.ownerEpoch = this.running[0]!.delivery!.epoch
    const note = "Recovered " + this.held.map((m) => m.key).join(", ") + " · owner " + this.ownerEpoch
    if (this.mode === "live") this.windowLog.push("#" + frame.seq + " " + note)
    else this.epochs.at(-1)!.recoveries.push(note)
  }
  act(command: string) {
    const [action, key] = command.split(":")
    if (action === "Crash" && this.running.length) return this.recover()
    if (action === "Stale") {
      const old = this.stale.find((m) => m.key === key)
      if (!old) return
      const frame = this.snapshot
      const decision = Kernel.step(
        frame.program,
        frame,
        {
          ...old,
          _tag: "Outcome",
          exit: Exit.succeed(undefined),
          finish: Delivery.finish(old.delivery!),
        },
        { ownerEpoch: this.ownerEpoch, now: 0 },
      )
      if (decision.committed) throw new Error("A fenced delivery committed")
      this.last = ["Pre-crash " + key, decision.outcome]
      return
    }
    const events = this.mode === "single" ? single : guarded
    const result =
      action === "Enqueue"
        ? this.sim.send(events.Enqueue.make({ job: this.nextKey }))
        : action === "Resize"
          ? this.sim.send(events.Resize.make({ width: this.reading.width === 2 ? 1 : 2 }))
          : action === "Guard" && this.mode === "live"
            ? this.sim.send(live.Guard.make({}))
            : action === "Index" && key && this.running.some((m) => m.key === key)
              ? this.sim.resolve(programs[this.mode].Jobs, undefined, { key })
              : undefined
    if (!result) return
    if (Result.isFailure(result)) {
      const error = result.failure
      if (error._tag !== "MicrostepLimitExceeded") throw error
      this.last = [error._tag + " (limit " + Kernel.microstepLimit + ")", "Rolled back"]
      return
    }
    this.sim = result.success
    const step = this.sim.trace.at(-1)!.step!
    if (action === "Enqueue" && step.committed) this.next++
    this.record(step)
    if (!step.committed) this.last.unshift(action!)
  }
}
