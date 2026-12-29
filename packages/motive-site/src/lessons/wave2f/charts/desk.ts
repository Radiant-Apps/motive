import { type Migration, Component, Namespace, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"
const Approve = Schema.TaggedStruct("Approve", {})
const Review = Component.make(({ namespace }) => {
  const events = namespace(Schema.Union([Approve]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [on(events.Approve, Approved)])
  }
  class Approved extends State.Atomic<Approved>()("Approved") {}
  return Review
})
export class Desk extends State.Parallel<Desk>()("Desk") {
  static stableId = "review-desk"
  static states = States.make(() => [Legal, Editorial])
}
export class Legal extends Review.as<Legal>()("Legal") {}
export class Editorial extends Review.as<Editorial>()("Editorial") {}
export const DeskChart = Statechart.make(Desk, {
  accepts: [Legal.events.Approve, Editorial.events.Approve],
})
export const manifest: Migration.Manifest = compile(DeskChart).manifest
export const legal = Namespace.prepare(Legal.events.Approve, Approve.make({}))
export const editorial = Namespace.prepare(Editorial.events.Approve, Approve.make({}))
