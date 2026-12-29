// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  account: `import { Migration, Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime, Effect, Option, Schema } from "effect"

const previous = { release: "1", build: "account-v1" }
export const lineage = Migration.Lineage.make({
  release: "2",
  build: "account-v2",
  readsMessagesFrom: [previous],
})

export const Review = Timer.relative("Review")
const oldRules = Rules.of<typeof Account>()
export class Account extends State.Atomic<Account>()("Account", {
  balance: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(125))),
}) {
  static stableId = "account"
  static rules = oldRules(this, ({ arm, on }) => [arm(Review), on(Review.Done)])
}
export const AccountV1 = Statechart.make(Account)

export const ReviewV2 = Timer.relative("Review")
const rules = Rules.of<typeof Ledger>()
export class Ledger extends State.Atomic<Ledger>()("Ledger", {
  availableBalance: Schema.Finite,
  currency: Schema.Literal("USD"),
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static stableId = "account"
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Ledger, ({ target }) => ({ entries: target.entries + 1 })),
    arm(ReviewV2),
    on(ReviewV2.Done),
  ])
}
export const AccountV2 = Statechart.make(Ledger, {
  input: Schema.Struct({ availableBalance: Schema.Finite }),
  init: ({ input }) => [new Ledger({ ...input, currency: "USD" })],
}).pipe(Statechart.named("Account"))

export const upgrade = Migration.make({
  migrationId: "account-balance-usd",
  from: AccountV1,
  to: AccountV2,
  rejection: Schema.Never,
  migrate: (source) => {
    const { balance } = Option.getOrThrow(source.snapshot.at(Account))
    const deadline = Option.getOrThrow(source.timer(Review))
    return AccountV2.restore({
      _tag: "Running",
      configuration: [new Ledger({ availableBalance: balance, currency: "USD" })],
      history: Migration.History.clear(source.history),
      dispositions: { review: Migration.retain(deadline, ReviewV2) },
    })
  },
})

const startAt = DateTime.makeUnsafe("2026-09-08T10:00:00Z")
export const account = Simulator.make(AccountV1, { startAt, timers: { Review: "30 minutes" } })
export function prepare(
  run: Simulator.Simulator<typeof AccountV1>,
  currentNow = DateTime.toEpochMillis(run.now),
) {
  const source = Migration.source({ chart: AccountV1, snapshot: run.snapshot })
  const now = Math.max(DateTime.toEpochMillis(startAt) + 12 * 60_000, currentNow)
  return Migration.prepare(upgrade, source, { now })
}

export default AccountV1`,
  decisionV1: `import {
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
})`,
  decisionV2: `import {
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
})`,
}
