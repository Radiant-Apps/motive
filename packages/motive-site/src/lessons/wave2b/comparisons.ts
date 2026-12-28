import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { Begin } from "./charts/always03.js"
import { EnterCode, NewAttempt } from "./charts/match02.js"
import { RecordSubmission, Submit } from "./charts/raise03.js"
import {
  Disconnected,
  Heartbeat,
  Idle,
  Keepalive,
  StartStream,
  Streaming,
} from "./charts/targetlessOn02.js"
import { ChangeMessage } from "./charts/update03.js"
import { send, start, type Run } from "./trials.js"

// Each control runs an independent program. Keep its declarations local so
// the Playground file always contains just the rule the reader is studying.
export function accessFirst(): Statechart.AnyStatechart {
  const rules = Rules.of<typeof Keypad>()
  class Keypad extends State.Compound<Keypad>()("Keypad") {
    static states = States.make(() => [Locked, Unlocked, Denied, Maintenance])
  }
  class Locked extends State.Atomic<Locked>()("Locked") {
    static rules = rules(this, ({ on }) => [
      on(EnterCode, ({ match }) =>
        match
          .when(
            ({ event }) => event.code === "1234" || event.code === "9999",
            (then) => then(Unlocked),
          )
          .when(
            ({ event }) => event.code === "9999",
            (then) => then(Maintenance),
          )
          .orElse((then) => then(Denied)),
      ),
    ])
  }
  class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {
    static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
  }
  class Denied extends State.Atomic<Denied>()("Denied") {
    static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
  }
  class Maintenance extends State.Atomic<Maintenance>()("Maintenance") {
    static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
  }
  return Statechart.make(Keypad, { accepts: [EnterCode, NewAttempt] })
}

export function selfTarget(restart: boolean): { run: Run; entries: number } {
  const rules = Rules.of<typeof Connection>()
  class Connection extends State.Compound<Connection>()("Connection", {
    entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Connected, Disconnected])
  }
  class Connected extends State.Compound<Connected>()("Connected") {
    static states = States.make(() => [Idle, Streaming])
    static rules = rules(this, ({ arm, entry, on }) => [
      entry().update(Connection, ({ target }) => ({ entries: target.entries + 1 })),
      arm(Keepalive),
      on(Keepalive.Done),
      restart ? on(Heartbeat, Connected).reenter() : on(Heartbeat, Connected),
    ])
  }
  const chart = Statechart.make(Connection, { accepts: [Heartbeat, StartStream] })
  const run = start(chart, { Keepalive: "1 minute" })
  const result = send(send(run, StartStream.make({})), Heartbeat.make({}))
  return { run: result, entries: Option.getOrThrow(result.snapshot.at(Connection)).entries }
}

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

export function foldFirst(message: string) {
  const rules = Rules.of<typeof Sign>()
  class Sign extends State.Atomic<Sign>()("Sign", {
    message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
    revision: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
    foldedMessage: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static rules = rules(this, ({ on }) => [
      on(ChangeMessage)
        .update(Sign, ({ target }) => ({ foldedMessage: target.message, revision: target.revision + 1 }))
        .update(Sign, ({ event }) => ({ message: event.message })),
    ])
  }
  const chart = Statechart.make(Sign, { accepts: ChangeMessage })
  const run = send(start(chart), ChangeMessage.make({ message }))
  return Option.getOrThrow(run.snapshot.at(Sign)).foldedMessage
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
