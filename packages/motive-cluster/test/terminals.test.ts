import { Cause, Effect, Schema, SchemaTransformation } from "effect"
import { expect, it } from "vitest"
import { Activity, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Snapshot, type Registration } from "@radiantops/motive/driver"
import { database } from "../../motive-storage/test/backend.js"
import { decodeFrame, encodeFrame } from "../src/Codec.js"
import { Registry } from "../src/Runtime.js"
import { layerSingle } from "../src/index.js"

const Go = Schema.TaggedStruct("Go", {})
const EmptyGo = Schema.TaggedStruct("Skip", {})
class Empty extends State.Done<Empty>()("Empty") {}
class Num extends State.Done<Num>()("Num", Schema.Int) {}
const left = Rules.of<typeof First>()
class First extends State.Compound<First>()("First") {
  static states = States.make(() => [A, Empty, Num])
}
class A extends State.Atomic<A>()("A") {
  static rules = left(this, ({ on }) => [on(Go, Num, () => 3), on(EmptyGo, Empty)])
}
const right = Rules.of<typeof Last>()
class Last extends State.Compound<Last>()("Last") {
  static states = States.make(() => [B, Num, Empty])
}
class B extends State.Atomic<B>()("B") {
  static rules = right(this, ({ on }) => [on(Go, Num, () => 5), on(EmptyGo, Empty)])
}
const first = Statechart.contract({
  name: "First",
  output: Schema.Union([Schema.Void, Schema.Int]),
  error: Schema.Never,
  accepts: [Go, EmptyGo],
}).make(First)
const last = Statechart.make(Last, { accepts: [Go, EmptyGo] })
const sum = Rules.of<typeof Parent>()
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [Collect, Num])
}
class Collect extends State.Atomic<Collect>()("Collect", {
  total: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = sum(this, ({ spawn, entry, on, always }) => [
    spawn(first),
    spawn(last),
    entry().send(first.events.Go).send(last.events.Go),
    on(first.Done).update(Collect, ({ state, event }) => ({ total: state.total + (event.value ?? 0) })),
    on(last.Done).update(Collect, ({ state, event }) => ({ total: state.total + (event.value ?? 0) })),
    always(Num, ({ state }) => state.total).when(({ state }) => state.total === 8),
  ])
}
const parent = Statechart.make(Parent)

const Again = Retry.make("Again", { version: "one" })
const Task = Activity.make("Task", { success: Schema.Never, error: Schema.FiniteFromString })
const request = Rules.of<typeof Request>()
class Request extends State.Compound<Request>()("Request") {
  static states = States.make(() => [Try, Empty, Num])
}
class Try extends State.Atomic<Try>()("Try") {
  static rules = request(this, ({ invoke, on }) => [
    invoke(Task).retry(Again),
    on(Task.Error, Num, ({ event }) => event.error),
  ])
}
const retry = Statechart.make(Request)
const plain = Rules.of<typeof Plain>()
class Plain extends State.Atomic<Plain>()("Plain") {
  static rules = plain(this, ({ invoke, on }) => [invoke(Task), on(Task.Error).escalate()])
}
const scalar = Statechart.make(Plain)

function phase(
  prefix: string,
  registrations: readonly Registration[],
  run: (engine: Engine.Driver) => Effect.Effect<void, Engine.Fault>,
) {
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    for (const reg of registrations) yield* engine.register(reg)
    yield* run(engine)
  }).pipe(Effect.provide(layerSingle({ clusterPrefix: prefix + "_c" }), { local: true }))
}
it("round-trips empty and valued finals in both orders through replies, child exits, retry exhaustion and cold reads", async () => {
  const prefix = "terminal_union"
  await Effect.runPromise(
    Effect.gen(function* () {
      const attempts: number[] = []
      const registrations = [
        yield* first.registration(),
        yield* last.registration(),
        yield* parent.registration(),
        yield* retry.registration({
          activities: {
            Task: () =>
              Effect.gen(function* () {
                const n = yield* Engine.CurrentAttempt
                attempts.push(n)
                return yield* Effect.fail(n)
              }),
          },
          retries: { Again: () => ({ times: 1 }) },
        }),
        yield* scalar.registration({ activities: { Task: () => Effect.fail(17) } }),
      ]
      const verify = (engine: Engine.Driver) =>
        Effect.gen(function* () {
          for (const [name, value] of [
            [first.name, 3],
            [last.name, 5],
          ] as const) {
            expect((yield* engine.snapshot(name, "number")).value).toBe(value)
            const empty = yield* engine.snapshot(name, "empty")
            expect(empty._tag).toBe("Done")
            expect(empty.value).toBeUndefined()
          }
          expect((yield* engine.awaitTerminal(parent.name, "one")).value).toBe(8)
          expect((yield* engine.awaitTerminal(retry.name, "one")).value).toBe(2)
          expect((yield* engine.awaitTerminal(scalar.name, "one")).cause).toEqual(Cause.fail(17))
        })
      yield* phase(prefix, registrations, (engine) =>
        Effect.gen(function* () {
          for (const [name, value] of [
            [first.name, 3],
            [last.name, 5],
          ] as const) {
            yield* engine.start(name, "number")
            const result = yield* engine.send(name, "number", Go.make({}))
            expect("result" in result && result.result.snapshot.value).toBe(value)
            yield* engine.start(name, "empty")
            yield* engine.send(name, "empty", EmptyGo.make({}))
          }
          for (const name of [parent.name, retry.name, scalar.name]) yield* engine.start(name, "one")
          yield* verify(engine)
        }),
      )
      yield* phase(prefix, registrations, verify)
      expect(attempts).toEqual([1, 2])
    }).pipe(Effect.provide(database({ prefix })), Effect.timeout("12 seconds")),
  )
}, 15000)

class Problem extends Schema.Class<Problem, { readonly brand: unique symbol }>("Problem")({
  n: Schema.FiniteFromString,
  detail: Schema.String,
}) {
  plus() {
    return this.n + 1
  }
}
const problem = new Problem({ n: 41, detail: "detail".repeat(512) })
class Broken extends State.Error<Broken>()("Broken", Problem) {}
const directRules = Rules.of<typeof Direct>()
class Direct extends State.Compound<Direct>()("Direct") {
  static states = States.make(() => [Ready, Broken])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = directRules(this, ({ on }) => [on(Go, Broken, () => problem)])
}
const nestedRules = Rules.of<typeof Nested>()
class Nested extends State.Compound<Nested>()("Nested") {
  static states = States.make(() => [Inner])
}
class Inner extends State.Compound<Inner>()("Inner") {
  static states = States.make(() => [Start, Broken])
  static rules = nestedRules(this, ({ on }) => [on(State.error(Inner)).escalate()])
}
class Start extends State.Atomic<Start>()("Start") {
  static rules = nestedRules(this, ({ on }) => [on(Go, Broken, () => problem)])
}
const direct = Statechart.make(Direct, { accepts: [Go] })
const nested = Statechart.make(Nested, { accepts: [Go] })
const Work = Activity.make("Work", { success: Schema.Never, error: Problem })
const raise = Rules.of<typeof Invoke>()
class Invoke extends State.Atomic<Invoke>()("Invoke") {
  static rules = raise(this, ({ invoke, on }) => [invoke(Work), on(Work.Error).escalate()])
}
const invoke = Statechart.make(Invoke)
const handle = Rules.of<typeof Handled>()
class Handled extends State.Compound<Handled>()("Handled") {
  static states = States.make(() => [Working, Num])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = handle(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Error, Num, ({ event }) => event.error.plus()),
  ])
}
const handled = Statechart.make(Handled)
const supervise = Rules.of<typeof Supervisor>()
class Supervisor extends State.Compound<Supervisor>()("Supervisor") {
  static states = States.make(() => [Watch, Num])
}
class Watch extends State.Atomic<Watch>()("Watch") {
  static rules = supervise(this, ({ spawn, on }) => [
    spawn(invoke),
    on(invoke.Error, Num, ({ event }) => event.error.plus()),
  ])
}
const supervisor = Statechart.make(Supervisor)
it("preserves the boundary codec for direct, nested, handled, escalated and child failures on both owners", async () => {
  const prefix = "terminal_errors"
  await Effect.runPromise(
    Effect.gen(function* () {
      const handlers = { activities: { Work: () => Effect.fail(problem) } }
      const registrations = [
        yield* direct.registration(),
        yield* nested.registration(),
        yield* invoke.registration(handlers),
        yield* handled.registration(handlers),
        yield* supervisor.registration(),
      ]
      const verify = (engine: Engine.Driver) =>
        Effect.gen(function* () {
          for (const name of [handled.name, supervisor.name])
            expect((yield* engine.awaitTerminal(name, "one")).value).toBe(42)
          for (const name of [direct.name, nested.name, invoke.name]) {
            const frame = yield* engine.awaitTerminal(name, "one")
            expect(frame._tag).toBe(name === direct.name ? "Error" : "Escalated")
            const reason = frame.cause?.reasons.find(Cause.isFailReason)
            expect(reason?.error instanceof Problem && reason.error.plus()).toBe(42)
            const rows = yield* engine.timeline(name, "one")
            expect(rows.entries.at(-1)?.snapshot).toMatchObject({
              cause: [{ _tag: "Fail", error: { n: "41", detail: problem.detail } }],
            })
          }
        })
      yield* phase(prefix, registrations, (engine) =>
        Effect.gen(function* () {
          for (const reg of registrations) yield* engine.start(reg.program.chart.name, "one")
          for (const name of [direct.name, nested.name]) yield* engine.send(name, "one", Go.make({}))
          yield* verify(engine)
        }),
      )
      yield* phase(prefix, registrations, verify)
    }).pipe(Effect.provide(database({ prefix })), Effect.timeout("12 seconds")),
  )
}, 15000)

it("keeps Fail, Die, interruption and duplicate reasons distinct in the escalated wire codec", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const registry = new Registry(yield* Effect.scope)
        const reg = yield* nested.registration()
        const cause = Cause.fromReasons([
          Cause.makeFailReason(problem),
          Cause.makeDieReason(new Error("oops")),
          Cause.makeInterruptReason(7),
          Cause.makeFailReason(problem),
        ])
        const s = new Snapshot.Frame(reg.program, "one", 2, [], {}, Snapshot.empty, "Escalated", cause)
        const wire = yield* encodeFrame(registry, reg, s, {})
        const frame = yield* decodeFrame(registry, reg, "one", 2, wire, [], {})
        expect(frame.cause?.reasons.map((r) => r._tag)).toEqual(["Fail", "Die", "Interrupt", "Fail"])
        expect(
          frame.cause?.reasons
            .filter(Cause.isFailReason)
            .map((r) => r.error instanceof Problem && r.error.plus()),
        ).toEqual([42, 42])
        expect(frame.cause?.reasons.find(Cause.isDieReason)?.defect).toMatchObject({ message: "oops" })
      }),
    ),
  )
})

it("rejects a lossy terminal before it can replace the last readable head", async () => {
  const lossy = Schema.Int.pipe(
    Schema.decodeTo(
      Schema.Int,
      SchemaTransformation.transform({
        decode: (n) => n,
        encode: (n) => n + 1,
      }),
    ),
  )
  const rules = Rules.of<typeof Lossy>()
  class Lossy extends State.Compound<Lossy>()("Lossy") {
    static states = States.make(() => [Before, After])
  }
  class Before extends State.Atomic<Before>()("Before") {
    static rules = rules(this, ({ on }) => [on(Go, After, () => 1)])
  }
  class After extends State.Done<After>()("After", lossy) {}
  const chart = Statechart.make(Lossy, { accepts: [Go] })
  await Effect.runPromise(
    Effect.gen(function* () {
      const reg = yield* chart.registration()
      yield* phase("lossy", [reg], (engine) =>
        Effect.gen(function* () {
          yield* engine.start(chart.name, "one")
          const failure = yield* Effect.flip(engine.send(chart.name, "one", Go.make({}))).pipe(Effect.orDie)
          expect(failure).toMatchObject({ _tag: "StepDefect", phase: "Decision" })
          expect((yield* engine.snapshot(chart.name, "one")).seq).toBe(1)
        }),
      )
    }).pipe(Effect.provide(database({ prefix: "lossy" })), Effect.timeout("5 seconds")),
  )
})
