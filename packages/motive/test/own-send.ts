import { expect } from "vitest"
import { Deferred, Effect, Option, References, Schedule, Schema } from "effect"
import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Told = Schema.TaggedStruct("Told", {})
const Flip = Schema.TaggedStruct("Flip", {})
const Work = Activity.make("Work", { success: Schema.Void, sends: [Note], emits: [Told] })
const Bell = Timer.relative("Bell")
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Open, Shut])
  static rules = rules(this, ({ on }) => [
    on(Note).update(Desk, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
class Open extends State.Compound<Open>()("Open") {
  static states = States.make(() => [Quiet, Slow])
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done).update(Desk, ({ target }) => ({ log: target.log + "!" })),
    on(Note, Shut)
      .when(({ event }) => event.text === "shut")
      .update(Desk, ({ target }) => ({ log: target.log + "shut" })),
  ])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = rules(this, ({ on }) => [on(Flip, Slow)])
}
class Slow extends State.Atomic<Slow>()("Slow") {
  static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
class Shut extends State.Atomic<Shut>()("Shut") {}
const desk = Statechart.make(Desk, { accepts: [Flip] })

/** What the handler does with its first message, and what follows. */
export const plans = [
  { gives: "send", next: "finishes", log: "a!" },
  { gives: "send", next: "sends again", log: "ab!" },
  { gives: "emit", next: "sends again", log: "b!" },
] as const
type Tools = Activity.Arguments<typeof Work.spec>

/** Run `work` while the machine is busy with a slow step, which ends when
 * `work` calls `release`. Returns the log once it ends with `last` and the
 * machine has emitted `tells` events, which it delivers on its own time. */
const whileBusy = (
  last: string,
  work: (tools: Tools, release: Effect.Effect<unknown>) => Effect.Effect<unknown, Engine.MalformedEvent>,
  tells = 0,
) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const started = yield* Deferred.make<void>()
    const busy = yield* Deferred.make<void>()
    const free = yield* Deferred.make<void>()
    let runs = 0
    let told = 0
    yield* desk.register({
      emits: { Told: () => Effect.sync(() => told++) },
      timers: {
        Bell: () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(busy, undefined)
            yield* Deferred.await(free)
            return 3600000
          }),
      },
      activities: {
        Work: (tools) =>
          Effect.gen(function* () {
            runs++
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(busy)
            yield* work(tools, Deferred.succeed(free, undefined))
          }),
      },
    })
    yield* engine.start(desk.name, "one")
    yield* Deferred.await(started)
    yield* engine.send(desk.name, "one", Flip.make({}))
    const { log } = yield* engine.snapshot(desk.name, "one").pipe(
      Effect.map((frame) => Option.getOrThrow(frame.at(Desk))),
      Effect.repeat({
        until: ({ log }) => log.endsWith(last) && told >= tells,
        schedule: Schedule.spaced("20 millis"),
      }),
      Effect.timeout("8 seconds"),
    )
    expect(runs).toBe(1)
    expect(yield* ops.listParked(desk.name)).toEqual([])
    return { log, told }
  })
const gaveUp = <A, E>(message: Effect.Effect<A, E>) =>
  Effect.map(Effect.timeoutOption(message, "50 millis"), (answer) => expect(answer).toEqual(Option.none()))

/** A handler stops waiting for a message while the machine is busy. The machine
 * still gets this message and everything after it. */
export const givesUp = ({ gives, next, log }: (typeof plans)[number]) =>
  Effect.gen(function* () {
    const tells = gives === "emit" ? 1 : 0
    const seen = yield* whileBusy(
      "!",
      ({ send, emit }, release) =>
        Effect.gen(function* () {
          yield* gaveUp(gives === "send" ? send(Note.make({ text: "a" })) : emit(Told.make({})))
          yield* release
          if (next === "sends again") yield* send(Note.make({ text: "b" }))
        }),
      tells,
    )
    expect(seen).toEqual({ log, told: tells })
  })

/** Several sends in a row, of which the first can already leave the state. */
export const rows = [
  { title: "an Activity gives up on several sends in a row", texts: ["a", "b", "c", "d"], log: "abcd!" },
  { title: "a send that an Activity gave up on leaves its state", texts: ["shut", "b", "c"], log: "shut" },
]
/** A handler gives up on each of these sends. The machine takes them in order.
 * Those that arrive after it left the state are ignored and are no failure. */
export const inARow = ({ texts, log }: (typeof rows)[number]) =>
  Effect.gen(function* () {
    const seen = yield* whileBusy(log.slice(-1), ({ send }, release) =>
      Effect.andThen(
        Effect.forEach(texts, (text) => gaveUp(send(Note.make({ text })))),
        release,
      ),
    )
    expect(seen.log).toBe(log)
    yield* Effect.sleep("100 millis")
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const frame = yield* engine.snapshot(desk.name, "one")
    expect(Option.getOrThrow(frame.at(Desk)).log).toBe(log)
    expect(yield* ops.listParked(desk.name)).toEqual([])
  })

/** A handler gives up on eight sends that it makes at once. Every other one has
 * to yield after `ops` operations, so another can pass it at any point. */
export const atOnce = (ops: number) =>
  Effect.gen(function* () {
    const { log } = yield* whileBusy("!", ({ send }, release) =>
      Effect.andThen(
        Effect.forEach(
          ["a", "b", "c", "d", "e", "f", "g", "h"],
          (text, i) =>
            Effect.timeoutOption(send(Note.make({ text })), "100 millis").pipe(
              i % 2 ? (effect) => effect : Effect.provideService(References.MaxOpsBeforeYield, ops),
            ),
          { concurrency: "unbounded" },
        ),
        release,
      ),
    )
    expect(log.split("").sort().join("")).toBe("!abcdefgh")
    expect(log.endsWith("!")).toBe(true)
  })
/** Every point of a send at which it can yield. */
export const pauses = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
