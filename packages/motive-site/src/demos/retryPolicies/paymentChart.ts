import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { ActivityHost, Identity } from "@radiantops/motive/driver"
import { Effect, Option, Schedule, Schema } from "effect"
import { Runner, VirtualClock } from "./runner.js"

export const RateLimited = Schema.TaggedStruct("RateLimited", { retryAfterMs: Schema.Int })
export const GatewayTimeout = Schema.TaggedStruct("GatewayTimeout", { detail: Schema.String })
export const CardDeclined = Schema.TaggedStruct("CardDeclined", { code: Schema.String })
export const ChargeError = Schema.Union([RateLimited, GatewayTimeout, CardDeclined])

export const CancelOrder = Schema.TaggedStruct("CancelOrder", {})
export const RetryOrder = Schema.TaggedStruct("RetryOrder", {})

export const ChargeCard = Activity.make("ChargeCard", {
  success: Schema.String,
  error: ChargeError,
})

export const ChargeBackoff = Retry.make("ChargeBackoff", {
  input: Schema.Struct({ maxRetries: Schema.Int }),
  version: "1",
})

const rules = Rules.of<typeof Payment>()

export class Payment extends State.Compound<Payment>()("Payment", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Charging, Paid, Declined, Halted, Cancelled])
}

export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard).retry(ChargeBackoff, () => ({ maxRetries: 2 })),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ lastFailure: event.error })),
    on(ChargeCard.Defect, Halted),
    on(CancelOrder, Cancelled),
  ])
}

export class Paid extends State.Atomic<Paid>()("Paid", { receipt: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { lastFailure: ChargeError }) {
  static rules = rules(this, ({ on }) => [on(RetryOrder, Charging)])
}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

export const PaymentChart = Statechart.make(Payment, {
  input: Schema.Struct({ orderId: Schema.String }),
  accepts: [CancelOrder, RetryOrder],
  init: ({ input }) => [new Payment(input)],
})

type Outcome = "Succeed" | "RateLimited" | "CardDeclined" | "Die"
interface Attempt {
  readonly attempt: number
  readonly key: string
  readonly ref: string
  readonly outcome: Outcome | "Cancelled"
  readonly delay?: number
}
interface Marker {
  readonly after: number
  readonly at: number
  readonly deadline: number
  readonly epoch?: number
  readonly outcome?: string
}

export class PaymentRun {
  readonly clock = new VirtualClock()
  readonly runner: Runner
  readonly attempts: Attempt[] = []
  readonly markers: Marker[] = []
  deploy = false
  replayed = 0
  private response: Outcome = "Succeed"

  constructor(readonly includeAttempt = false) {
    const handler = ChargeCard.of(({ idempotencyKey }) => {
      const { attempts, response: outcome, member } = this
      return Effect.gen(function* () {
        const attempt = yield* Runtime.CurrentAttempt
        attempts.push({ attempt, key: idempotencyKey, ref: member!.ref, outcome })
        switch (outcome) {
          case "Succeed":
            return "rcpt_942"
          case "RateLimited":
            return yield* Effect.fail(RateLimited.make({ retryAfterMs: 1000 }))
          case "CardDeclined":
            return yield* Effect.fail(CardDeclined.make({ code: "declined" }))
          case "Die":
            return yield* Effect.die("Broken adapter")
        }
      })
    })
    const registration = PaymentChart.registration({
      activities: { ChargeCard: includeAttempt ? { includeAttempt, handler } : handler },
      retries: {
        ChargeBackoff: ({ input }) => {
          // ActivityHost.run calls reconstruct on a cache miss. This binding
          // runs before it replays the journal, never when the wake fires.
          this.replayed = this.member?.retryJournal?.evaluations.length ?? 0
          return {
            times: input.maxRetries,
            schedule: Schedule.exponential(this.deploy ? "4 seconds" : "1 second"),
            while: (error) => error._tag !== "CardDeclined",
          }
        },
      },
    })
    this.runner = new Runner(this.clock, registration, "order-942", { orderId: "942" })
  }

  get member() {
    return this.runner.frame.activities[0]
  }
  get lastFailure() {
    return Option.getOrUndefined(this.runner.frame.at(Declined))?.lastFailure
  }
  get currentKey() {
    const m = this.member
    return m && Identity.digest(this.includeAttempt ? JSON.stringify([m.ref, m.attempt]) : m.ref)
  }

  dispatch(action: string) {
    const { runner, member, clock } = this
    if (action === "Deploy" || action === "Baseline") {
      const deploy = action === "Deploy"
      if (!member || this.deploy === deploy) return
      this.deploy = deploy
      // A new binding replaces the cached stepper, never the committed wait.
      runner.act.retries.delete(member.ref)
      this.replayed = 0
    } else if (action === "RetryOrder" && this.lastFailure) {
      runner.step({ _tag: "Event", event: RetryOrder.make({}) })
      this.replayed = 0
    } else if (action === "CancelOrder" && member) {
      if (member.status === "Running") {
        this.attempts.push({
          attempt: member.attempt,
          key: this.currentKey!,
          ref: member.ref,
          outcome: "Cancelled",
        })
      }
      runner.step({ _tag: "Event", event: CancelOrder.make({}) })
      runner.act.retries.delete(member.ref)
      if (member.deadline !== undefined) {
        const late = runner.step({ ...member, _tag: "Retry" })
        this.markers.push({
          after: this.attempts.length,
          at: clock.now,
          deadline: member.deadline,
          outcome: late.outcome,
        })
      }
    } else if (member?.status === "Retrying") {
      const deadline = member.deadline!
      if (action === "Crash") {
        runner.restart()
        this.replayed = 0
        this.markers.push({
          after: this.attempts.length,
          at: clock.now,
          deadline,
          epoch: runner.ownerEpoch,
        })
      } else if (action === "Jump" || action === "Advance") {
        clock.now = action === "Jump" ? deadline : clock.now + 500
        if (clock.now >= deadline) runner.step({ ...member, _tag: "Retry" })
      }
    } else if (
      member?.status === "Running" &&
      (action === "Succeed" || action === "RateLimited" || action === "CardDeclined" || action === "Die")
    ) {
      this.response = action
      clock.run(ActivityHost.run(runner.host(member)))
      const due = this.member?.deadline
      if (due !== undefined) {
        const i = this.attempts.length - 1
        this.attempts[i] = { ...this.attempts[i]!, delay: due - clock.now }
      } else runner.act.retries.delete(member.ref)
    }
  }

  dispose() {
    this.runner.dispose()
  }
}
