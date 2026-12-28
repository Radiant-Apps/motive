import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const FinishRegion = Schema.TaggedStruct("FinishRegion", { key: Schema.String })

const region = Rules.of<typeof Deployment>()
export class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Deploying, Ready])
}
export class Deploying extends State.Atomic<Deploying>()("Deploying") {
  static rules = region(this, ({ on }) => [on(Finish, Ready, () => "deployed")])
}
export class Ready extends State.Done<Ready>()("Ready", Schema.String) {}
export const RegionChart = Statechart.make(Deployment, { accepts: [Finish] })

const Regions = RegionChart.batch("Regions")
const rules = Rules.of<typeof Rollout>()
export class Rollout extends State.Compound<Rollout>()("Rollout") {
  static states = States.make(() => [RollingOut])
}
export class RollingOut extends State.Atomic<RollingOut>()("RollingOut") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Regions, () => ["us-east", "eu-west", "ap-south"]),
    on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),
    on(Regions.Done),
  ])
}
export const RolloutChart = Statechart.make(Rollout, { accepts: [FinishRegion] })

export default RolloutChart
