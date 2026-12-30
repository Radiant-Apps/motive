import { type Frame, Query, Rules, Selection, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const Reject = Schema.TaggedStruct("Reject", {})
export const FinishRegion = Schema.TaggedStruct("FinishRegion", { key: Schema.String })
export const RejectRegion = Schema.TaggedStruct("RejectRegion", { key: Schema.String })
export const AbortRollout = Schema.TaggedStruct("AbortRollout", {})
export const SetPolicy = Schema.TaggedStruct("SetPolicy", { halt: Schema.Boolean })

export const roster = ["us-east", "eu-west", "ap-south"] as const
export const Results = Schema.Record(
  Schema.String,
  Schema.Exit(Schema.String, Schema.String, Schema.Defect()),
)

const region = Rules.of<typeof Deployment>()
class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Deploying, Ready, Refused])
}
class Deploying extends State.Atomic<Deploying>()("Deploying") {
  static rules = region(this, ({ on }) => [
    on(Finish, Ready, () => "deployed"),
    on(Reject, Refused, () => "quota"),
  ])
}
class Ready extends State.Done<Ready>()("Ready", Schema.String) {}
class Refused extends State.Error<Refused>()("Refused", Schema.String) {}
export const RegionChart = Statechart.make(Deployment, { accepts: [Finish, Reject] })

export const Regions = RegionChart.batch("Regions")

export function rollout(policy: "Record" | "Halt" | "Unhandled", empty = false) {
  const rules = Rules.of<typeof Rollout>()
  class Rollout extends State.Compound<Rollout>()("Rollout", {
    progress: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  }) {
    static states = States.make(() => [RollingOut, Reviewed, Halted, Aborted])
  }
  class RollingOut extends State.Atomic<RollingOut>()("RollingOut", {
    halt: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(policy === "Halt"))),
  }) {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(Regions, () => (empty ? [] : roster)),
      on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),
      on(RejectRegion).send(Regions.events.Reject, ({ event, to }) => to(event.key)),
      on(AbortRollout, Aborted),
      on(SetPolicy).update(RollingOut, ({ event }) => ({ halt: event.halt })),
      on(Regions.MemberDone).update(Rollout, record),
      on(Regions.MemberError).update(Rollout, record),
      ...(policy === "Unhandled"
        ? []
        : [
            on(Regions.MemberDefect, ({ match }) =>
              match
                .when(
                  ({ state }) => state.halt,
                  (then) => then(Halted).update(Rollout, record),
                )
                .orElse((then) => then.update(Rollout, record)),
            ),
          ]),
      on(Regions.Done, Reviewed, ({ event }) => ({ results: event.value })),
    ])
  }
  class Reviewed extends State.Atomic<Reviewed>()("Reviewed", { results: Results }) {}
  class Halted extends State.Atomic<Halted>()("Halted") {}
  class Aborted extends State.Atomic<Aborted>()("Aborted") {}

  function record({ target, event }: { target: Rollout; event: { key: string } }) {
    return { progress: [...target.progress, event.key] }
  }

  const RolloutChart = Statechart.make(Rollout, {
    accepts: [FinishRegion, RejectRegion, AbortRollout, SetPolicy],
  })
  const slots = RolloutChart.at(RollingOut).select(Query.each(Regions))
  const chart: Statechart.AnyStatechart = RolloutChart
  return {
    chart,
    read(frame: Frame) {
      const progress = Option.getOrThrow(frame.at(Rollout)).progress
      const results = Option.getOrUndefined(frame.at(Reviewed))?.results
      const live =
        frame._tag === "Running" ? Option.getOrUndefined(Selection.option(slots, frame)) : undefined
      const exits =
        results ??
        Object.fromEntries(
          Object.entries(live ?? {}).flatMap(([key, { exit }]) =>
            Option.isSome(exit) ? [[key, exit.value] as const] : [],
          ),
        )
      return { progress, exits, hasRecord: !!(results || live) }
    },
  }
}
