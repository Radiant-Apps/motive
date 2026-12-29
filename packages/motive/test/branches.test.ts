import { expect, it } from "vitest"
import { Cause, Effect, Result, Schema } from "effect"
import {
  Activity,
  Guard,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  check,
} from "@radiantops/motive"

const Ask = Schema.TaggedStruct("Ask", { allowed: Schema.Boolean })
const Authorized = Schema.TaggedStruct("Authorized", { who: Schema.String })
const Denied = Schema.TaggedStruct("Denied", {})
const Audit = Schema.TaggedStruct("Audit", { subject: Schema.String })
const decide = Rules.of<typeof Gate>()
class Gate extends State.Compound<Gate>()("Gate") {
  static states = States.make(() => [Known, Anonymous, Granted])
  static rules = decide(this, ({ on }) => [
    on(Ask, ({ match }) =>
      match
        .when(
          ({ event }) => !event.allowed,
          (then) => then.emit(Denied),
        )
        .when(Guard.active(Known), (then) =>
          then.raise(
            Authorized,
            Query.gen(function* () {
              return { who: (yield* Known).who }
            }),
          ),
        )
        .orElse((then) => then.emit(Denied)),
    ),
    on(Authorized, Granted, ({ event }) => event.who),
  ])
}
class Known extends State.Atomic<Known>()("Known", {
  who: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("owner"))),
}) {}
class Anonymous extends State.Atomic<Anonymous>()("Anonymous") {}
class Granted extends State.Done<Granted>()("Granted", Schema.String) {}
const chart = Statechart.make(Gate, { accepts: [Ask] })
it("a match arm can supply a private source and retain its guard proof", () => {
  const s = Effect.runSync(Simulator.make(chart))
  const declined = Result.getOrThrow(s.send(Ask.make({ allowed: false })))
  expect(declined.trace.at(-1)?.step?.plan).toMatchObject([{ _tag: "Emit", event: { _tag: "Denied" } }])
  expect(chart.published).toEqual([Denied])
  expect(Result.getOrThrow(s.send(Ask.make({ allowed: true }))).snapshot.value).toBe("owner")
  expect(check(chart).manifest.accepts).toEqual(["Ask"])
})

const Show = Schema.TaggedStruct("Show", { name: Schema.String })
const Hide = Schema.TaggedStruct("Hide", { id: Schema.Int })
const select = Rules.of<typeof Switch>()
class Switch extends State.Atomic<Switch>()("Switch") {
  static rules = select(this, ({ on }) => [
    on([Show, Hide], ({ match }) =>
      match
        .tag("Show", (then) => then.emit(Audit, ({ event }) => ({ subject: event.name })))
        .when(({ event }) => event.id === 0)
        .orElse((then) => then.emit(Audit, ({ event }) => ({ subject: String(event.id) }))),
    ),
  ])
}
const panel = Statechart.make(Switch, { accepts: [Show, Hide] })
it("subtracts handled tags from predicates, actions and the last arm", () => {
  const s = Effect.runSync(Simulator.make(panel))
  const one = Result.getOrThrow(s.send(Show.make({ name: "published" })))
  const zero = Result.getOrThrow(one.send(Hide.make({ id: 0 })))
  const next = Result.getOrThrow(zero.send(Hide.make({ id: 4 })))
  expect(one.trace.at(-1)?.step?.plan).toMatchObject([{ event: { subject: "published" } }])
  expect(zero.trace.at(-1)?.step?.plan).toEqual([])
  expect(next.trace.at(-1)?.step?.plan).toMatchObject([{ event: { subject: "4" } }])
})

const automatic = Rules.of<typeof Automatic>()
class Automatic extends State.Compound<Automatic>()("Automatic") {
  static states = States.make(() => [Before, After, Other])
}
class Before extends State.Atomic<Before>()("Before") {
  static rules = automatic(this, ({ always }) => [
    always(({ match }) =>
      match
        .when(
          ({ meta }) => meta.seq === 1,
          (then) => then(After),
        )
        .orElse((then) => then(Other)),
    ),
  ])
}
class After extends State.Atomic<After>()("After") {}
class Other extends State.Atomic<Other>()("Other") {}
it("lowers eventless matches to ordered always arms", () => {
  const chart = Statechart.make(Automatic)
  expect(Effect.runSync(Simulator.make(chart)).snapshot.configuration).toEqual(["", "After"])
  expect(check(chart).hasAlways).toBe(true)
})

it("narrows a single error struct whose tag has several possible values", () => {
  const Fault = Schema.Struct({ _tag: Schema.Literals(["Offline", "Declined"]), code: Schema.Int })
  const Charge = Activity.make("Charge", { success: Schema.Never, error: Fault })
  const rules = Rules.of<typeof Checkout>()
  class Checkout extends State.Compound<Checkout>()("Checkout") {
    static states = States.make(() => [Paying, Failed])
  }
  class Paying extends State.Atomic<Paying>()("Paying") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Charge),
      on(Charge.Error, ({ match }) =>
        match
          .tag("Declined", (then) => then(Failed, ({ event }) => event.error.code))
          .when(
            ({ event }) => event.error._tag === "Offline" && event.error.code > 0,
            (then) => then(Failed, ({ event }) => -event.error.code),
          )
          .orElse((then) => then(Failed, ({ event }) => event.error.code)),
      ),
    ])
  }
  class Failed extends State.Done<Failed>()("Failed", Schema.Int) {}
  const s = Effect.runSync(Simulator.make(Statechart.make(Checkout)))
  const reject = (fault: typeof Fault.Type) => Result.getOrThrow(s.reject(Charge, Cause.fail(fault)))
  expect(reject({ _tag: "Declined", code: 1 }).snapshot.value).toBe(1)
  expect(reject({ _tag: "Offline", code: 2 }).snapshot.value).toBe(-2)
  expect(reject({ _tag: "Offline", code: 0 }).snapshot.value).toBe(0)
})
