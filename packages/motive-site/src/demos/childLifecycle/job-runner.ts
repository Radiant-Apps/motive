import { Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Remove = Schema.TaggedStruct("Remove", {})
export const Add = Schema.TaggedStruct("Add", { file: Schema.String })
export const Fail = Schema.TaggedStruct("Fail", {})
const Ready = Schema.TaggedStruct("Ready", {})
const Again = Retry.make("Again", { version: "r1" })
const Self = Statechart.contract({
  name: "JobRunner",
  input: Schema.Struct({ file: Schema.String }),
  accepts: [Remove, Add, Fail],
  emits: [Ready],
  output: Schema.Never,
  error: Schema.String,
  recursive: { maximumDepth: 1 },
})
export const Jobs: ReturnType<typeof Self.each<"Jobs">> = Self.each("Jobs")

const rules = Rules.of<typeof JobRunner>()
class JobRunner extends State.Compound<JobRunner>()("JobRunner", { file: Schema.String }) {
  static states = States.make(() => [Active, Failed])
}
class Active extends State.Atomic<Active>()("Active", { enabled: Schema.Boolean }) {
  static rules = rules(this, ({ entry, on, spawn }) => [
    entry().emit(Ready),
    spawn(
      Jobs,
      Query.gen(function* () {
        if ((yield* Self.depth) > 0 || !(yield* Active).enabled) {
          return new Map<string, { file: string }>()
        }
        return new Map([["alpha", { file: (yield* JobRunner).file }]])
      }),
    ).retry(Again),
    on(Jobs.emits.Ready),
    on(Jobs.MemberError),
    on(Remove).update(Active, () => ({ enabled: false })),
    on(Add)
      .update(JobRunner, ({ event }) => ({ file: event.file }))
      .update(Active, () => ({ enabled: true })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const chart = Self.make(JobRunner, {
  init: ({ input }) => [new JobRunner(input), new Active({ enabled: true })],
})
export const policy = { retries: { Again: () => ({ times: 1 }) } }
