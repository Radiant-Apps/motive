import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { Begin } from "./charts/always03.js"
import {
  Disconnected,
  Heartbeat,
  Idle,
  Keepalive,
  StartStream,
  Streaming,
} from "./charts/targetlessOn02.js"
import { send, start, type Run } from "./trials.js"

// Each control runs an independent program. Keep its declarations local so
// the Playground file always contains just the rule the reader is studying.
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
