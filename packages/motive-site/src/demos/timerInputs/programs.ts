import type { DocBlock } from "../../contracts.js"

function listing(filename: string, code: string, excerpt?: string): DocBlock {
  return {
    _tag: "Code",
    language: "ts",
    filename,
    code,
    ...(excerpt && { excerpt, foldLabel: "Full program", expand: false }),
  }
}
export const fixedSource = listing(
  "fixed-timeout.ts",
  `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Duration, Schema } from "effect"

const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(IdleDeadline),
    on(IdleDeadline.Done, Expired),
  ])
}
class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const SessionLive = SessionChart.toLayer({
  timers: {
    IdleDeadline: () => Duration.millis(1600),
  },
})`,
  `export const SessionLive = SessionChart.toLayer({
  timers: {
    IdleDeadline: () => Duration.millis(1600),
  },
})`,
)
export const typedSource = listing(
  "typed-timers.ts",
  `import { Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))

export const IdleDeadline = Timer.relative("IdleDeadline", {
  input: Schema.Struct({ milliseconds: Milliseconds }),
})

export const Cutoff = Timer.absolute("Cutoff", {
  input: Schema.Struct({ cutoffAt: Schema.DateTimeUtc }),
})`,
)
const delay = `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
const BeginWaiting = Schema.TaggedStruct("BeginWaiting", { milliseconds: Milliseconds })
const ChangeDelay = Schema.TaggedStruct("ChangeDelay", { milliseconds: Milliseconds })
const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})

const IdleDeadline = Timer.relative("IdleDeadline", {
  input: Schema.Struct({ milliseconds: Milliseconds }),
})

const rules = Rules.of<typeof Session>()

class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginWaiting, Waiting, ({ event }) => ({ milliseconds: event.milliseconds })),
  ])
}
class Waiting extends State.Atomic<Waiting>()("Waiting", { milliseconds: Milliseconds }) {
  static rules = rules(this, ({ arm, on }) => [
    arm(IdleDeadline, ({ state }) => ({
      milliseconds: state.milliseconds,
    })),
    on(IdleDeadline.Done, Expired),
    on(ChangeDelay).update(Waiting, ({ event }) => ({
      milliseconds: event.milliseconds,
    })),
    on(RestartDeadline).restart(IdleDeadline),
  ])
}
class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, {
  accepts: [BeginWaiting, ChangeDelay, RestartDeadline],
})`
const update = `on(ChangeDelay).update(Waiting, ({ event }) => ({
      milliseconds: event.milliseconds,
    }))`
const chain = `on(ChangeDelay)
  .update(Waiting, ({ event }) => ({
    milliseconds: event.milliseconds,
  }))
  .restart(IdleDeadline)`
export const delaySource = listing(
  "session-delay.ts",
  delay,
  `arm(IdleDeadline, ({ state }) => ({
  milliseconds: state.milliseconds,
})),
on(IdleDeadline.Done, Expired),
on(ChangeDelay).update(Waiting, ({ event }) => ({
  milliseconds: event.milliseconds,
})),
on(RestartDeadline).restart(IdleDeadline),`,
)
export const chainSource = listing(
  "restart-delay.ts",
  delay.replace(update, chain.replaceAll("\n", "\n    ")),
  chain,
)
export const defaultsSource = listing(
  "defaulted-timer.ts",
  `import { Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const DefaultedDeadline = Timer.relative("DefaultedDeadline", {
  input: Schema.Struct({
    milliseconds: Schema.Int.pipe(
      Schema.withConstructorDefault(Effect.succeed(1200)),
    ),
    label: Schema.String.pipe(
      Schema.withConstructorDefault(Effect.succeed("idle")),
    ),
  }),
})`,
)
