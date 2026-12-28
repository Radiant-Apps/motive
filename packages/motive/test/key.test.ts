import { captureRegistration } from "../src/Runtime.js"
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Layer, Schema, SchemaGetter } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"

class Lower extends Context.Service<Lower, (s: string) => string>()("Lower") {}
const key = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((s) => s),
    encode: SchemaGetter.transformEffect((s: string) => Effect.map(Lower, (f) => f(s))),
  }),
)
const File = Resource.make("File", { key, resource: Schema.Int })
const read = File.Input.pipe(Resource.wait)
const Inspect = Activity.make("Inspect", {
  input: Schema.Struct({ first: read, second: read }),
  success: Schema.Void,
})
const Other = Inspect.as("Other")
const Refresh = Schema.TaggedStruct("Refresh", {})
const rules = Rules.of<typeof Files>()
class Files extends State.Atomic<Files>()("Files") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(File, { exclusive: true, capacity: 2 }),
    invoke(Inspect, () => ({ first: File.acquire("Case"), second: File.acquire("case") })),
    invoke(Other, () => ({ first: File.acquire("CASE"), second: File.acquire("case") })),
    on([Inspect.Done, Other.Done]),
    on([Inspect.Error, Other.Error]),
    on(Refresh),
  ])
}
const files = Statechart.make(Files, { accepts: [Refresh] })
it.effect(
  "exclusive admission uses encoded identity and acquires an equivalent pair once at both decoded paths",
  () =>
    Effect.gen(function* () {
      const encodings: string[] = [],
        acquired: string[] = [],
        values: number[][] = []
      const stop = yield* Deferred.make<void>()
      const recipes = Layer.merge(
        File.toLayer(
          File.of({
            acquire: ({ key }) =>
              Effect.sync(() => {
                acquired.push(key)
                return acquired.length
              }),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
        Layer.succeed(Lower)((s) => {
          encodings.push(s)
          return s.toLowerCase()
        }),
      )
      yield* files
        .register({
          activities: {
            Inspect: ({ input }) =>
              Effect.gen(function* () {
                values.push([input.first, input.second])
                if (input.first === 1) yield* Deferred.await(stop)
              }),
          },
        })
        .pipe(Effect.provide(recipes))
      const c = (yield* files.client)(Statechart.id("folder"))
      yield* c.start()
      yield* TestClock.adjust(0)
      expect(encodings).toEqual(["Case", "case", "CASE", "case"])
      const e = yield* Engine.StatechartEngine
      const ledger = yield* e.resourceLedger(files.name, c.id)
      const entries = ledger.providers[0]!.ledger.entries
      expect(entries.map((x) => [x.key, x.keyId, x.status])).toEqual([
        ["Case", '$"case"', "Granted"],
        ["CASE", '$"case"', "Waiting"],
      ])
      expect(acquired).toEqual(["Case"])
      expect(values).toEqual([[1, 1]])
      yield* Deferred.succeed(stop, undefined)
      yield* TestClock.adjust(0)
      expect(acquired).toEqual(["Case", "CASE"])
      expect(values).toEqual([
        [1, 1],
        [2, 2],
      ])
      expect((yield* c.snapshot).activities).toHaveLength(0)
    }).pipe(Effect.provide(Engine.layerMemory)),
)
const Direct = Resource.make("Direct", { key: Schema.FiniteFromString, resource: Schema.String })
const Use = Activity.make("Use", { input: Schema.Struct({ n: Direct.Input }), success: Schema.Void })
const go = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = go(this, ({ invoke, on, provide }) => [
    provide(Direct),
    invoke(Use, () => ({ n: Direct.acquire(42) })),
    on(Use.Done),
    on(Use.Error),
  ])
}
it.effect("the simulator encodes transformed keys without replacing their decoded value", () =>
  Effect.gen(function* () {
    const sim = yield* Simulator.make(Statechart.make(Owner))
    expect(sim.snapshot.activities[0]?.claims).toMatchObject([{ key: 42, keyId: '$"42"' }])
  }),
)

for (const development of [false, true])
  it.effect("preserves transformed and serviceful provider keys, development=" + development, () =>
    Effect.gen(function* () {
      const direct = Statechart.make(Owner)
      const numbers: number[] = []
      const encoded: string[] = []
      const release = () => Effect.void
      yield* direct.register({ activities: { Use: () => Effect.never } }).pipe(
        Effect.provide(
          Direct.toLayer({
            acquire: ({ key }) =>
              Effect.sync(() => {
                numbers.push(key)
                return String(key)
              }),
            release,
            releaseGrant: release,
          }),
        ),
      )
      yield* files.register({ activities: { Inspect: () => Effect.never } }).pipe(
        Effect.provide(File.toLayer({ acquire: () => Effect.succeed(1), release, releaseGrant: release })),
        Effect.provideService(Lower, (s) => {
          encoded.push(s)
          return s.toLowerCase()
        }),
      )
      const numeric = (yield* direct.client)(Statechart.id("number"))
      const folder = (yield* files.client)(Statechart.id("folder"))
      yield* numeric.start()
      yield* folder.start()
      yield* TestClock.adjust(0)
      expect(numbers).toEqual([42])
      expect((yield* numeric.snapshot).activities[0]!.claims).toMatchObject([{ key: 42, keyId: '$"42"' }])
      expect(encoded).toEqual(["Case", "case", "CASE", "case"])
      encoded.length = 0
      // This fold retains both claims without encoding anything itself.
      yield* folder.send.Refresh()
      expect(encoded).toEqual(development ? ["Case", "case", "CASE"] : [])
      expect((yield* folder.snapshot).activities).toMatchObject([
        { status: "Running", claims: [{ keyId: '$"case"' }] },
        { status: "Waiting", claims: [{ keyId: '$"case"' }] },
      ])
    }).pipe(Effect.provide(development ? Engine.layerMemoryWith({ development }) : Engine.layerMemory)),
  )

it("rejects empty and incomplete provider recipes even through dynamic calls", () => {
  for (const recipe of [
    {},
    { acquire: () => Effect.succeed(1) },
    { prepare: () => Effect.succeed("bad"), settle: () => Effect.void },
  ])
    expect(() => Reflect.apply(File.toLayer, File, [recipe])).toThrow(
      /ResourceHooks|ResourceHandlersRequired/,
    )
})
it.effect("requires the actual operation set at activation", () =>
  Effect.gen(function* () {
    const wrong = Direct.toLayer({ settle: () => Effect.void })
    const engine = yield* Engine.StatechartEngine
    const chart = Statechart.make(Owner)
    yield* engine.register(
      yield* captureRegistration(chart, { activities: { Use: () => Effect.void } }).pipe(
        Effect.provide(wrong),
      ),
    )
    expect((yield* Effect.flip(engine.start(chart.name, "x")))._tag).toBe("InvalidRegistrable")
    expect((yield* engine.timeline(chart.name, "x")).entries).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)
it.effect(
  "acknowledge checks both decoded fields and encodes under the provider services before commit",
  () =>
    Effect.gen(function* () {
      const checked = key.check(Schema.isMinLength(1))
      const R = Resource.make("Erasable", { key: checked, resource: Schema.String }).pipe(
        Resource.eraseOnAcknowledged(checked),
      )
      const Erase = Schema.TaggedStruct("Erase", { key: Schema.String, evidence: Schema.String })
      const r = Rules.of<typeof Document>()
      class Document extends State.Atomic<Document>()("Document") {
        static rules = r(this, ({ on, provide }) => [
          provide(R),
          on(Erase).acknowledge(R, ({ event }) => ({ key: event.key, evidence: event.evidence })),
        ])
      }
      const c = Statechart.make(Document, { accepts: [Erase] })
      const calls: string[] = [],
        delivered: unknown[] = []
      yield* c.register().pipe(
        Effect.provide(
          R.toLayer({
            settle: (op) =>
              Effect.sync(() => {
                delivered.push(op)
              }),
          }),
        ),
        Effect.provideService(Lower, (s) => {
          calls.push(s)
          return s.toLowerCase()
        }),
      )
      const e = yield* Engine.StatechartEngine
      yield* e.start(c.name, "ack")
      for (const [k, v] of [
        ["", "yes"],
        ["Key", ""],
      ] as const)
        expect(
          (yield* Effect.flip(e.send(c.name, "ack", { _tag: "Erase", key: k, evidence: v })))._tag,
        ).toBe("StepDefect")
      expect((yield* e.snapshot(c.name, "ack")).seq).toBe(1)
      calls.length = 0
      yield* e.send(c.name, "ack", { _tag: "Erase", key: "Key", evidence: "Proof" })
      yield* TestClock.adjust(0)
      expect(calls).toEqual(["Key", "Proof"])
      expect(delivered).toMatchObject([
        { _tag: "Acknowledge", key: "Key", keyId: '$"key"', evidence: "Proof" },
      ])
    }).pipe(Effect.provide(Engine.layerMemory)),
)
