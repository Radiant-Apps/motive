import { Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Open = Schema.TaggedStruct("Open", { text: Schema.String, number: Schema.Finite })
export const Reset = Schema.TaggedStruct("Reset", {})
export const Close = Schema.TaggedStruct("Close", { code: Schema.Int })
const boardRules = Rules.of<typeof Board>()
export class Board extends State.Compound<Board>()("Board") {
  static states = States.make(() => [Closed, Dashboard])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = boardRules(this, ({ on }) => [
    on(Open, Idle, [
      [Dashboard, ({ event }) => ({ id: event.text })],
      [Left, () => ({ label: "left" })],
      [Idle, ({ event }) => ({ count: event.number })],
      [Right, () => ({ label: "right" })],
      [Only, Query.of({ ok: true })],
    ]),
  ])
}
export class Dashboard extends State.Parallel<Dashboard>()("Dashboard", { id: Schema.String }) {
  static states = States.make(() => [Left, Right])
}
export class Left extends State.Compound<Left>()("Left", { label: Schema.String }) {
  static states = States.make(() => [Idle, Busy])
}
export class Idle extends State.Atomic<Idle>()("Idle", { count: Schema.FiniteFromString }) {
  static rules = boardRules(this, ({ on }) => [
    on(Close, Closed),
    on(Reset).update(
      Only,
      Query.gen(function* () {
        return { ok: (yield* Right).label !== "" }
      }),
    ),
  ])
}
export class Busy extends State.Atomic<Busy>()("Busy") {}
export class Right extends State.Compound<Right>()("Right", { label: Schema.String }) {
  static states = States.make(() => [Only])
}
export class Only extends State.Atomic<Only>()("Only", { ok: Schema.Boolean }) {}
export const dashboard = Statechart.make(Board, { accepts: [Open, Close, Reset] })

const dispatch = Rules.of<typeof Dispatcher>()
export class Dispatcher extends State.Compound<Dispatcher>()("Dispatcher") {
  static states = States.make(() => [Choosing, Selected])
}
export class Choosing extends State.Atomic<Choosing>()("Choosing") {
  static rules = dispatch(this, ({ on }) => [
    on([Open, Close], ({ match }) =>
      match
        .tag("Open", (then) => then(Selected, ({ event }) => ({ label: event.text })))
        .tag("Close", (then) => then(Selected, ({ event }) => ({ label: event.code.toFixed() })))
        .exhaustive(),
    ),
  ])
}
export class Selected extends State.Atomic<Selected>()("Selected", { label: Schema.String }) {}
export const tagged = Statechart.make(Dispatcher, { accepts: [Open, Close] })

// A choice below the old depth-12 cut. The last mandatory descendant is still readable.
export class Depth0 extends State.Compound<Depth0>()("Depth0") {
  static states = States.make(() => [Depth1])
}
export class Depth1 extends State.Compound<Depth1>()("Depth1") {
  static states = States.make(() => [Depth2])
}
export class Depth2 extends State.Compound<Depth2>()("Depth2") {
  static states = States.make(() => [Depth3])
}
export class Depth3 extends State.Compound<Depth3>()("Depth3") {
  static states = States.make(() => [Depth4])
}
export class Depth4 extends State.Compound<Depth4>()("Depth4") {
  static states = States.make(() => [Depth5])
}
export class Depth5 extends State.Compound<Depth5>()("Depth5") {
  static states = States.make(() => [Depth6])
}
export class Depth6 extends State.Compound<Depth6>()("Depth6") {
  static states = States.make(() => [Depth7])
}
export class Depth7 extends State.Compound<Depth7>()("Depth7") {
  static states = States.make(() => [Depth8])
}
export class Depth8 extends State.Compound<Depth8>()("Depth8") {
  static states = States.make(() => [Depth9])
}
export class Depth9 extends State.Compound<Depth9>()("Depth9") {
  static states = States.make(() => [Depth10])
}
export class Depth10 extends State.Compound<Depth10>()("Depth10") {
  static states = States.make(() => [Depth11])
}
export class Depth11 extends State.Compound<Depth11>()("Depth11") {
  static states = States.make(() => [Depth12])
}
export class Depth12 extends State.Compound<Depth12>()("Depth12") {
  static states = States.make(() => [Depth13])
}
export class Depth13 extends State.Compound<Depth13>()("Depth13") {
  static states = States.make(() => [Depth14])
}
export class Depth14 extends State.Compound<Depth14>()("Depth14") {
  static states = States.make(() => [Depth15])
}
export class Depth15 extends State.Compound<Depth15>()("Depth15") {
  static states = States.make(() => [Depth16])
}
export class Depth16 extends State.Compound<Depth16>()("Depth16") {
  static states = States.make(() => [Chosen, Alternative])
}
export class Chosen extends State.Atomic<Chosen>()("Chosen") {}
export class Alternative extends State.Atomic<Alternative>()("Alternative") {}
export const deep = Statechart.make(Depth0)
export const mandatory = deep.select(
  Query.gen(function* () {
    return (yield* Depth16)._tag
  }),
)
export const leaf = deep.at(Chosen).select(
  Query.gen(function* () {
    return (yield* Depth0)._tag
  }),
)

export class Profile extends State.Atomic<Profile>()(
  "Profile",
  Schema.Struct({
    name: Schema.NonEmptyString,
    mutable: Schema.mutableKey(Schema.String),
    alias: Schema.optionalKey(Schema.String),
    age: Schema.FiniteFromString,
    enabled: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
  }).check(Schema.makeFilter((value) => value.age >= 0 || "NegativeAge")),
) {
  display() {
    return this.alias ?? this.name
  }
}
export const UserId = Symbol("UniqueUser")
export class Branded extends State.Atomic<Branded, { readonly [UserId]: true }>()("Waiting") {}

const Invalid = Schema.TaggedStruct("Invalid", { problem: Schema.String })
export const decision = Schema.Union([Open, Close, Invalid])
const decide = Rules.of<typeof Inbox>()
export class Inbox extends State.Compound<Inbox>()("Inbox") {
  static states = States.make(() => [Request, Display])
  static rules = decide(this, ({ on }) => [
    on(State.done(Request), ({ match }) =>
      match
        .tag(["Open", "Invalid"], (then) =>
          then(Display, ({ event }) => ({
            label: event.value._tag === "Open" ? event.value.text : event.value.problem,
          })),
        )
        .tag("Close", (then) => then(Display, ({ event }) => ({ label: event.value.code.toFixed() })))
        .exhaustive(),
    ),
  ])
}
export class Request extends State.Compound<Request>()("Request") {
  static states = States.make(() => [Editing, Answer])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = decide(this, ({ on }) => [on([Open, Close, Invalid], Answer, ({ event }) => event)])
}
export class Answer extends State.Done<Answer>()("Answer", decision) {}
export class Display extends State.Atomic<Display>()("Display", { label: Schema.String }) {}
export const inbox = Statechart.make(Inbox, { accepts: [Open, Close, Invalid] })

export class BoardAtBirth extends State.Compound<BoardAtBirth>()("BoardAtBirth") {
  static states = States.make(() => [Closed, Dashboard], { initial: () => Idle })
}
export const seeded = Statechart.make(BoardAtBirth, {
  accepts: [Open, Close, Reset],
  input: Schema.String,
  init: ({ input }) => [
    new Dashboard({ id: input }),
    new Left({ label: "left" }),
    new Idle({ count: 0 }),
    new Right({ label: "right" }),
    new Only({ ok: true }),
  ],
})

export const Pulse = Timer.relative("Pulse")
const monitoring = Rules.of<typeof Monitor>()
export class Monitor extends State.Parallel<Monitor>()("Monitor") {
  static states = States.make(() => [Clock, Watch])
}
export class Clock extends State.Atomic<Clock>()("Clock") {
  static rules = monitoring(this, ({ arm }) => [arm(Pulse)])
}
export class Watch extends State.Atomic<Watch>()("Watch") {
  static rules = monitoring(this, ({ on }) => [on(Pulse.Done)])
}
export const monitor = Statechart.make(Monitor)
