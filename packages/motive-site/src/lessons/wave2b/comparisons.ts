import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { Begin } from "./charts/always03.js"
import { RecordSubmission, Submit } from "./charts/raise03.js"
import { send, start, type Run } from "./trials.js"

// Each control runs an independent program. Keep its declarations local so
// the Playground file always contains just the rule the reader is studying.
export function cycle() {
  const rules = Rules.of<typeof Checkout>()
  class Checkout extends State.Compound<Checkout>()("Checkout") {
    static states = States.make(() => [IdleCheckout, Preparing, Validating])
  }
  class IdleCheckout extends State.Atomic<IdleCheckout>()("IdleCheckout") {
    static rules = rules(this, ({ on }) => [on(Begin, Preparing)])
  }
  class Preparing extends State.Atomic<Preparing>()("Preparing") {
    static rules = rules(this, ({ always }) => [always(Validating)])
  }
  class Validating extends State.Atomic<Validating>()("Validating") {
    static rules = rules(this, ({ always }) => [always(Preparing)])
  }
  const chart = Statechart.make(Checkout, { accepts: Begin })
  const result = start(chart).send(Begin.make({}))
  return Result.isFailure(result) ? result.failure.message : "Settled"
}

export function otherQueue(
  orderId: string,
  inactive: boolean,
): { run: Run; recordedIds: readonly string[] } {
  const rules = Rules.of<typeof Checkout>()
  class Checkout extends State.Compound<Checkout>()("Checkout", {
    recordedIds: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  }) {
    static states = States.make(() => [Editing, Submitted])
  }
  class Editing extends State.Atomic<Editing>()("Editing") {
    static rules = rules(this, ({ on }) =>
      inactive
        ? [
            on(Submit, Submitted)
              .raise(RecordSubmission, ({ event }) => ({ orderId: event.orderId }))
              .raise(RecordSubmission, ({ event }) => ({ orderId: "audit:" + event.orderId })),
            on(RecordSubmission).update(Checkout, ({ target, event }) => ({
              recordedIds: [...target.recordedIds, event.orderId],
            })),
          ]
        : [
            on(Submit, Submitted)
              .raise(RecordSubmission, ({ event }) => ({ orderId: "audit:" + event.orderId }))
              .raise(RecordSubmission, ({ event }) => ({ orderId: event.orderId })),
          ],
    )
  }
  class Submitted extends State.Atomic<Submitted>()("Submitted") {
    static rules = inactive
      ? undefined
      : rules(this, ({ on }) => [
          on(RecordSubmission).update(Checkout, ({ target, event }) => ({
            recordedIds: [...target.recordedIds, event.orderId],
          })),
        ])
  }
  const chart = Statechart.make(Checkout, { accepts: Submit })
  const run = send(start(chart), Submit.make({ orderId }))
  return { run, recordedIds: Option.getOrThrow(run.snapshot.at(Checkout)).recordedIds }
}
