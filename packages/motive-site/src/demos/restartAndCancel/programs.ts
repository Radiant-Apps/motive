export const hold = `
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
`.trim()

export const control = `arm(Lease, ({ state }) => ({ durationMs: state.durationMs })),
on(ExtendLease).restart(Lease),
on(SetLeaseDuration)
  .update(Holding, ({ event }) => ({ durationMs: event.durationMs }))
  .restart(Lease),
on(PauseLease).cancel(Lease),`

export const heartbeat = `import { Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Lease = Timer.relative("Lease")
const rules = Rules.of<typeof Holding>()

class Holding extends State.Atomic<Holding>()("Holding", {
  beats: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Lease),
    on(Lease.Done)
      .update(Holding, ({ target }) => ({ beats: target.beats + 1 }))
      .restart(Lease),
  ])
}

export const Heartbeat = Statechart.make(Holding)`

export const monitor = `class Monitor extends State.Atomic<Monitor>()("Monitor") {
  static rules = rules(this, ({ on }) => [
    on(Lease.Done),
    // on(ExtendLease).restart(Lease),
    // ActionRequiresAncestorMount
  ])
}`

export const peer = `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const ExtendLease = Schema.TaggedStruct("ExtendLease", {})
const Lease = Timer.relative("Lease")
const rules = Rules.of<typeof Session>()

class Session extends State.Parallel<Session>()("Session") {
  static states = States.make(() => [Holding, Monitor])
}
class Holding extends State.Atomic<Holding>()("Holding") {
  static rules = rules(this, ({ arm }) => [arm(Lease)])
}
${monitor}

export const SessionChart = Statechart.make(Session)`
