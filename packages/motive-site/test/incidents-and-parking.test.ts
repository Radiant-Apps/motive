import { join } from "node:path"
import { bundleBrowser } from "../scripts/build-site.ts"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { Effect, Logger } from "effect"
import { expect, it } from "vitest"
import { openRecovery } from "../src/demos/incidents/recovery.js"
import { openSupervision } from "../src/demos/incidents/supervision.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"

function run<A, E>(program: Effect.Effect<A, E, Engine.StatechartEngine | Engine.StatechartOps>) {
  return Effect.runPromise(
    program.pipe(
      Effect.provide(Engine.layerMemory),
      Effect.provideService(Logger.CurrentLoggers, new Set()),
      Effect.timeout("4 seconds"),
    ),
  )
}

it("handles CarrierDeclined without a defect rule", () =>
  run(
    Effect.gen(function* () {
      const act = yield* openSupervision(false)
      expect(yield* act("decline")).toMatchObject({
        status: "Error",
        shipment: "LabelFailed",
        order: "NeedsReview",
        seq: 2,
        parked: [],
        outbox: "Delivered",
        review: { reason: "Address rejected", incidentId: "none" },
      })
    }),
  ))

it("observes a real exhausted emit without blocking the child or parking Order", () =>
  run(
    Effect.gen(function* () {
      const act = yield* openSupervision(true)
      expect(yield* act("emit")).toMatchObject({
        outbox: "Exhausted",
        status: "Running",
        shipment: "Labeling",
        order: "Fulfilling",
        seq: 1,
        parked: [],
      })
      expect(yield* act("die")).toMatchObject({
        outbox: "Exhausted",
        status: "Escalated",
        order: "NeedsReview",
        parked: [],
        review: { reason: "Escalated (Child)", incidentId: expect.stringMatching(/^incident-/u) },
      })
    }),
  ))

it("parks only the unsupervised root while retaining its committed state", () =>
  run(
    Effect.gen(function* () {
      const act = yield* openSupervision(false)
      expect(yield* act("die")).toMatchObject({
        status: "Escalated",
        order: "Fulfilling",
        seq: 1,
        parked: [
          {
            origin: "Child",
            cause: [{ kind: "Die", index: 0 }],
            duties: expect.arrayContaining([expect.objectContaining({ kind: "ChildOutcome" })]),
          },
        ],
      })
      expect(yield* (yield* Engine.StatechartOps).listParked("Shipment")).toEqual([])
    }),
  ))

it("compares the fence with history, rotates the incident and commits the accepted notes in order", () =>
  run(
    Effect.gen(function* () {
      const act = yield* openRecovery
      const first = yield* act("snapshot")
      const original = first.incident!
      expect(original).toMatchObject({ origin: "Activity", seq: 1, cause: [{ kind: "Die", index: 0 }] })
      for (const frame of [first, yield* act("send")])
        expect(frame.result?.data).toMatchObject({
          _tag: "InstanceParked",
          incidentId: original.incidentId,
        })
      expect((yield* act("timeline")).rows).toMatchObject([
        { seq: 1, state: "CheckingCustoms", event: "Start" },
      ])
      yield* act("stale")
      expect((yield* act("incident")).result).toMatchObject({
        zone: "inspect",
        selectedId: first.previous,
        data: undefined,
      })
      expect((yield* act("redrive")).result?.data).toMatchObject({
        _tag: "ParkIncidentConflict",
        expected: first.previous,
        current: original.incidentId,
      })
      yield* act("current")
      const again = yield* act("redrive")
      expect(again.result?.label).toBe("StillParked")
      expect(again.previous).toBe(original.incidentId)
      expect(again.incident?.incidentId).not.toBe(again.previous)
      expect(again.admitted).toEqual(["rush", "signature"])
      expect(again.rows).toHaveLength(1)
      yield* act("stale")
      const archived = yield* act("incident")
      expect(archived.result).toMatchObject({
        zone: "inspect",
        selectedId: original.incidentId,
        data: original,
      })
      expect(archived.incident).toEqual(again.incident)
      expect((yield* act("raw")).result?.data).toEqual(original)
      expect((yield* act("interrupt")).result?.data).toMatchObject({
        _tag: "ParkIncidentConflict",
        expected: again.previous,
        current: again.incident!.incidentId,
      })
      yield* act("current")
      yield* act("fix")
      const done = yield* act("redrive")
      expect(done.parked).toEqual([])
      expect(done.result?.data).toMatchObject({
        outcome: "ReplayCommitted",
        incidentId: again.incident!.incidentId,
      })
      expect(done.rows).toMatchObject([
        { seq: 1 },
        { seq: 2, event: "VerifyCustoms.Defect", notes: [] },
        { seq: 3 },
        { seq: 4 },
        { seq: 5, state: "ReadyToShip", notes: ["rush", "signature"] },
      ])
      expect(done.rows.filter((row) => row.event === "AddNote").map((row) => row.text)).toEqual([
        "rush",
        "signature",
      ])
      expect((yield* act("snapshot")).result?.data).toEqual({
        seq: 5,
        state: "ReadyToShip",
        notes: ["rush", "signature"],
      })
      expect((yield* act("send")).result?.label).toBe('client.send.AddNote({ text: "rush" }) → Handled')
      expect((yield* act("incident")).result?.data).toEqual(again.incident)
      expect(yield* (yield* Engine.StatechartOps).incident(original.target, original.incidentId)).toEqual(
        original,
      )
    }),
  ))

it("drops the accepted suffix on interrupt, retaining the archive", () =>
  run(
    Effect.gen(function* () {
      const act = yield* openRecovery
      const held = yield* act("redrive")
      expect(held.admitted).toHaveLength(2)
      const ended = yield* act("interrupt")
      expect(ended.result?.data).toMatchObject({ outcome: "Interrupted", pending: [] })
      expect(ended.parked).toEqual([])
      expect((yield* act("timeline")).rows).toMatchObject([
        { seq: 1 },
        { seq: 2, status: "Interrupted", notes: [] },
      ])
      expect((yield* act("incident")).result?.data).toEqual(held.incident)
    }),
  ))

it("allows a direct repair with the follow-up sends switched off", () =>
  run(
    Effect.gen(function* () {
      const act = yield* openRecovery
      yield* act("queue")
      yield* act("fix")
      expect(yield* act("redrive")).toMatchObject({
        admitted: [],
        parked: [],
        rows: [{ seq: 1 }, { seq: 2 }, { seq: 3, state: "ReadyToShip", notes: [] }],
      })
    }),
  ))

it("keeps both memory runners, the console CSS and the article in one route-only import", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const having = (text: string) =>
    [...files].filter(([, code]) => code.includes(text)).map(([file]) => file)
  const chunks = having("customs gateway 502")
  expect(chunks).toEqual([expect.stringMatching(/^chunks\/incidentsAndParking-/u)])
  for (const marker of [
    "undefined rate table",
    "Where does a failure stop?",
    ".ip-drawing",
    "When work fails inside a running state machine",
  ])
    expect(having(marker)).toEqual(chunks)
  const filename = chunks[0]!.slice("chunks/".length)
  const imports = having(filename)
  expect(imports).toHaveLength(1)
  const loader = files.get(imports[0]!)!
  expect(loader.slice(0, loader.indexOf(filename))).toMatch(/import\(.\.\/(?:chunks\/)?$/u)
})

it("indexes the two live outcomes at their respective section anchors without host examples", () => {
  const catalog = createSiteCatalog()
  const lesson = catalog.getLesson("operations/incidents-and-parking")!
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  expect(lesson.proseSections.map((section) => section.id)).toEqual([
    "three-failure-paths",
    "only-roots-park",
    "what-parking-blocks-and-holds",
    "operator-recovery",
    "sanitizing-boundaries",
    "operator-gotchas",
  ])
  const index = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  for (const id of ["only-roots-park", "operator-recovery"]) {
    const href = "/docs/" + lesson.id + "#" + id
    const section = lesson.proseSections.find((section) => section.id === id)!
    const panel = section.blocks.find((block) => block._tag === "Explorable")!
    const body = index.records.find((record) => record.href === href)!.body
    for (const text of [body, summary, full]) {
      expect(text).toContain(panel.title)
      expect(text).toContain(panel.outcome)
    }
  }
})
