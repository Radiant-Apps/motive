import { createRequire } from "node:module"
import { join } from "node:path"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { Effect, Option, References, Schema, type Scope } from "effect"
import { expect, it } from "vitest"
import { HtmlServer } from "effect/ui/html"
import { bundleBrowser } from "../scripts/build-site.ts"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { styles } from "../src/demos/operations/styles.js"
import { operationsOverview } from "../src/lessons/operations/overview.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex } from "../src/search/index.js"
import { startGate, defaults } from "../src/demos/operations/policyGate.js"
import { compareVersions, startTriage } from "../src/demos/operations/triage.js"

const requireBrowser = createRequire(join(import.meta.dirname, "../../motive-browser/package.json"))
const { IDBFactory } = requireBrowser("fake-indexeddb") as { IDBFactory: new () => IDBFactory }

function run<E>(test: Effect.Effect<void, E, Scope.Scope>) {
  return Effect.runPromise(
    test.pipe(Effect.scoped, Effect.provideService(References.MinimumLogLevel, "None")),
  )
}

it("reads the parked diary, repairs the real exhausted row, leaves the timer owner and recovers a keyed reply", () =>
  run(
    Effect.gen(function* () {
      const triage = yield* startTriage(new IDBFactory())
      const { incident, refusal, timeline, count } = yield* triage.parked
      expect(count).toBe(1)
      expect(incident).toMatchObject({ origin: "Activity", seq: 1, cause: [{ kind: "Die", index: 0 }] })
      expect(JSON.stringify(incident)).not.toContain("gateway")
      expect(refusal).toMatchObject({ _tag: "InstanceParked", incidentId: incident.incidentId })
      expect(timeline.entries.map((row) => row.seq)).toEqual([1])

      const outbox = yield* triage.outbox
      const before = yield* outbox.read
      expect(before.parked).toEqual([])
      expect(before.pending).toMatchObject([
        { id: outbox.rowId, status: "exhausted", attempts: 1, seq: 1, actionIndex: 0 },
      ])
      expect(before.snapshot.configuration).toContain("ReadyToShip")
      expect(before.head.seq).toBe(2)
      const after = yield* outbox.repair
      expect(after.pending).toEqual([])
      expect(after.deliveries).toEqual(["fresh", "redriven"])
      expect(after.head.seq).toBe(2)

      const armed = yield* triage.timer
      expect(armed.snapshot.timers).toMatchObject([{ deadline: expect.any(Number) }])
      expect(armed.parked).toEqual([])
      expect((yield* triage.release).snapshot).toMatchObject({ seq: 2, timers: [] })
      expect((yield* triage.submission).seq).toBe(2)
      const replay = yield* triage.retry(120)
      expect(Schema.is(Engine.CommandReceipt)(replay)).toBe(true)
      expect(replay).toMatchObject({ address: "SubmitOrder", key: "45", position: { seq: 2 } })
      expect(yield* triage.retry(999)).toMatchObject({
        _tag: "Conflict",
        key: "45",
        address: "SubmitOrder",
      })
      expect((yield* triage.submission).seq).toBe(2)
    }),
  ))

it("separates the message lineage declaration from the field rename", () => {
  expect(compareVersions(false)).toMatchObject({
    before: { fields: ["units"] },
    after: { fields: ["count"] },
    readsMessages: false,
    same: false,
  })
  expect(compareVersions(true)).toMatchObject({ readsMessages: true, same: false })
})

const admin = { ...defaults, role: "admin" } as const
const operator = { ...defaults, role: "operator" } as const
it("runs the production Ops RPC policy against each target and each supplied row", () =>
  run(
    Effect.gen(function* () {
      const { call } = yield* startGate(new IDBFactory())
      const list = yield* call("listParked", defaults)
      expect(list.response).toMatchObject([
        { incidentId: list.incidentId, duties: [{ destination: "[redacted]" }] },
      ])
      expect((yield* call("listParked", admin)).response).toMatchObject([
        { incidentId: list.incidentId, duties: [{ destination: "Outcome" }] },
      ])
      expect(list.trace.map((step) => step.hook)).toEqual(["authorize", "redactIncident"])
      for (const name of ["redriveParked", "interruptParked", "redriveOutbox"] as const) {
        const denied = yield* call(name, defaults)
        expect(denied.response).toMatchObject({ _tag: "AccessDenied" })
        expect(denied.trace.map((step) => step.hook)).toEqual(["authorize"])
      }
      const row = yield* call("incident", defaults)
      expect(Schema.is(Engine.Incident)(row.response)).toBe(true)
      expect(row.response).not.toHaveProperty("stimulus")
      expect(row.response).not.toHaveProperty("messageId")
      expect((yield* call("incident", { ...admin, redact: false })).response).toMatchObject({
        _tag: "AccessDenied",
      })
      const blocked = yield* call("redriveOutbox", { ...admin, delivery: false })
      expect(blocked.response).toMatchObject({ _tag: "AccessDenied" })
      expect(blocked.trace).toHaveLength(1)
      const rejected = yield* call("redriveOutbox", operator)
      expect(rejected.response).toMatchObject({ _tag: "AccessDenied" })
      expect(rejected.trace[1]).toMatchObject({ hook: "authorizeRow", result: "AccessDenied" })
      const accepted = yield* call("redriveOutbox", admin)
      expect(accepted.response).toBeUndefined()
      expect(accepted.outbox).toEqual({ chartName: "Fulfillment", instanceId: "order-43" })
      expect(accepted.outboxStatus).toBe("Running")
      expect(accepted.outboxRowId).toBe(rejected.trace[1]!.detail)
      expect(rejected.exhausted).toBe(true)
      expect(accepted.trace[1]).toMatchObject({
        hook: "authorizeRow",
        result: "Granted",
        detail: rejected.trace[1]!.detail,
      })
    }),
  ))

it("rotates the incident after an unfixed replay, rejects the old ID and commits once fixed", () =>
  run(
    Effect.gen(function* () {
      const { call } = yield* startGate(new IDBFactory())
      const initial = yield* call("redriveParked", { ...operator, stale: true })
      expect(initial.response).toMatchObject({ _tag: "ParkIncidentConflict", current: initial.incidentId })
      const failed = yield* call("redriveParked", operator)
      expect(failed.response).toMatchObject({ outcome: "StillParked", incidentId: initial.incidentId })
      expect(failed.incidentId).not.toBe(initial.incidentId)
      const stale = yield* call("redriveParked", { ...admin, stale: true, fixed: true })
      expect(stale.response).toMatchObject({
        _tag: "ParkIncidentConflict",
        expected: initial.incidentId,
        current: failed.incidentId,
      })
      const done = yield* call("redriveParked", { ...admin, fixed: true })
      expect(done.response).toMatchObject({ outcome: "ReplayCommitted", incidentId: failed.incidentId })
      expect(done).toMatchObject({ status: "Running", seq: 2 })
      expect((yield* call("listParked", defaults)).response).toEqual([])
    }),
  ))

it("interrupts only the current incident", () =>
  run(
    Effect.gen(function* () {
      const { call } = yield* startGate(new IDBFactory())
      const done = yield* call("interruptParked", admin)
      expect(done.response).toMatchObject({ outcome: "Interrupted" })
      expect(done.status).toBe("Interrupted")
    }),
  ))

it("publishes a deterministic hub, with both instruments discoverable before hydration", async () => {
  const catalog = createSiteCatalog()
  const { lesson, examples } = operationsOverview
  const href = "/docs/" + lesson.id
  expect(catalog.getLesson(lesson.id)).toBe(lesson)
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  expect(examples).toEqual([])
  const render = () =>
    Effect.runPromise(
      HtmlServer.renderToHtml(SiteApp, {
        catalog,
        initialRoute: Option.getOrThrow(SiteRoute.parse(href)),
      }),
    )
  const page = await render()
  expect(page.failures).toEqual([])
  expect(page.html).toBe((await render()).html)
  expect(page.head).toContain(styles)
  expect(page.html).toContain('data-explorable="triage"')
  expect(page.html).toContain('data-explorable="policy"')
  expect(page.html).toMatch(/data-command="snapshot"[^>]*aria-pressed="true"/u)
  expect(page.html).not.toMatch(/incident-[a-f0-9]{8}|operations-overview-01|ms-lesson-stage/u)
  const { summary, full } = generateLlmsTxt(catalog)
  const { records } = buildSearchIndex(catalog)
  const instruments = lesson.proseSections.flatMap(({ id, blocks }) =>
    blocks.flatMap((block) => (block._tag === "Explorable" ? [{ id, block }] : [])),
  )
  expect(instruments).toHaveLength(2)
  for (const { id, block } of instruments) {
    const url = href + "#" + id
    expect(records.find((item) => item.href === url)?.body).toContain(block.outcome)
    expect(summary).toContain("[" + block.title + "](" + url + ")")
    expect(summary).toContain(block.outcome)
    expect(full).toContain(block.outcome)
  }
})

it("resolves every prose link and fragment in the curriculum", () => {
  const catalog = createSiteCatalog()
  const content = JSON.stringify(operationsOverview.lesson)
  expect(content).not.toMatch(/\u2014|the guides|\bStatechart\b|\bP[67]\b/iu)
  const links = [...content.matchAll(/\]\(\/docs\/([^#)]+)(?:#([^)]+))?\)/gu)]
  expect(links.length).toBeGreaterThan(20)
  for (const [, id, fragment] of links) {
    const target = catalog.getLesson(id!)
    expect(target?.id).toBe(id)
    expect([undefined, ...target!.proseSections.map((section) => section.id)]).toContain(fragment)
  }
})

it("shares operator handlers between Operations and Views and defers IndexedDB until a row is requested", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const having = (text: string) =>
    [...files].filter(([, source]) => source.includes(text)).map(([name]) => name)
  const operations = having("Live Triage Console")
  expect(operations).toEqual([expect.stringMatching(/^chunks\/overview-/u)])
  const views = having("Customer View Boundary")
  expect(views).toEqual([expect.stringMatching(/^chunks\/views-and-rpc-/u)])
  const handlers = having("Incident redaction failed.")
  expect(handlers).toEqual([expect.stringMatching(/^chunks\//u)])
  const unary = having("https://demo.invalid/statecharts/Ticket/send")
  expect(unary).toEqual([expect.stringMatching(/^chunks\/unary-/u)])
  expect(having(unary[0]!.slice("chunks/".length))).toEqual(views)
  const consumers = having(handlers[0]!.slice("chunks/".length))
  expect(consumers.sort()).toEqual([...operations, ...views, ...unary].sort())
  const [outbox] = having("motive-operations-")
  expect(outbox).toMatch(/^chunks\/outbox-/u)
  const name = outbox!.slice("chunks/".length)
  expect(having(name)).toEqual(operations)
  const lesson = files.get(operations[0]!)!
  expect(lesson.slice(0, lesson.indexOf(name))).toMatch(/import\(.\.\/$/u)
})
