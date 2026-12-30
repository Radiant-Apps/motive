// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  call01: `import { State, Statechart } from "@radiantops/motive"

// The root is also the only leaf.
export class Call extends State.Atomic<Call>()("Call") {}

export const CallChart = Statechart.make(Call)`,
  call02: `import { State, Statechart, States } from "@radiantops/motive"

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live])
}
export class Idle extends State.Atomic<Idle>()("Idle") {}
export class Live extends State.Atomic<Live>()("Live") {}

export const CallChart = Statechart.make(Call)`,
  call03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Connect = Schema.TaggedStruct("Connect", {})
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Live)])
}
export class Live extends State.Atomic<Live>()("Live") {}

export const CallChart = Statechart.make(Call, { accepts: Connect })`,
  call04: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {} })
const { Connect, HangUp } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Live)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  call05: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {} })
const { Connect, HangUp, Mute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live, Muted])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Live)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  call06: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live, Muted])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Live)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  call07: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  call08: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
  static rules = rules(this, ({ on }) => [on(HangUp, Idle)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  callProgram: `import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import { CallChart } from "./call08.js"

export const CallLive = CallChart.toLayer()

export const program = Effect.gen(function* () {
  const makeCall = yield* CallChart.client
  const standup = makeCall(Statechart.id("standup-call"))
  const support = makeCall(Statechart.id("support-call"))

  yield* standup.start()
  yield* support.start()

  const before = yield* standup.snapshot
  const connected = yield* standup.send.Connect()
  yield* standup.send.Mute()
  yield* support.send.Connect()

  const hungUp = yield* standup.send.HangUp()
  const standupAfter = yield* standup.snapshot
  const supportAfter = yield* support.snapshot

  yield* Effect.log("standup before:", before.configuration, "connect:", connected.outcome)
  yield* Effect.log("standup after muted HangUp:", hungUp.outcome, standupAfter.configuration)
  yield* Effect.log("support still live:", supportAfter.configuration)
  return { before, connected, hungUp, standupAfter, supportAfter }
})

const live = CallLive.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const main = program.pipe(Effect.provide(live), Effect.scoped)`,
}
