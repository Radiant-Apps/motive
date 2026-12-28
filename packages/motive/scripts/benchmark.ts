import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFileSync } from "node:fs"
import { Effect, Schema } from "effect"
import { Rules, State, Statechart, States, StatechartEngine as Engine } from "../dist/index.js"

const rules = Rules.of<typeof Lamp>()
const Flip = Schema.TaggedStruct("Flip", {})
class Lamp extends State.Compound<Lamp>()("Lamp", {
  flips: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Off, On])
}
const increment = ({ target }: { target: Lamp }) => ({ flips: target.flips + 1 })
class Off extends State.Atomic<Off>()("Off") {
  static rules = rules(this, ({ on }) => [on(Flip, On).update(Lamp, increment)])
}
class On extends State.Atomic<On>()("On") {
  static rules = rules(this, ({ on }) => [on(Flip, Off).update(Lamp, increment)])
}
const chart = Statechart.make(Lamp, { accepts: [Flip] })
const wire = Object.freeze({ _tag: "Flip" })
const count = Number(process.env.MOTIVE_INSTANCES ?? 100000)
const sends = Number(process.env.MOTIVE_SENDS ?? 20000)
const rounds = Number(process.env.MOTIVE_ROUNDS ?? 5)
const warmups = Number(process.env.MOTIVE_WARMUP ?? 4000)
for (const n of [count, sends, rounds, warmups]) assert(Number.isSafeInteger(n) && n > 0)
const gc = () => {
  globalThis.gc!()
  globalThis.gc!()
  return process.memoryUsage().heapUsed
}
const median = (a: number[]) => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)]!
const rounded = (n: number) => Math.round(n * 1000) / 1000
function sample(trace: boolean) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.register(yield* chart.registration())
      const name = chart.name
      for (let i = 0; i < warmups; i++) yield* engine.start(name, "warm-" + i)
      for (let i = 0; i < warmups; i++) yield* engine.send(name, "warm-0", wire)
      const before = gc()
      const begin = performance.now()
      for (let i = 0; i < count; i++) {
        const result = yield* engine.start(name, "idle-" + i)
        if (result.outcome !== "Started") throw new Error("expected fresh birth")
      }
      const ms = performance.now() - begin
      const bytes = gc() - before
      const times = new Float64Array(sends)
      const start = performance.now()
      let ack
      for (let i = 0; i < sends; i++) {
        const t = performance.now()
        ack = yield* engine.send(name, "idle-0", wire)
        times[i] = (performance.now() - t) * 1000
        if (ack.outcome !== "Handled") throw new Error("unhandled flip")
      }
      const average = ((performance.now() - start) * 1000) / sends
      times.sort()
      const frame = yield* engine.snapshot(name, "idle-0")
      assert.equal(frame.seq, sends + 1)
      assert(frame.states[0] instanceof Lamp)
      assert.equal(frame.states[0].flips, sends)
      assert.equal(frame.configuration[1], sends % 2 ? "On" : "Off")
      assert(ack && "result" in ack)
      assert.equal(!!ack.result.trace, trace)
      assert.equal(
        (yield* engine.timeline(name, "idle-0", { limit: 1000 })).entries.length,
        Math.min(100, sends + 1),
      )
      return {
        bytes: rounded(bytes / count),
        starts: Math.round((1000 * count) / ms),
        p50: rounded(times[Math.floor(sends / 2)]!),
        p99: rounded(times[Math.floor(sends * 0.99)]!),
        mean: rounded(average),
      }
    }).pipe(Effect.provide(Engine.layerMemoryWith({ timelineRetention: 100, trace }))),
  )
}
type Measurement = Awaited<ReturnType<typeof sample>>
const measurements: Record<string, Measurement[]> = { off: [], on: [] }
for (let i = 0; i < rounds; i++) {
  for (const lane of i % 2 ? Object.keys(measurements) : Object.keys(measurements).reverse()) {
    const result = await sample(lane === "on")
    measurements[lane]!.push(result)
    console.log(i + 1, lane, JSON.stringify(result))
  }
}
const summary: Record<string, Record<string, number>> = {}
for (const [lane, rows] of Object.entries(measurements)) {
  summary[lane] = Object.fromEntries(
    (Object.keys(rows[0]!) as (keyof Measurement)[]).map((k) => [k, median(rows.map((r) => r[k]))]),
  )
}
const report = {
  node: process.version,
  count,
  sends,
  warmups,
  rounds,
  retention: 100,
  measurements,
  median: summary,
}
writeFileSync(join(process.env.ARTIFACTS ?? ".", "memory.json"), JSON.stringify(report, null, 2) + "\n")
console.log("median", JSON.stringify(summary))
if (Object.values(summary).some((row) => row.bytes! > 800 || row.starts! < 50_000 || row.p50! > 20))
  process.exitCode = 1
