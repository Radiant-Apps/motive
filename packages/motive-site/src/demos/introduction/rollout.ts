import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Release = Schema.Struct({ version: Schema.NonEmptyString })
export const SetTraffic = Schema.TaggedStruct("SetTraffic", { percent: Percent })
export const Promote = Schema.TaggedStruct("Promote", {})
export const Halt = Schema.TaggedStruct("Halt", { reason: Schema.NonEmptyString })
const rules = Rules.of<typeof Rollout>()

export class Rollout extends State.Compound<Rollout>()("Rollout") {
  static states = States.make(() => [Active, Promoted, Halted])
}
export class Active extends State.Atomic<Active>()("Active", {
  version: Schema.NonEmptyString,
  percent: Percent,
}) {
  static rules = rules(this, ({ on }) => [
    on(SetTraffic)
      .when(({ state, event }) => event.percent > state.percent)
      .update(Active, ({ event }) => ({ percent: event.percent })),
    on(Promote, Promoted, ({ state }) => ({ version: state.version })),
    on(Halt, Halted, ({ event }) => event.reason),
  ])
}
export class Promoted extends State.Done<Promoted>()("Promoted", Release) {}
export class Halted extends State.Error<Halted>()("Halted", Schema.NonEmptyString) {}

export const RolloutChart = Statechart.make(Rollout, {
  input: Release,
  accepts: [SetTraffic, Promote, Halt],
  init: ({ input }) => [new Active({ version: input.version, percent: 10 })],
})
