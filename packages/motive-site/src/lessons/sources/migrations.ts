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
}
