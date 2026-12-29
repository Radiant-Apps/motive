import {
  Activity,
  Retry,
  HistoryDefault,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Card = Schema.Struct({
  cardId: Schema.NonEmptyString,
  round: Schema.Int,
})
export const Defer = Schema.TaggedStruct("Defer", {})
export const Reopen = Schema.TaggedStruct("Reopen", {})
export const Approve = Schema.TaggedStruct("Approve", {})
export const Pause = Schema.TaggedStruct("Pause", {
  reason: Schema.NonEmptyString,
})
export const Resume = Schema.TaggedStruct("Resume", {})

export const FetchTimeout = Schema.TaggedStruct("FetchTimeout", {})
export const EnrichCard = Activity.make("EnrichCard", { success: Schema.Void, error: FetchTimeout })
export const EnrichRetry = Retry.make("EnrichRetry", { version: "1" })
export const ReviewSla = Timer.relative("ReviewSla")
const rules = Rules.of<typeof Decision>()

export class Decision extends State.Compound<Decision>()("Decision", Card) {
  static states = States.make(() => [Working, Paused, Approved])
}
export class Working extends State.Compound<Working>()("Working", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Ready, LastWorking])
  static rules = rules(this, ({ arm, invoke, entry, on }) => [
    entry().update(Working, ({ target }) => ({ entries: target.entries + 1 })),
    invoke(EnrichCard).retry(EnrichRetry),
    on(EnrichCard.Done),
    on(EnrichCard.Error),
    arm(ReviewSla),
    on(ReviewSla.Done, Paused, () => ({
      reason: "Review overdue",
    })),
    on(Pause, Paused, ({ event }) => ({
      reason: event.reason,
    })),
  ])
}
export class Ready extends State.Compound<Ready>()("Ready") {
  static states = States.make(() => [InInbox, Deferred])
}
export class InInbox extends State.Atomic<InInbox>()("InInbox") {
  static rules = rules(this, ({ on }) => [on(Defer, Deferred), on(Approve, Approved)])
}
export class Deferred extends State.Atomic<Deferred>()("Deferred") {
  static rules = rules(this, ({ on }) => [on(Reopen, InInbox)])
}
export class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => InInbox)
}
export class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
export class Approved extends State.Done<Approved>()("Approved") {}

export const DecisionV1Chart = Statechart.make(Decision, {
  input: Card,
  accepts: [Defer, Reopen, Approve, Pause, Resume],
  init: ({ input }) => [new Decision(input)],
})
