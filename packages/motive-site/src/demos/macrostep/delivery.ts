import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Drain, Finish } from "../../lessons/wave2f/charts/drain.js"

const PipelineSettled = Schema.TaggedStruct("PipelineSettled", {})
const rules = Rules.of<typeof Pipeline>()
class Pipeline extends State.Compound<Pipeline>()("Pipeline", { cycle: Schema.Boolean }) {
  static states = States.make(() => [Ready, FirstHop, SecondHop, Settled])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Drain, FirstHop).raise(Finish)])
}
class FirstHop extends State.Atomic<FirstHop>()("FirstHop") {
  static rules = rules(this, ({ always }) => [always(SecondHop)])
}
class SecondHop extends State.Atomic<SecondHop>()("SecondHop") {
  static rules = rules(this, ({ on }) => [on(Finish, Settled).emit(PipelineSettled)])
}
class Settled extends State.Atomic<Settled>()("Settled") {
  // Even a cycle after the emit was staged must discard the entire plan.
  static rules = rules(this, ({ always }) => [
    always(Settled).when(
      Query.gen(function* () {
        return (yield* Pipeline).cycle
      }),
    ),
  ])
}
export const delivery = Statechart.make(Pipeline, {
  accepts: [Drain],
  input: Schema.Boolean,
  init: ({ input }) => [new Pipeline({ cycle: input })],
})
