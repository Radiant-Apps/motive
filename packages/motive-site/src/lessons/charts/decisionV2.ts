import {
  HistoryDefault,
  Activity,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { Card, Defer, Approve, Reopen, Resume, Pause, FetchTimeout } from "./decisionV1.js"

const Verify = Schema.TaggedStruct("Verify", {})
const Confirm = Schema.TaggedStruct("Confirm", {})
const EnrichRetry = Retry.make("EnrichRetry", { version: "1" })
export const EnrichCardV2 = Activity.make("EnrichCard", { success: Schema.Void, error: FetchTimeout })

export const ReviewSlaV2 = Timer.relative("ReviewSla")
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
    invoke(EnrichCardV2).retry(EnrichRetry),
    on(EnrichCardV2.Done),
    on(EnrichCardV2.Error),
    arm(ReviewSlaV2),
    on(ReviewSlaV2.Done, Paused, () => ({
      reason: "Review overdue",
    })),
    on(Pause, Paused, ({ event }) => ({
      reason: event.reason,
    })),
  ])
}
export class Ready extends State.Parallel<Ready>()("Ready") {
  static states = States.make(() => [Review, FactVerification])
}
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [InInbox, Deferred])
}
export class InInbox extends State.Atomic<InInbox>()("InInbox") {
  static rules = rules(this, ({ on }) => [on(Defer, Deferred), on(Approve, Approved)])
}
export class Deferred extends State.Atomic<Deferred>()("Deferred") {
  static rules = rules(this, ({ on }) => [on(Reopen, InInbox)])
}
export class FactVerification extends State.Compound<FactVerification>()("FactVerification") {
  static states = States.make(() => [FactIdle, Verifying, Verified])
}
export class FactIdle extends State.Atomic<FactIdle>()("FactIdle") {
  static rules = rules(this, ({ on }) => [on(Verify, Verifying)])
}
export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = rules(this, ({ on }) => [on(Confirm, Verified)])
}
export class Verified extends State.Atomic<Verified>()("Verified") {}
export class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => InInbox)
}
export class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
export class Approved extends State.Done<Approved>()("Approved") {}

export const DecisionV2Chart = Statechart.make(Decision, {
  input: Card,
  accepts: [Defer, Reopen, Approve, Pause, Resume, Verify, Confirm],
  init: ({ input }) => [new Decision(input)],
})
