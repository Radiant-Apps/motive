import { Component, HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import type { Exit } from "effect"
import { Pause, Resume } from "./Ticket.js"

export const Review = Component.make(({ namespace }) => {
  const e = namespace(
    Schema.Union([
      Schema.TaggedStruct("Approve", {}),
      Schema.TaggedStruct("Recorded", {}),
      Schema.TaggedStruct("Inspect", {}),
    ]),
  )
  const review = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
    static rules = review(this, ({ on }) => [on(e.Inspect)])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = review(this, ({ on }) => [
      on(e.Approve)
        .raise(e.Inspect)
        .raise(e.Recorded, () => ({})),
      on(e.Recorded, Approved),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved") {}
  return Review
})

const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Reviewing, Suspended, Published])
}
export class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial, LastReview])
  static rules = rules(this, ({ on }) => [
    on(Pause, Suspended),
    on(State.done(this), ({ match }) =>
      match
        .when(
          [
            [Legal, Legal.Approved],
            [Editorial, Editorial.Approved],
          ],
          (then) =>
            then(Published, ({ event }) => {
              const first: Exit.Success<void> = event.value.Legal
              const second: Exit.Success<void> = event.value.Editorial
              return first.value ?? second.value
            }),
        )
        .orElse(),
    ),
  ])
}
export class Legal extends Review.as<Legal>()("Legal") {
  static rules = rules(this, ({ on }) => [on(Legal.events.Inspect).when(() => false)])
}
export class Editorial extends Review.as<Editorial>()("Editorial") {}
export class LastReview extends State.DeepHistory()("LastReview") {
  static default = HistoryDefault.make(this, () => Legal.Waiting)
}
export class Suspended extends State.Atomic<Suspended>()("Suspended") {
  static rules = rules(this, ({ on }) => [on(Resume, LastReview)])
}
export class Published extends State.Done<Published>()("Published") {}

export const desk = Statechart.make(Desk, {
  accepts: [Legal.events.Approve, Editorial.events.Approve, Pause, Resume],
})
export const legalWaiting = desk.at(Legal.Waiting).select()
export const editorialWaiting = desk.at(Editorial.Waiting).select()
