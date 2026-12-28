import {
  Component,
  HistoryDefault,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Pause = Schema.TaggedStruct("Pause", {
  reason: Schema.NonEmptyString,
})
export const Resume = Schema.TaggedStruct("Resume", {})

export const Review = Component.make(({ namespace }) => {
  const e = namespace(
    Schema.Union([
      Schema.TaggedStruct("Approve", {}),
      Schema.TaggedStruct("Recorded", {}),
      Schema.TaggedStruct("Reset", {}),
    ]),
  )
  const review = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()(
    "Review",
  ) {
    static states = States.make(() => [Waiting, Approved])
    static rules = review(this, ({ on }) => [
      on(e.Reset, Waiting),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()(
    "Waiting",
  ) {
    static rules = review(this, ({ on }) => [
      on(e.Approve).raise(e.Recorded, () => ({})),
      on(e.Recorded, Approved),
    ])
  }
  class Approved extends State.Done<Approved>()(
    "Approved",
  ) {}
  return Review
})

const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [
    Reviewing,
    Suspended,
    Published,
  ])
}
class Reviewing extends State.Parallel<Reviewing>()(
  "Reviewing",
) {
  static states = States.make(() => [
    Legal,
    Editorial,
    LastReview,
  ])
  static rules = rules(this, ({ on }) => [
    on(Pause, Suspended, ({ event }) => ({
      reason: event.reason,
    })),
    on(State.done(this), Published),
  ])
}
export class Legal extends Review.as<Legal>()("Legal") {}
export class Editorial extends Review.as<Editorial>()(
  "Editorial",
) {}
export class LastReview extends State.DeepHistory()(
  "LastReview",
) {
  static default = HistoryDefault.make(
    this,
    () => Legal.Waiting,
  )
}
export class Suspended extends State.Atomic<Suspended>()(
  "Suspended",
  { reason: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ on }) => [
    on(Resume, LastReview),
  ])
}
export class Published extends State.Done<Published>()(
  "Published",
) {}

export const DeskChart = Statechart.make(Desk, {
  accepts: [
    Legal.events.Approve,
    Legal.events.Reset,
    Editorial.events.Approve,
    Editorial.events.Reset,
    Pause,
    Resume,
  ],
})

export const legalWaiting = DeskChart.at(
  Legal.Waiting,
).select()
export const editorialWaiting = DeskChart.at(
  Editorial.Waiting,
).select()
export const suspendedView =
  DeskChart.at(Suspended).select()
export const reviewingView =
  DeskChart.at(Reviewing).select()

export { Reviewing }
