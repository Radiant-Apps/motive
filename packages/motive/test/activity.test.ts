import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Queue, Schema, Schedule } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Namespace,
  Retry,
  Rules,
  Runtime,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
} from "@radiantops/motive"
import { makeRuntime } from "../src/Memory.js"
import { waitFor } from "./contract.js"

const Mark = Schema.TaggedStruct("Mark", { digit: Schema.Int })
const Progress = Activity.make("Progress", { success: Schema.Void, sends: [Mark] })
const Block = Timer.relative("Block")
const mark = Rules.of<typeof Digits>()
class Digits extends State.Compound<Digits>()("Digits", {
  digits: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Writing, Written])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = mark(this, ({ invoke, arm, on }) => [
    invoke(Progress),
    arm(Block),
    on(Block.Done),
    on(Mark)
      .update(Digits, ({ target, event }) => ({ digits: target.digits + event.digit }))
      .restart(Block),
    on(Progress.Done, Written),
  ])
}
class Written extends State.Done<Written>()("Written") {}
const digits = Statechart.make(Digits)
it.effect(
  "discard acknowledges admission before a blocked step, preserving send order through Finish",
  () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>()
      const results: unknown[] = []
      let sets = 0
      yield* digits.register({
        activities: {
          Progress: ({ send }) =>
            Effect.gen(function* () {
              results.push(yield* send(Mark, { digit: 1 }, { discard: true }))
              results.push(yield* send(Mark.make({ digit: 2 }), { discard: true }))
              yield* Deferred.succeed(release, undefined)
              results.push(yield* send(Mark, { digit: 3 }))
              results.push(yield* send(Mark, { digit: 4 }, { discard: true }))
            }),
        },
        timers: { Block: () => (++sets === 1 ? 1000 : Effect.as(Deferred.await(release), 1000)) },
      })
      const client = (yield* digits.client)(Statechart.id("digits"))
      yield* client.start()
      const last = yield* client.awaitTerminal
      expect(last.states[0]).toMatchObject({ digits: "1234" })
      expect(last.seq).toBe(6)
      expect(results).toEqual([undefined, undefined, { outcome: "Handled" }, undefined])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("Activity payload fields named prefix and ast do not select the reference overload", () =>
  Effect.gen(function* () {
    const Path = Schema.TaggedStruct("Path", { prefix: Schema.String })
    const Tree = Schema.TaggedStruct("Tree", { ast: Schema.String })
    const Scan = Namespace.make("Scan", [
      Schema.TaggedStruct("File", { prefix: Schema.String, ast: Schema.String }),
    ])
    const events = [Path, Tree, Scan.File] as const
    const Parse = Activity.make("Parse", { success: Schema.Void, sends: events, emits: events })
    const rules = Rules.of<typeof Parser>()
    class Parser extends State.Compound<Parser>()("Parser", {
      log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
    }) {
      static states = States.make(() => [Reading, Finished])
    }
    class Reading extends State.Atomic<Reading>()("Reading") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Parse),
        on(Path).update(Parser, ({ target, event }) => ({ log: target.log + event.prefix })),
        on(Tree).update(Parser, ({ target, event }) => ({ log: target.log + event.ast })),
        on(Scan.File).update(Parser, ({ target, event }) => ({
          log: target.log + event.prefix + event.ast,
        })),
        on(Parse.Done, Finished),
      ])
    }
    class Finished extends State.Done<Finished>()("Finished") {}
    const chart = Statechart.make(Parser)
    const answers: unknown[] = []
    const emitted = yield* Queue.unbounded<string>()
    yield* chart.register({
      activities: {
        Parse: ({ send, emit }) =>
          Effect.gen(function* () {
            const path = Path.make({ prefix: "src/" })
            const tree = Tree.make({ ast: "root" })
            const file = { prefix: "lib/", ast: "leaf" }
            answers.push(yield* send(path))
            answers.push(yield* send(tree, { discard: true }))
            answers.push(yield* send(path, { discard: true }))
            answers.push(yield* send(tree))
            answers.push(yield* send(Scan.File, file))
            answers.push(yield* send(Scan.File, file, { discard: true }))
            yield* emit(path)
            yield* emit(tree)
            yield* emit(Scan.File, file)
          }),
      },
      emits: {
        Path: ({ event }) => Effect.asVoid(Queue.offer(emitted, event.prefix)),
        Tree: ({ event }) => Effect.asVoid(Queue.offer(emitted, event.ast)),
        Scan: { File: ({ event }) => Effect.asVoid(Queue.offer(emitted, event.prefix + event.ast)) },
      },
    })
    const client = (yield* chart.client)(Statechart.id("parser"))
    yield* client.start()
    expect((yield* client.awaitTerminal).states[0]).toMatchObject({
      log: "src/rootsrc/rootlib/leaflib/leaf",
    })
    const handled = { outcome: "Handled" }
    expect(answers).toEqual([handled, undefined, undefined, handled, handled, undefined])
    expect([...(yield* Queue.takeN(emitted, 3))].sort()).toEqual(["lib/leaf", "root", "src/"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const Again = Retry.make("Again", { input: Schema.Struct({ limit: Schema.Int }) })
const Counter = Activity.make("Counter", { success: Schema.Int, error: Schema.String })
const rule = Rules.of<typeof Attempts>()
class Attempts extends State.Compound<Attempts>()("Attempts") {
  static states = States.make(() => [Counting, Counted])
}
class Counting extends State.Atomic<Counting>()("Counting") {
  static rules = rule(this, ({ invoke, on }) => [
    invoke(Counter).retry(Again, () => ({ limit: 5 })),
    on(Counter.Done, Counted, ({ event }) => event.value),
    on(Counter.Error, Counted, () => -1),
  ])
}
class Counted extends State.Done<Counted>()("Counted", Schema.Int) {}
const attempts = Statechart.make(Attempts)
it.effect(
  "includeAttempt gives an operation per attempt and the first failure selects an Effectful policy once",
  () =>
    Effect.gen(function* () {
      const keys: string[] = [],
        policies: string[] = [],
        decisions: string[] = []
      const engine = yield* Engine.StatechartEngine
      yield* attempts.register({
        activities: {
          Counter: Counter.of({
            includeAttempt: true,
            handler: ({ idempotencyKey }) =>
              Effect.gen(function* () {
                const n = yield* Runtime.CurrentAttempt
                keys.push(idempotencyKey)
                return yield* Effect.fail(n === 1 ? "first" : "stop")
              }),
          }),
        },
        retries: {
          Again: ({ input, error, address }) =>
            Effect.sync(() => {
              policies.push(error + " @ " + address.occurrence)
              return {
                times: input.limit,
                schedule: Schedule.spaced(10),
                until: (message: string) =>
                  Effect.sync(() => {
                    decisions.push(message)
                    return message === "stop"
                  }),
              }
            }),
        },
      })
      yield* engine.start(attempts.name, "retries")
      yield* waitFor(engine, attempts.name, "retries", (s) => s.seq >= 2)
      yield* TestClock.adjust(10)
      const last = yield* engine.awaitTerminal(attempts.name, "retries")
      expect(last.value).toBe(-1)
      expect(policies).toEqual(["first @ Counter"])
      expect(keys).toHaveLength(2)
      expect(keys[0]).not.toEqual(keys[1])
      expect(decisions).toEqual(["first", "stop"])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("cancellation and supersession retire the schedule for exactly the displaced member", () =>
  Effect.gen(function* () {
    const Stop = Schema.TaggedStruct("Stop", { key: Schema.String })
    const Replace = Schema.TaggedStruct("Replace", { key: Schema.String })
    const work = Activity.make("Job", { success: Schema.Never, error: Schema.String }).each("Jobs")
    const retry = Retry.make("Backoff")
    const rules = Rules.of<typeof Jobs>()
    class Jobs extends State.Atomic<Jobs>()("Jobs") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(work, () => ["a", "b"]).retry(retry),
        on(work.MemberError),
        on(Stop).cancel(work, ({ event }) => event.key),
        on(Replace).restart(work, ({ event }) => event.key),
      ])
    }
    const chart = Statechart.make(Jobs, { accepts: [Stop, Replace] })
    const { driver, retryRefs } = makeRuntime(yield* Effect.scope)
    const instance = "owner"
    let calls = 0
    yield* driver.register(
      yield* chart.registration({
        activities: {
          Job: () =>
            Effect.suspend(() => {
              calls++
              return Effect.fail("again")
            }),
        },
        retries: { Backoff: () => Schedule.spaced(100) },
      }),
    )
    yield* driver.start(chart.name, instance)
    const waiting = yield* waitFor(driver, chart.name, instance, (s) =>
      s.activities.every((m) => m.status === "Retrying"),
    )
    const [a, b] = waiting.activities
    expect(new Set(retryRefs(waiting))).toEqual(new Set([a!.ref, b!.ref]))
    yield* driver.send(chart.name, instance, Stop.make({ key: "a" }))
    expect(retryRefs(waiting)).toEqual([b!.ref])
    yield* driver.send(chart.name, instance, Replace.make({ key: "b" }))
    const next = yield* waitFor(driver, chart.name, instance, (s) =>
      s.activities.some((m) => m.key === "b" && m.status === "Retrying"),
    )
    const ref = next.activities.find((m) => m.key === "b")!.ref
    expect(ref).not.toBe(b!.ref)
    expect(retryRefs(next)).toEqual([ref])
    yield* driver.send(chart.name, instance, Stop.make({ key: "b" }))
    expect(retryRefs(next)).toEqual([])
    yield* TestClock.adjust(200)
    expect(calls).toBe(3)
    expect((yield* driver.snapshot(chart.name, instance))._tag).toBe("Running")
  }),
)
