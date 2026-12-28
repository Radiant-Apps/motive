import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Layer, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Runtime,
} from "@radiantops/motive"
import { waitFor } from "./contract.js"

const Unreadable = Schema.TaggedStruct("Unreadable", { key: Schema.String })
const Conflict = Schema.TaggedStruct("Conflict", { part: Schema.Int })
const Input = Resource.make("Input", {
  key: Schema.String,
  resource: Schema.String,
  acquisitionError: Unreadable,
}).pipe(Resource.consumeOnSuccess)
const Archive = Resource.make("Archive", {
  key: Schema.String,
  resource: Schema.String,
  material: Schema.Int,
  preparationError: Conflict,
})
const Fold = Activity.make("Fold", {
  input: Schema.Struct({ sources: Schema.Array(Input.Input) }),
  success: Schema.Struct({ parts: Schema.Array(Archive.Output) }),
})
const Again = Retry.make("Again")
const rules = Rules.of<typeof Processing>()
class Processing extends State.Compound<Processing>()("Processing") {
  static states = States.make(() => [Active, Completed, Failed])
  static rules = rules(this, ({ provide }) => [provide(Input), provide(Archive)])
}
class Active extends State.Atomic<Active>()("Active") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Fold, () => ({ sources: [Input.acquire("b"), Input.acquire("a"), Input.acquire("a")] })).retry(
      Again,
    ),
    on(Fold.Done, Completed, ({ event }) => event.value.parts),
    on(Fold.Error, Failed, ({ event }) => event.error),
  ])
}
class Completed extends State.Done<Completed>()("Completed", Schema.Array(Schema.String)) {}
class Failed extends State.Error<Failed>()(
  "Failed",
  Schema.Union([Conflict, Unreadable, Resource.Unavailable(Input), Resource.PublicationRefused(Archive)]),
) {}
const processing = Statechart.make(Processing)

function bookkeeping() {
  return {
    acquired: [] as string[],
    released: [] as string[],
    grants: [] as string[],
    handled: [] as string[],
    abandoned: [] as string[],
    prepared: [] as string[],
    settled: [] as string[],
    policies: [] as unknown[],
    ids: new Set<string>(),
    keys: new Set<string>(),
  }
}
type Journal = ReturnType<typeof bookkeeping>
function bind(
  j: Journal,
  fail: "acquire" | "prepare" | "retry" | "interrupt",
  entered: Deferred.Deferred<void>,
  abandon: (attempt: number) => Effect.Effect<void> = () => Effect.void,
) {
  const reader = Input.toLayer(
    Input.of({
      acquire: ({ key, grant }) =>
        Effect.gen(function* () {
          j.ids.add(grant.id)
          j.acquired.push(key + grant.attempt)
          if (key === "b" && (fail === "acquire" || (fail === "retry" && grant.attempt === 1)))
            return yield* Effect.fail(Unreadable.make({ key }))
          return key.toUpperCase()
        }),
      release: ({ key, exit }) =>
        Effect.sync(() => {
          j.released.push(key + ":" + exit._tag)
        }),
      releaseGrant: ({ grant, key, disposition }) =>
        Effect.sync(() => {
          j.grants.push(key + grant.attempt + ":" + disposition)
        }),
      settle: ({ _tag, key }) =>
        Effect.sync(() => {
          j.settled.push(_tag + ":" + key)
        }),
    }),
  )
  const writer = Archive.toLayer(
    Archive.of({
      prepare: ({ material, grant, path }) =>
        Effect.gen(function* () {
          j.prepared.push(path.join(".") + "=" + material)
          if (material === 3) {
            if (fail === "prepare" || (fail === "retry" && grant.attempt === 2))
              return yield* Effect.fail(Conflict.make({ part: material }))
            if (fail === "interrupt") {
              yield* Deferred.succeed(entered, undefined)
              return yield* Effect.never
            }
          }
          return "v" + material
        }),
      abandon: ({ grant, path }) =>
        Effect.suspend(() => {
          j.abandoned.push(grant.attempt + ":" + path.join("."))
          return abandon(j.abandoned.length)
        }),
      settle: ({ _tag, key, path }) =>
        Effect.sync(() => {
          j.settled.push(_tag + ":" + key + "@" + path.join("."))
        }),
    }),
  )
  return processing
    .register(
      {
        activities: {
          Fold: ({ input, idempotencyKey }) =>
            Effect.gen(function* () {
              j.keys.add(idempotencyKey)
              j.handled.push((yield* Runtime.CurrentAttempt) + ":" + input.sources.join(""))
              return { parts: [1, 1, 3] }
            }),
        },
        retries: {
          Again: ({ error }) => {
            j.policies.push(error)
            return { times: fail === "retry" ? 2 : 0 }
          },
        },
      },
      { redelivery: { maxAttempts: 3, schedule: (i: number) => 25 * 2 ** i } },
    )
    .pipe(Effect.provide(Layer.merge(reader, writer)))
}

it.effect(
  "unwinds partial acquisition and returns the typed acquisition error without calling the handler",
  () =>
    Effect.gen(function* () {
      const j = bookkeeping()
      yield* bind(j, "acquire", yield* Deferred.make<void>())
      const c = (yield* processing.client)(Statechart.id("acquire"))
      yield* c.start()
      expect((yield* c.awaitTerminal).cause).toEqual(Cause.fail(Unreadable.make({ key: "b" })))
      yield* TestClock.adjust(0)
      expect(j.acquired).toEqual(["a1", "b1"])
      expect(j.released).toEqual(["a:Failure"])
      expect(j.grants.sort()).toEqual(["a1:Failed", "b1:Failed"])
      expect(j.handled).toEqual([])
      expect(j.settled).toEqual([])
      expect(j.policies).toEqual([Unreadable.make({ key: "b" })])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("abandons the attempt once without keys when the third prepare fails", () =>
  Effect.gen(function* () {
    const j = bookkeeping()
    yield* bind(j, "prepare", yield* Deferred.make<void>())
    const c = (yield* processing.client)(Statechart.id("prepare"))
    yield* c.start()
    expect((yield* c.awaitTerminal).cause).toEqual(Cause.fail(Conflict.make({ part: 3 })))
    yield* TestClock.adjust(0)
    expect(j.handled).toEqual(["1:BAA"])
    expect(j.released).toEqual(["b:Success", "a:Success"])
    expect(j.prepared).toEqual(["parts.0=1", "parts.1=1", "parts.2=3"])
    expect(j.abandoned).toEqual(["1:"])
    expect(j.settled).toEqual([])
    expect(j.policies).toEqual([Conflict.make({ part: 3 })])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

for (const phase of ["prepare", "interrupt"] as const)
  it.effect("retries abandonment independently after " + phase, () =>
    Effect.gen(function* () {
      const j = bookkeeping()
      const entered = yield* Deferred.make<void>()
      const ops = yield* Engine.StatechartOps
      let cleaned = false
      yield* bind(j, phase, entered, (attempt) => {
        if (attempt < 3 || phase === "interrupt") return Effect.die("offline")
        cleaned = true
        return Effect.void
      })
      const c = (yield* processing.client)(Statechart.id(phase))
      yield* c.start()
      if (phase === "interrupt") {
        yield* Deferred.await(entered)
        yield* c.interrupt
      } else {
        expect((yield* c.awaitTerminal).cause).toEqual(Cause.fail(Conflict.make({ part: 3 })))
      }
      yield* TestClock.adjust(24)
      expect(j.abandoned).toEqual(["1:"])
      yield* TestClock.adjust(1)
      expect(j.abandoned).toEqual(["1:", "1:"])
      yield* TestClock.adjust(50)
      yield* TestClock.adjust(1000)
      expect(j.abandoned).toEqual(["1:", "1:", "1:"])
      expect(cleaned).toBe(phase === "prepare")
      expect(yield* ops.listParked(processing.name)).toEqual([])
      expect((yield* c.snapshot)._tag).toBe(phase === "prepare" ? "Error" : "Interrupted")
      expect(j.settled).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

it.effect("a child's exit retries abandonment without escalating or parking its parent", () =>
  Effect.gen(function* () {
    const Save = Activity.make("Save", { success: Archive.Output })
    const Leave = Schema.TaggedStruct("Leave", {})
    const rules = Rules.of<typeof Editor>()
    class Editor extends State.Compound<Editor>()("Editor") {
      static states = States.make(() => [Writing, Idle])
      static rules = rules(this, ({ provide }) => [provide(Archive)])
    }
    class Writing extends State.Atomic<Writing>()("Writing") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Save),
        on(Save.Done),
        on(Save.Error),
        on(Leave, Idle),
      ])
    }
    class Idle extends State.Atomic<Idle>()("Idle") {}
    const editor = Statechart.make(Editor, { accepts: [Leave] })
    class Desk extends State.Atomic<Desk>()("Desk") {
      static rules = Rules.of<typeof Desk>()(this, ({ spawn }) => [spawn(editor)])
    }
    const desk = Statechart.make(Desk)
    let attempts = 0
    const staged = yield* Deferred.make<void>()
    const provider = Archive.toLayer({
      prepare: () => Effect.andThen(Deferred.succeed(staged, undefined), Effect.never),
      abandon: () => Effect.suspend(() => (++attempts === 1 ? Effect.die("offline") : Effect.void)),
      settle: () => Effect.die("unexpected publication"),
    })
    yield* editor
      .register(
        { activities: { Save: () => Effect.succeed(1) } },
        { redelivery: { maxAttempts: 2, schedule: () => 100 } },
      )
      .pipe(Effect.provide(provider))
    yield* desk.register()
    const parent = (yield* desk.client)(Statechart.id("desk"))
    yield* parent.start()
    yield* Deferred.await(staged)
    const child = yield* parent.child(editor)
    yield* child.send.Leave()
    yield* TestClock.adjust(99)
    expect(attempts).toBe(1)
    yield* TestClock.adjust(1)
    expect(attempts).toBe(2)
    expect(yield* (yield* Engine.StatechartOps).listParked(desk.name)).toEqual([])
    expect((yield* child.snapshot)._tag).toBe("Running")
    expect((yield* parent.snapshot)._tag).toBe("Running")
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("reacquires distinct grants on retry, consumes only on success and publishes by path", () =>
  Effect.gen(function* () {
    const j = bookkeeping()
    yield* bind(j, "retry", yield* Deferred.make<void>())
    const c = (yield* processing.client)(Statechart.id("retry"))
    yield* c.start()
    yield* TestClock.adjust(1)
    expect((yield* c.awaitTerminal).value).toEqual(["v1", "v1", "v3"])
    yield* TestClock.adjust(0)
    expect(j.ids.size).toBe(6)
    expect(j.keys.size).toBe(1)
    expect(j.policies).toEqual([Unreadable.make({ key: "b" })])
    expect(j.handled).toEqual(["2:BAA", "3:BAA"])
    expect(j.abandoned).toEqual(["2:"])
    expect(j.grants.sort()).toEqual([
      "a1:Failed",
      "a2:Failed",
      "a3:Succeeded",
      "b1:Failed",
      "b2:Failed",
      "b3:Succeeded",
    ])
    expect(j.settled.sort()).toEqual([
      "Consume:a",
      "Consume:b",
      "Publish:v1@parts.0",
      "Publish:v1@parts.1",
      "Publish:v3@parts.2",
    ])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("interrupting preparation abandons staged material and cannot authorize consumption", () =>
  Effect.gen(function* () {
    const j = bookkeeping(),
      entered = yield* Deferred.make<void>()
    yield* bind(j, "interrupt", entered)
    const c = (yield* processing.client)(Statechart.id("interrupt"))
    yield* c.start()
    yield* Deferred.await(entered)
    yield* c.interrupt
    yield* TestClock.adjust(0)
    expect((yield* c.snapshot)._tag).toBe("Interrupted")
    expect(j.abandoned).toEqual(["1:"])
    expect(j.settled).toEqual([])
    expect(j.grants.sort()).toEqual(["a1:Interrupted", "b1:Interrupted"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("retain restores a fresh grant for the same key without a Consume operation", () =>
  Effect.gen(function* () {
    const Retained = Input.pipe(Resource.retain)
    const Read = Activity.make("Read", {
      input: Schema.Struct({ value: Retained.Input }),
      success: Schema.String,
    })
    const Next = Schema.TaggedStruct("Next", {})
    const rules = Rules.of<typeof Reader>()
    class Reader extends State.Atomic<Reader>()("Reader", { seen: Schema.optionalKey(Schema.String) }) {
      static rules = rules(this, ({ provide, invoke, on }) => [
        provide(Retained),
        invoke(Read, () => ({ value: Retained.acquire("a") })),
        on(Read.Done).update(Reader, ({ event }) => ({ seen: event.value })),
        on(Read.Error),
        on(Next, Reader).reenter(),
      ])
    }
    const chart = Statechart.make(Reader, { accepts: [Next] })
    const ids = new Set<string>(),
      consumed: string[] = []
    yield* chart.register({ activities: { Read: ({ input }) => Effect.succeed(input.value) } }).pipe(
      Effect.provide(
        Retained.toLayer(
          Retained.of({
            acquire: ({ key, grant }) =>
              Effect.sync(() => {
                ids.add(grant.id)
                return key
              }),
            release: ({ exit }) =>
              Effect.sync(() => {
                expect(Exit.isSuccess(exit)).toBe(true)
              }),
            releaseGrant: () => Effect.void,
            settle: ({ key }) =>
              Effect.sync(() => {
                consumed.push(key)
              }),
          }),
        ),
      ),
    )
    const engine = yield* Engine.StatechartEngine
    const c = (yield* chart.client)(Statechart.id("retain"))
    yield* c.start()
    const read = () =>
      waitFor(engine, chart.name, c.id, (s) => Option.getOrThrow(s.at(Reader)).seen === "a")
    yield* read()
    yield* c.send.Next()
    yield* read()
    expect(ids.size).toBe(2)
    expect(consumed).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)
