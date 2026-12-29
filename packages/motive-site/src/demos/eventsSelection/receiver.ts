import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Probe = Schema.TaggedStruct("Probe", {
  local: Schema.Boolean,
  fallback: Schema.Boolean,
  note: Schema.NonEmptyString,
})
export const Return = Schema.TaggedStruct("Return", {})
export const Close = Schema.TaggedStruct("Close", {})
export const InternalAudit = Schema.TaggedStruct("InternalAudit", {})

const rules = Rules.of<typeof Receiver>()

export class Receiver extends State.Compound<Receiver>()("Receiver") {
  static states = States.make(() => [Listening, Routed, Closed])
  static rules = rules(this, ({ on }) => [
    on(Probe, Routed).when(({ event }) => event.fallback),
    on(Close, Closed),
    on(InternalAudit),
  ])
}

export class Listening extends State.Atomic<Listening>()("Listening") {
  static rules = rules(this, ({ on }) => [
    on(Probe)
      .when(({ event }) => event.local)
      .raise(InternalAudit),
  ])
}

export class Routed extends State.Atomic<Routed>()("Routed") {
  static rules = rules(this, ({ on }) => [on(Return, Listening)])
}

export class Closed extends State.Done<Closed>()("Closed") {}

export const ReceiverChart = Statechart.make(Receiver, {
  accepts: [Probe, Return, Close],
})
