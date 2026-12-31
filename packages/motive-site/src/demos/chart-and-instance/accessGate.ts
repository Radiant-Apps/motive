import { Effect, Schema } from "effect"
import { Query, Rules, State, Statechart, States } from "@radiantops/motive"

export const SwipeBadge = Schema.TaggedStruct("SwipeBadge", {
  badgeId: Schema.NonEmptyString,
  level: Schema.Int,
})
export const Latch = Schema.TaggedStruct("Latch", {})
export const Decommission = Schema.TaggedStruct("Decommission", {
  reason: Schema.NonEmptyString,
})

// Internal event: listened to by Secured, omitted from accepts.
const ClearBolt = Schema.TaggedStruct("ClearBolt", {
  badgeId: Schema.NonEmptyString,
})

const rules = Rules.of<typeof AccessGate>()

export class AccessGate extends State.Compound<AccessGate>()("AccessGate", {
  zone: Schema.NonEmptyString,
  minLevel: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
  openCount: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Secured, Unlocked, Decommissioned])
  static rules = rules(this, ({ on }) => [
    on(Decommission, Decommissioned, ({ state, event }) => ({
      zone: state.zone,
      openCount: state.openCount,
      reason: event.reason,
    })),
  ])
}

export class Secured extends State.Atomic<Secured>()("Secured") {
  static rules = rules(this, ({ on }) => [
    on(SwipeBadge)
      .when(({ event }) =>
        Query.gen(function* () {
          return event.level >= (yield* AccessGate).minLevel
        }),
      )
      .raise(ClearBolt, ({ event }) => ({ badgeId: event.badgeId })),
    on(ClearBolt, Unlocked, ({ event }) => ({ badgeId: event.badgeId })).update(
      AccessGate,
      ({ target }) => ({ openCount: target.openCount + 1 }),
    ),
  ])
}

export class Unlocked extends State.Atomic<Unlocked>()("Unlocked", {
  badgeId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(Latch, Secured)])
}

export class Decommissioned extends State.Done<Decommissioned>()(
  "Decommissioned",
  Schema.Struct({
    zone: Schema.NonEmptyString,
    openCount: Schema.Int,
    reason: Schema.NonEmptyString,
  }),
) {}

export const AccessGateChart = Statechart.make(AccessGate, {
  input: Schema.Struct({
    zone: Schema.NonEmptyString,
    minLevel: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
  }),
  accepts: [SwipeBadge, Latch, Decommission],
  init: ({ input }) => [new AccessGate({ zone: input.zone, minLevel: input.minLevel })],
})
