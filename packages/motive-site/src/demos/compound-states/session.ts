import { Guard, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Subscribe = Schema.TaggedStruct("Subscribe", { topic: Schema.NonEmptyString })
const Drain = Schema.TaggedStruct("Drain", { pending: Schema.Int })
const Reset = Schema.TaggedStruct("Reset", {})
const Disconnect = Schema.TaggedStruct("Disconnect", { reason: Schema.NonEmptyString })
const Reconnect = Schema.TaggedStruct("Reconnect", { leaseId: Schema.NonEmptyString })

const Heartbeat = Timer.relative("Heartbeat")
const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session", {
  sessionId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Online, Offline])
}

export class Online extends State.Compound<Online>()("Online", {
  leaseId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Channel, Draining])
  static rules = rules(this, ({ arm, on }) => [
    arm(Heartbeat),
    on(Heartbeat.Done).restart(Heartbeat),
    on(Reset, Online).when(Guard.inactive(Standby)),
    on(Disconnect, Offline, ({ event }) => ({ reason: event.reason })),
  ])
}

export class Channel extends State.Compound<Channel>()("Channel") {
  static states = States.make(() => [Standby, Streaming])
}

export class Standby extends State.Atomic<Standby>()("Standby") {
  static rules = rules(this, ({ on }) => [
    on(Subscribe, Streaming, ({ event }) => ({ topic: event.topic })),
  ])
}

export class Streaming extends State.Atomic<Streaming>()("Streaming", {
  topic: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(Drain, Draining, ({ event }) => ({ pending: event.pending }))])
}

export class Draining extends State.Atomic<Draining>()("Draining", {
  pending: Schema.Int,
}) {}

export class Offline extends State.Atomic<Offline>()("Offline", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Reconnect, Online, ({ event }) => ({ leaseId: event.leaseId })),
  ])
}

export const SessionChart = Statechart.make(Session, {
  input: Schema.Struct({
    sessionId: Schema.NonEmptyString,
    leaseId: Schema.NonEmptyString,
  }),
  accepts: [Subscribe, Drain, Reset, Disconnect, Reconnect],
  init: ({ input }) => [
    new Session({ sessionId: input.sessionId }),
    new Online({ leaseId: input.leaseId }),
  ],
})
