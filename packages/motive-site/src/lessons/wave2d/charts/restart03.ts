import { Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Remove = Schema.TaggedStruct("Remove", {})
export const Add = Schema.TaggedStruct("Add", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Ready = Schema.TaggedStruct("Ready", {})
const Again = Retry.make("Again", { version: "r1" })
const Self = Statechart.contract({
  name: "JobRunner",
  accepts: [Remove, Add, Fail],
  emits: [Ready],
  output: Schema.Never,
  error: Schema.String,
  recursive: { maximumDepth: 1 },
})
export const Jobs: ReturnType<typeof Self.each<"Jobs">> = Self.each("Jobs")
const rules = Rules.of<typeof JobRunner>()
export class JobRunner extends State.Compound<JobRunner>()("JobRunner") {
  static states = States.make(() => [Active, Failed])
}
class Active extends State.Atomic<Active>()("Active", {
  enabled: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
}) {
  static rules = rules(this, ({ entry, on, spawn }) => [
    entry().emit(Ready),
    spawn(
      Jobs,
      Query.gen(function* () {
        return (yield* Self.depth) === 0 && (yield* Active).enabled ? ["alpha"] : []
      }),
    ).retry(Again),
    on(Jobs.emits.Ready),
    on(Jobs.MemberError),
    on(Remove).update(Active, () => ({ enabled: false })),
    on(Add).update(Active, () => ({ enabled: true })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const chart = Self.make(JobRunner)
export const active = chart.at(Active).select()
export const policy = { retries: { Again: () => ({ times: 1 }) } }
