import { createRequire } from "node:module"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Inspection, StatechartStorage } from "@radiantops/motive-storage"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { Effect, Option, Schema } from "effect"
import { HtmlServer } from "effect/ui/html"
import { bundleBrowser } from "../scripts/build-site.ts"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteRoute } from "../src/contracts.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
import { styles } from "../src/demos/comparison/styles.js"
import { sources } from "../src/demos/comparison/sources.js"
import { expect, it } from "vitest"
import { active, growthBench } from "../src/demos/comparison/growth.js"
import { contextBench } from "../src/demos/comparison/context.js"
import { procedureBench, runOrder } from "../src/demos/comparison/procedure.js"
import { Assigned, TicketChart, Paused } from "../src/demos/comparison/examples/ticket.js"

it("loads XState only through the comparison route and keeps it private to the site", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const owners = [...files].filter(([, code]) => code.includes("xstate.after."))
  expect(owners.map(([name]) => name)).toEqual([expect.stringMatching(/^chunks\/honest-comparison-/u)])
  const path = owners[0]![0]
  const references = [...files.values()].filter((code) => code.includes(path))
  expect(references).toHaveLength(1)
  expect(references[0]!.slice(0, references[0]!.indexOf(path))).toMatch(/import\(.\.\/$/u)
  const root = join(import.meta.dirname, "../..")
  for (const name of readdirSync(root).filter((name) => name.startsWith("motive"))) {
    const pkg = JSON.parse(readFileSync(join(root, name, "package.json"), "utf8"))
    expect(pkg.dependencies?.xstate).toBe(name === "motive-site" ? "5.33.5" : undefined)
    expect(pkg.peerDependencies?.xstate).toBeUndefined()
    expect(pkg.devDependencies?.xstate).toBeUndefined()
  }
})

it("renders a hub with three inline comparisons and indexes their results without any beats", async () => {
  const catalog = createSiteCatalog()
  const id = "understand/honest-comparison"
  const path = "/docs/" + id
  const lesson = catalog.getLesson(id)!
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const html = await Effect.runPromise(
    HtmlServer.renderToHtml(SiteApp, {
      catalog,
      initialRoute: Option.getOrThrow(SiteRoute.parse(path)),
    }),
  )
  expect(html.failures).toEqual([])
  expect(html.head).toContain(styles)
  expect(html.html).not.toContain("ms-lesson-stage")
  expect(html.html).not.toContain("ms-exercises")
  expect(html.html.match(/data-explorable=/gu)).toHaveLength(3)
  const { records } = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  expect(summary).toContain(path)
  expect(full).toContain(lesson.opening![0]!)
  for (const section of lesson.proseSections) {
    const body = records.find((row) => row.href === path + "#" + section.id)!.body
    for (const block of section.blocks.filter((block) => block._tag === "Explorable")) {
      expect(body).toContain(plainText(block.outcome))
      expect(full).toContain(block.outcome)
    }
  }
})

it("shows the running TypeScript, including the scaffolding outside each reducer", async () => {
  const root = join(import.meta.dirname, "../src/demos/comparison/examples")
  const files = readdirSync(root)
    .filter((name) => name.endsWith(".ts"))
    .sort()
  const entries = files.map((name) => {
    const text = readFileSync(join(root, name), "utf8").trimEnd()
    const escaped = text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${")
    return "  " + name.slice(0, -3) + ": `" + escaped + "`,\n"
  })
  const source =
    "// Generated from comparison/examples. Refresh with comparison.test.ts --update.\nexport const sources = {\n" +
    entries.join("") +
    "}\n"
  await expect(source).toMatchFileSnapshot("../src/demos/comparison/sources.ts")
})

it("advances the paired flat, timed, parallel and checkpoint examples", async () => {
  const requireBrowser = createRequire(join(import.meta.dirname, "../../motive-browser/package.json"))
  const { IDBFactory } = requireBrowser("fake-indexeddb") as { IDBFactory: new () => IDBFactory }
  const indexedDB = new IDBFactory()
  const bench = growthBench(indexedDB)
  const drive = async (...events: string[]) => {
    for (const event of events) await Effect.runPromise(bench.step(event))
    return bench.read()
  }
  const one = await drive("Assign")
  expect(one.left).toEqual({ _tag: "Assigned", assignee: "Ada" })
  if (one.rung !== 1) throw new Error("Expected a flat ticket")
  expect(one.plain["flat.ts"].split("\n").length).toBeLessThan(one.chart["flatChart.ts"].split("\n").length)
  const two = await drive("Rung2", "Assign", "Pause")
  expect(two.left).toMatchObject({ _tag: "Paused", saved: one.left })
  expect(two).toMatchObject({ reminder: "Cancelled", frame: { timers: [] } })
  expect((await drive("Resume")).frame.timers[0]?.deadline).toBe(300000)
  expect(await drive("Advance5", "Pause")).toMatchObject({
    reminder: "Fired",
    manual: { fired: true },
    frame: { timers: [] },
  })
  expect(await drive("Resume")).toMatchObject({
    reminder: "Armed",
    manual: { fired: false },
    frame: { timers: [{ deadline: 600000 }] },
  })
  expect(await drive("Pause")).toMatchObject({ reminder: "Cancelled" })
  const three = await drive("Rung3", "RejectEditorial", "Pause", "Resume", "ApproveLegal")
  expect(three.left._tag).toBe("ApprovedRejected")
  expect(active(three.frame)).toEqual([
    "Review",
    "Reviewing",
    "Legal",
    "LegalApproved",
    "Editorial",
    "EditorialRejected",
  ])
  const born = await drive("Rung4")
  const before = await drive("Assign", "Advance2")
  const after = await drive("Crash")
  if (born.rung !== 4 || after.rung !== 4) throw new Error("Expected a durable ticket")
  const head = Schema.decodeSync(Schema.fromJsonString(Inspection.Head))(
    Schema.encodeSync(Schema.fromJsonString(Inspection.Head))(after.head),
  )
  expect(head).toMatchObject({ chartName: "Ticket", instanceId: "42", seq: 2, status: "running" })
  expect(JSON.stringify(head.head)).toContain('"deadline":300000')
  // SQL drivers are Node-only. Round-trip both committed browser images
  // through the real SQLite adapter and its independent inspection path.
  const inspected = await Effect.runPromise(
    Effect.gen(function* () {
      const storage = yield* driverStorage
      const target = { chartName: head.chartName, instanceId: head.instanceId }
      const { epoch, startId } = yield* storage.reserve(target)
      for (const { seq, head: image, status, through, lineage } of [born.head, head]) {
        yield* storage.commit(target, {
          epoch,
          startId,
          previous: seq - 1,
          status,
          through,
          encoded: JSON.stringify(image),
          lineage: JSON.stringify(lineage),
          step: {
            seq,
            occurred_at: 0,
            event_json: JSON.stringify({ _tag: seq === 1 ? "Start" : "Assign" }),
            provenance_json: '{"_tag":"ExternalAdmission","admissionId":"comparison"}',
            trace_json: "[]",
            undo_json: "[]",
          },
          put: [],
          remove: [],
        })
      }
      return yield* storage.inspect.headCheckpoint(target)
    }).pipe(Effect.provide(StatechartStorage.layerMemory())),
  )
  expect(inspected?.head).toEqual(head.head)
  expect(after.frame).not.toBe(before.frame)
  expect(after.frame.timers[0]).toMatchObject({ deadline: 300000, ref: before.frame.timers[0]!.ref })
  expect(after).toMatchObject({
    now: 120000,
    manual: { deadline: undefined },
    left: { _tag: "Unassigned" },
  })
  const end = await drive("Advance3")
  expect(end.frame.seq).toBe(before.frame.seq + 1)
  expect(end.frame.timers).toHaveLength(0)
  expect((await drive("Reset")).frame.seq).toBe(1)
  await Effect.runPromise(bench.dispose())
  await expect.poll(() => indexedDB.databases()).toEqual([])
})

it("actually replays a memoized charge and compensates a failed reservation", async () => {
  expect(sources.fulfill).toContain("OrderChart.toLayer(")
  expect(sources.workflow.split("\n").length).toBeLessThan(sources.fulfill.split("\n").length)
  const run = await Effect.runPromise(runOrder("Run"))
  expect(run.workflow).toEqual(["ChargeCard", "ReserveInventory", "Notify"])
  expect(run.activities).toEqual(run.workflow)
  expect(run.resumed).toBeUndefined()
  expect(run.diary.map((row) => row.state)).toEqual(["Charging", "Reserving", "Notifying", "Done"])
  const replay = await Effect.runPromise(runOrder("Replay"))
  expect(replay.workflow).toEqual([
    "ChargeCard",
    "Suspended",
    "ChargeCard · memoized",
    "ReserveInventory",
    "Notify",
  ])
  expect(replay.diary).toEqual(run.diary)
  expect(replay.resumed).toEqual({ seq: 2, state: "Reserving" })
  expect(replay.activities).toEqual(run.activities)
  const failed = await Effect.runPromise(runOrder("Fail"))
  expect(failed.exit).toBe("Failure")
  expect(failed.workflow).toEqual(["ChargeCard", "ReserveInventory · failed", "Refund charge-42"])
  expect(failed.activities).toEqual(failed.workflow)
  expect(failed.diary.map((row) => row.state)).toEqual([
    "Charging",
    "Reserving",
    "Compensating",
    "Refunded",
  ])
})

it("wakes successive workflow tokens while a refused send leaves the Motive diary untouched", async () => {
  const bench = procedureBench()
  const drive = async (event: string) => {
    await Effect.runPromise(bench.step(event))
    return bench.read().ticket
  }
  try {
    expect(await drive("Ticket")).toMatchObject({ status: "Suspended", token: "ticket-cmd-1", seq: 1 })
    expect(await drive("Ada")).toMatchObject({ owner: "Ada", seq: 2, token: "ticket-cmd-2" })
    const paused = await drive("Pause")
    expect(paused).toMatchObject({ owner: undefined, seq: 3, token: "ticket-cmd-3" })
    expect(await drive("Illegal")).toMatchObject({
      command: "Resolve",
      outcome: "Refused",
      ignored: true,
      seq: 3,
      token: "ticket-cmd-4",
      diary: paused!.diary,
    })
    expect(await drive("Resume")).toMatchObject({ owner: "Ada", seq: 4, ignored: false })
    expect(await drive("Ben")).toMatchObject({ owner: "Ben", seq: 5 })
    expect(await drive("Resolve")).toMatchObject({
      owner: undefined,
      status: "Complete",
      token: undefined,
      seq: 6,
    })
    expect(await drive("Reset")).toMatchObject({ seq: 1, status: "Suspended", token: "ticket-cmd-1" })
    expect(await drive("Linear")).toBeUndefined()
  } finally {
    await Effect.runPromise(bench.dispose())
  }
})

it("keeps live reads and XState policy changes independent of ticket commands", () => {
  const bench = contextBench()
  const drive = (...events: string[]) => {
    for (const event of events) Effect.runSync(bench.step(event))
    return bench.read()
  }
  const initial = bench.read()
  expect(initial).toMatchObject({ at: "Unassigned", who: undefined })
  expect(drive("manual", "flat").frame).toBe(initial.frame)
  expect(drive("Pause", "Resume")).toMatchObject({ at: "Unassigned", who: undefined })
  const assigned = drive("Assign")
  expect(assigned).toMatchObject({
    who: "Ada",
    context: { assignee: "Ada" },
    value: { working: "assigned" },
  })
  expect(bench.read().frame).toBe(assigned.frame)
  expect(drive("Assigned", "Paused").frame).toBe(assigned.frame)
  const paused = drive("Pause")
  expect(paused).toMatchObject({
    who: undefined,
    context: { assignee: "Ada" },
    value: "paused",
    timer: "Cancelled",
    reminder: "Cancelled",
    history: ["working.assigned"],
  })
  expect(active(paused.frame)).toEqual(["Ticket", "Paused"])
  const manual = drive("manual")
  expect(manual.frame).toBe(paused.frame)
  expect(manual).toMatchObject({
    who: undefined,
    context: { assignee: undefined, savedAssignee: "Ada" },
    value: "paused",
  })
  expect(drive("Resume")).toMatchObject({ context: { assignee: "Ada" }, who: "Ada" })
  expect(drive("Advance", "Pause")).toMatchObject({
    timer: "Fired",
    reminder: "Fired",
    reminders: 1,
    frame: { timers: [] },
  })
  expect(drive("Resume", "Pause")).toMatchObject({
    timer: "Cancelled",
    reminder: "Cancelled",
    reminders: 1,
  })
  expect(drive("Resume")).toMatchObject({ timer: "Armed", reminder: "Armed" })
  expect(drive("Resolve")).toMatchObject({
    at: "Resolved",
    who: undefined,
    value: "resolved",
    frame: { _tag: "Done" },
  })
  expect(drive("Reset")).toMatchObject({ value: { working: "unassigned" }, who: undefined, reminders: 0 })
  Effect.runSync(bench.dispose())
})

export function invalidPerspective() {
  // @ts-expect-error StrictReadMustBeProvablyActive
  return TicketChart.at(Paused).select(Assigned)
}
