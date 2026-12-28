import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import {
  Activity,
  Migration,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { compile, Identity } from "@radiantops/motive/driver"
import { incidentBytes, newIncidentId } from "@radiantops/motive/internal"
import { ok } from "./contract.js"
import { keyLimits, limit, longest, office, tooLong } from "./key-limits.js"

keyLimits((_, charts) => Layer.provideMerge(charts, Engine.layerMemory))

it("the Simulator refuses the same keys", () => {
  const start = (input: string) => Effect.runSync(Simulator.make(office, { input, timers: { Ttl: 1_000 } }))
  const sim = start("")
  const refusal = (kind: string, site: string) =>
    `KeyTooLong (${kind} ${site}: 1101 bytes as JSON, limit 1100)`
  expect(() => start(tooLong)).toThrow(refusal("FamilyKey", "Works"))
  for (const [event, kind, site] of [
    [{ _tag: "Hire" as const, name: tooLong }, "FamilyKey", "Works"],
    [{ _tag: "Reserve" as const, seat: tooLong }, "ResourceKey", "Seat"],
  ] as const)
    expect(sim.send(event)).toMatchObject({ failure: { message: refusal(kind, site) } })
  expect(ok(sim.send({ _tag: "Hire", name: longest })).snapshot.activities).toMatchObject([
    { key: longest },
  ])
})

it("the room for an incident holds its ID and the longest ID of a request", () => {
  expect(incidentBytes).toBe(newIncidentId().length + limit)
})

/** A chart whose one Activity has this name in a state of this name. */
function named(state: string, activity: string, event = "Go") {
  const Go = Schema.TaggedStruct(event, {})
  const Run = Activity.make(activity, { success: Schema.Void })
  class Root extends State.Atomic<Root>()(state) {
    static rules = Rules.of<typeof Root>()(this, ({ invoke, on }) => [invoke(Run), on(Run.Done), on(Go)])
  }
  return Statechart.make(Root, { accepts: [Go] })
}
it("a name that is too long is refused when the chart closes", () => {
  const make = (...names: Parameters<typeof named>) => compile(named(...names))
  expect(make("Root", "a".repeat(600)).mounts).toHaveLength(1)
  expect(() => make("Root", "a".repeat(700))).toThrow(
    /^KeyTooLong \(Activity a+ in Root: 7\d\d bytes as JSON, limit 700\)$/,
  )
  expect(make("Root", "Run", "e".repeat(698)).events).toHaveProperty("e".repeat(698))
  expect(() => make("Root", "Run", "e".repeat(699))).toThrow(
    /^KeyTooLong \(event e+: 701 bytes as JSON, limit 700\)$/,
  )
  expect(() => named("Root", "a".repeat(700))).toThrow("KeyTooLong")
})
it("a name is counted as it is saved, and every database can save it", () => {
  const idOf = (name: string) => compile(named("Root", name)).mounts[0]!.id
  for (const name of ['"', "a/b", "%2f", "\n", "é", "💡", "\ud800", "\udc00a"]) {
    const id = idOf(name)
    expect(Buffer.from(id).toString()).toBe(id)
    expect(JSON.stringify(id)).toBe('"' + id + '"')
  }
  // Half of a pair takes six bytes, as `%ud800`.
  const room = 700 - Buffer.byteLength(JSON.stringify(idOf("a"))) + 1
  const longest = "\ud800".repeat(room / 6) + "a".repeat(room % 6)
  expect(Buffer.byteLength(JSON.stringify(idOf(longest)))).toBe(700)
  expect(() => idOf(longest + "a")).toThrow("701 bytes as JSON, limit 700")
})
it("a migration's name has the limit of a chart's names", () => {
  const root = named("Root", "Run")
  const migrate = (migrationId: string) =>
    Migration.make({
      from: root,
      to: root,
      migrationId,
      rejection: Schema.Never,
      migrate: () => Effect.die("unused"),
    })
  expect(migrate("m".repeat(698)).migrationId).toHaveLength(698)
  expect(() => migrate("m".repeat(699))).toThrow("KeyTooLong")
})
it("an instance ID counts its bytes, and only control characters can make it too long as JSON", () => {
  for (const id of ["i".repeat(255), '"'.repeat(255), "é".repeat(127)])
    expect(Identity.valid(id, 255)).toBe(true)
  for (const id of ["i".repeat(256), "é".repeat(128), "\u0001".repeat(86)])
    expect(Identity.valid(id, 255)).toBe(false)
})
