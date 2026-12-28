import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Heartbeat = Schema.TaggedStruct("Heartbeat", {})
export const StartStream = Schema.TaggedStruct("StartStream", {})
export const Keepalive = Timer.relative("Keepalive")
const rules = Rules.of<typeof Connection>()

export class Connection extends State.Compound<Connection>()("Connection", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Connected, Disconnected])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Idle, Streaming])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Connection, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Keepalive),
    on(Keepalive.Done),
    on(Heartbeat),
  ])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(StartStream, Streaming)])
}
export class Streaming extends State.Atomic<Streaming>()("Streaming") {}
export class Disconnected extends State.Atomic<Disconnected>()("Disconnected") {
  static rules = rules(this, ({ on }) => [on(Heartbeat)])
}

export const ConnectionChart = Statechart.make(Connection, { accepts: [Heartbeat, StartStream] })

export const start = Simulator.make(ConnectionChart, { timers: { Keepalive: "1 minute" } })
