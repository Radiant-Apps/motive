import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
const counter = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))

export const ExtendLease = Schema.TaggedStruct("ExtendLease", {})
export const SetLeaseDuration = Schema.TaggedStruct("SetLeaseDuration", {
  durationMs: Milliseconds,
})
export const PauseLease = Schema.TaggedStruct("PauseLease", {})
export const SetHeartbeat = Schema.TaggedStruct("SetHeartbeat", { enabled: Schema.Boolean })

export const Lease = Timer.relative("Lease", {
  input: Schema.Struct({ durationMs: Milliseconds }),
})

const rules = Rules.of<typeof Hold>()

export class Hold extends State.Compound<Hold>()("Hold", { entries: counter }) {
  static states = States.make(() => [Holding, Expired])
}
export class Holding extends State.Atomic<Holding>()("Holding", {
  beats: counter,
  heartbeat: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  durationMs: Milliseconds.pipe(Schema.withConstructorDefault(Effect.succeed(1600))),
}) {
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Hold, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Lease, ({ state }) => ({ durationMs: state.durationMs })),
    on(ExtendLease).restart(Lease),
    on(SetLeaseDuration)
      .update(Holding, ({ event }) => ({ durationMs: event.durationMs }))
      .restart(Lease),
    on(PauseLease).cancel(Lease),
    on(SetHeartbeat).update(Holding, ({ event }) => ({ heartbeat: event.enabled })),
    on(Lease.Done)
      .when(({ state }) => state.heartbeat)
      .update(Holding, ({ target }) => ({ beats: target.beats + 1 }))
      .restart(Lease),
    on(Lease.Done, Expired),
  ])
}
class Expired extends State.Atomic<Expired>()("Expired") {}

export const HoldChart = Statechart.make(Hold, {
  accepts: [ExtendLease, SetLeaseDuration, PauseLease, SetHeartbeat],
})

export const start = Simulator.make(HoldChart, {
  timers: { Lease: ({ input }) => input.durationMs },
})
