import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })
export const Annotate = Schema.TaggedStruct("Annotate", { note: Schema.NonEmptyString })
export const Sample = Schema.TaggedStruct("Sample", {})
export const Cancel = Schema.TaggedStruct("Cancel", {})
const Assigned = Schema.TaggedStruct("Assigned", { assignee: Schema.NonEmptyString })
const Review = Timer.relative("Review")
export const reviewMillis = 15 * 60 * 1000

const rules = Rules.of<typeof Incident>()
class Incident extends State.Compound<Incident>()("Incident", { ticket: Schema.NonEmptyString }) {
  static states = States.make(() => [Unassigned, Active, Cancelled])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Active, ({ event }) => ({ assignee: event.assignee })).emit(Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
  ])
}
class Active extends State.Parallel<Active>()("Active", { assignee: Schema.NonEmptyString }) {
  static states = States.make(() => [Work, SLA])
  static rules = rules(this, ({ on }) => [on(Cancel, Cancelled)])
}
class Work extends State.Compound<Work>()("Work") {
  static states = States.make(() => [Triage, Paused, Monitoring])
}
class Triage extends State.Atomic<Triage>()("Triage") {
  static rules = rules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
    on(Resolve, Monitoring, ({ event }) => ({ note: event.summary, samples: 0 })),
  ])
}
class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, Triage)])
}
class Monitoring extends State.Atomic<Monitoring>()("Monitoring", {
  note: Schema.NonEmptyString,
  samples: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(Annotate).update(Monitoring, ({ event }) => ({ note: event.note })),
    on(Sample).update(Monitoring, ({ state }) => ({ samples: state.samples + 1 })),
  ])
}
// Pausing work must not reset the independent review deadline.
class SLA extends State.Atomic<SLA>()("SLA") {
  static rules = rules(this, ({ arm, on }) => [arm(Review), on(Review.Done).restart(Review)])
}
class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const events = [Assign, Pause, Resume, Resolve, Annotate, Sample, Cancel] as const
export const chart = Statechart.make(Incident, {
  input: Schema.Struct({ ticket: Schema.NonEmptyString }),
  init: ({ input }) => [new Incident(input)],
  accepts: events,
})
