import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const FinishRegion = Schema.TaggedStruct("FinishRegion", { key: Schema.String })
export const Reject = Schema.TaggedStruct("Reject", {})
export const RejectRegion = Schema.TaggedStruct("RejectRegion", { key: Schema.String })
export const StopOnDefect = Schema.TaggedStruct("StopOnDefect", {})

const region = Rules.of<typeof Deployment>()
export class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Deploying, Ready, Refused])
}
export class Deploying extends State.Atomic<Deploying>()("Deploying") {
  static rules = region(this, ({ on }) => [
    on(Finish, Ready, () => "deployed"),
    on(Reject, Refused, () => "quota"),
  ])
}
export class Ready extends State.Done<Ready>()("Ready", Schema.String) {}
export class Refused extends State.Error<Refused>()("Refused", Schema.String) {}
export const RegionChart = Statechart.make(Deployment, { accepts: [Finish, Reject] })

const Regions = RegionChart.batch("Regions")
const rules = Rules.of<typeof Rollout>()
export class Rollout extends State.Compound<Rollout>()("Rollout", {
  progress: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [RollingOut, Reviewed, Halted])
  static rules = rules(this, ({ on }) => [
    on(Regions.Done, Reviewed, ({ event }) => ({ results: event.value })),
  ])
}
export class RollingOut extends State.Atomic<RollingOut>()("RollingOut", {
  stopOnDefect: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Regions, () => ["us-east", "eu-west", "ap-south"]),
    on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),
    on(RejectRegion).send(Regions.events.Reject, ({ event, to }) => to(event.key)),
    on(Regions.MemberDone).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " " + event.value],
    })),
    on(Regions.MemberError).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " " + event.error],
    })),
    on(StopOnDefect).update(RollingOut, () => ({ stopOnDefect: true })),
    on(Regions.MemberDefect, ({ match }) =>
      match
        .when(
          ({ state }) => state.stopOnDefect,
          (then) => then(Halted),
        )
        .orElse((then) =>
          then.update(Rollout, ({ target, event }) => ({
            progress: [...target.progress, event.key + " defect"],
          })),
        ),
    ),
  ])
}
export class Reviewed extends State.Atomic<Reviewed>()("Reviewed", {
  results: Schema.Record(Schema.String, Schema.Exit(Schema.String, Schema.String, Schema.Defect())),
}) {}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export const RolloutChart = Statechart.make(Rollout, {
  accepts: [FinishRegion, RejectRegion, StopOnDefect],
})

export default RolloutChart
