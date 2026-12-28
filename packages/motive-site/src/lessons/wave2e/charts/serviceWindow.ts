import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { DateTime, Effect, Result, Schema } from "effect"

export const RestartRight = Schema.TaggedStruct("RestartRight", {})
export const Deadline = Timer.relative("Deadline")
export const LeftDeadline = Deadline.as("LeftDeadline")
export const RightDeadline = Deadline.as("RightDeadline")
const rules = Rules.of<typeof ServiceWindow>()

export class ServiceWindow extends State.Parallel<ServiceWindow>()("ServiceWindow") {
  static states = States.make(() => [Left, Right])
}
export class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [LeftWaiting, LeftExpired])
}
export class LeftWaiting extends State.Atomic<LeftWaiting>()("LeftWaiting") {
  static rules = rules(this, ({ arm, on }) => [arm(LeftDeadline), on(LeftDeadline.Done, LeftExpired)])
}
export class LeftExpired extends State.Atomic<LeftExpired>()("LeftExpired") {}
export class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [RightWaiting, RightExpired])
}
export class RightWaiting extends State.Atomic<RightWaiting>()("RightWaiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(RightDeadline),
    on(RestartRight).restart(RightDeadline),
    on(RightDeadline.Done, RightExpired),
  ])
}
export class RightExpired extends State.Atomic<RightExpired>()("RightExpired") {}

export const ServiceWindowChart = Statechart.make(ServiceWindow, { accepts: RestartRight })
export const startAt = DateTime.makeUnsafe("2026-01-01T09:00:00Z")
export const timers = { Deadline: "5 seconds" } as const
export const start = Simulator.make(ServiceWindowChart, { startAt, timers })

export const compare = Effect.gen(function* () {
  const sim = yield* start
  const early = Result.getOrThrow(sim.advance("4 seconds"))
  const due = Result.getOrThrow(sim.advance("5 seconds"))
  const same = Result.getOrThrow(early.advanceTo(due.now))
  const mount = sim.snapshot.program.locate(RightDeadline)
  const ref = sim.snapshot.timers.find((member) => member.mount === mount)!.ref
  const right = Result.getOrThrow(sim.fireTimer(RightDeadline, { ref }))
  const replaced = Result.getOrThrow(early.send(RestartRight.make({})))
  const stale = Result.getOrThrow(replaced.fireTimer(RightDeadline, { ref }))
  const fork = yield* Simulator.fromSnapshot(ServiceWindowChart, early.snapshot, {
    startAt: early.now,
    timers,
  })
  return { early, due, same, right, stale, fork }
})
