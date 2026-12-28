import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Impress = Schema.TaggedStruct("Impress", { impression: Schema.Int })
export const Stamp = Activity.make("Stamp", {
  input: Schema.Struct({ impression: Schema.Int }),
  success: Schema.Void,
})

const rules = Rules.of<typeof Press>()
export class Press extends State.Compound<Press>()("Press", { stamped: Schema.Int }) {
  static states = States.make(() => [Ready, Stamping])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [
    on(Impress, Stamping, ({ event }) => ({ impression: event.impression })),
  ])
}
// The commit that enters Stamping also journals the duty to run Stamp.
export class Stamping extends State.Atomic<Stamping>()("Stamping", { impression: Schema.Int }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Stamp, ({ state }) => ({ impression: state.impression })),
    on(Stamp.Done, Ready).update(Press, ({ state }) => ({ stamped: state.impression })),
  ])
}

export const PressChart = Statechart.make(Press, {
  input: Schema.Struct({}),
  accepts: [Impress],
  init: () => [new Press({ stamped: 0 })],
})
