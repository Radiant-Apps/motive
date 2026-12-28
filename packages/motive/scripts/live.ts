import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFileSync } from "node:fs"
import { Deferred, Effect, Option, Schema, Stream } from "effect"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  StatechartEngine as Engine,
  Timer,
} from "../dist/index.js"

// Exercise the real scheduler, grant queue and scoped provider, alongside the
// Lamp's decision-only hot path. The next request waits for both completions
// and the grant release. No artificial provider or network delay is added.
const Run = Schema.TaggedStruct("Run", {})
const wake = Timer.relative("Wake")
const permit = Resource.make("Permit", { key: Schema.String, resource: Schema.Int })
const work = Activity.make("Work", {
  input: Schema.Struct({ value: permit.Input }),
  success: Schema.Int,
})
const rules = Rules.of<typeof Live>()
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
class Live extends State.Compound<Live>()("Live", { completed: zero }) {
  static states = States.make(() => [Idle, Busy])
  static rules = rules(this, ({ provide }) => [provide(permit, { capacity: 1 })])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Run, Busy)])
}
class Busy extends State.Atomic<Busy>()("Busy", { value: zero, fired: zero }) {
  static rules = rules(this, ({ on, always, invoke, arm }) => [
    invoke(work, () => ({ value: permit.acquire("shared") })),
    arm(wake),
    on(work.Done).update(Busy, ({ event }) => ({ value: event.value })),
    on(work.Error).escalate(),
    on(wake.Done).update(Busy, () => ({ fired: 1 })),
    always(Idle)
      .when(({ state }) => state.value === 42 && state.fired === 1)
      .update(Live, ({ target }) => ({ completed: target.completed + 1 })),
  ])
}
const chart = Statechart.make(Live, { accepts: [Run] })
const wire = Object.freeze({ _tag: "Run" })
const cycles = Number(process.env.MOTIVE_CYCLES ?? 2000)
const rounds = Number(process.env.MOTIVE_ROUNDS ?? 5)
const warmups = Number(process.env.MOTIVE_LIVE_WARMUP ?? 300)
for (const n of [cycles, rounds, warmups]) assert(Number.isSafeInteger(n) && n > 0)
const round = (n: number) => Math.round(n * 1000) / 1000

function sample(trace: boolean) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const driver = yield* Engine.StatechartEngine
      const name = chart.name,
        id = "worker"
      const calls = { acquire: 0, activity: 0, arm: 0, release: 0, releaseGrant: 0 }
      let released: Deferred.Deferred<void>
      const provider = permit.toLayer(
        permit.of({
          acquire: ({ key }) =>
            Effect.sync(() => {
              assert.equal(key, "shared")
              calls.acquire++
              return 41
            }),
          release: ({ value, exit }) =>
            Effect.sync(() => {
              assert.equal(exit._tag, "Success")
              assert.equal(value, 41)
              calls.release++
            }),
          releaseGrant: ({ disposition }) =>
            Effect.gen(function* () {
              assert.equal(disposition, "Succeeded")
              calls.releaseGrant++
              yield* Deferred.succeed(released, undefined)
            }),
        }),
      )
      yield* chart
        .register({
          timers: {
            Wake: () => {
              calls.arm++
              return 0
            },
          },
          activities: {
            Work: ({ input }) =>
              Effect.sync(() => {
                calls.activity++
                return input.value + 1
              }),
          },
        })
        .pipe(Effect.provide(provider))
      yield* driver.start(name, id)
      const ready = driver.changes(name, id).pipe(
        Stream.filter(
          ({ snapshot }) => snapshot._tag !== "Running" || snapshot.configuration.includes("Idle"),
        ),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      )
      const times = new Float64Array(cycles)
      let start = 0
      for (let i = -warmups; i < cycles; i++) {
        if (i === 0) start = performance.now()
        const at = performance.now()
        released = yield* Deferred.make<void>()
        const ack = yield* driver.send(name, id, wire)
        assert.equal(ack.outcome, "Handled")
        assert(ack && "result" in ack)
        assert.equal(!!ack.result.trace, trace)
        const { snapshot } = yield* ready
        assert.equal(snapshot._tag, "Running")
        assert.equal(snapshot.seq, ack.meta.seq + 2)
        assert(snapshot.states[0] instanceof Live)
        assert.equal(snapshot.states[0].completed, i + warmups + 1)
        yield* Deferred.await(released)
        if (i >= 0) times[i] = (performance.now() - at) * 1000
      }
      const elapsed = performance.now() - start
      times.sort()
      for (const n of Object.values(calls)) assert.equal(n, cycles + warmups)
      const last = yield* driver.resourceLedger(name, id)
      assert.equal(last.snapshot.seq, 1 + 3 * (cycles + warmups))
      assert.equal(last.snapshot.timers.length, 0)
      assert.equal(last.snapshot.activities.length, 0)
      assert.equal(last.providers[0]!.ledger.entries.length, 0)
      return {
        perSecond: Math.round((cycles * 1000) / elapsed),
        p50: round(times[Math.floor(cycles / 2)]!),
        p99: round(times[Math.floor(cycles * 0.99)]!),
        calls,
      }
    }).pipe(
      Effect.timeout("30 seconds"),
      Effect.provide(Engine.layerMemoryWith({ trace, timelineRetention: 100 })),
    ),
  )
}
type Measurement = Awaited<ReturnType<typeof sample>>
const measurements: Record<string, Measurement[]> = { off: [], on: [] }
for (let i = 0; i < rounds; i++) {
  for (const lane of i % 2 ? ["on", "off"] : ["off", "on"]) {
    measurements[lane]!.push(await sample(lane === "on"))
  }
}
const median: Record<string, Record<string, number>> = {}
for (const [lane, rows] of Object.entries(measurements)) {
  median[lane] = Object.fromEntries(
    (["perSecond", "p50", "p99"] as const).map((key) => [
      key,
      rows.map((row) => row[key]).sort((a, b) => a - b)[Math.floor(rounds / 2)]!,
    ]),
  )
}
const report = { node: process.version, cycles, warmups, rounds, retention: 100, measurements, median }
writeFileSync(join(process.env.ARTIFACTS ?? ".", "live.json"), JSON.stringify(report, null, 2) + "\n")
console.log("live work median", JSON.stringify(median))
