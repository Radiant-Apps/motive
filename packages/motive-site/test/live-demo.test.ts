import { createRequire } from "node:module"
import { join } from "node:path"
import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { bundleBrowser } from "../scripts/build-site.ts"
import { styles } from "../src/demos/migrations/styles.js"
import { histories, initial, prepareBench, presets } from "../src/demos/migrations/decisionBench.js"
import { Violation } from "@radiantops/motive"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { startMigration } from "../src/demos/migrationRun.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex } from "../src/search/index.js"

const requireBrowser = createRequire(join(import.meta.dirname, "../../motive-browser/package.json"))
const { IDBFactory } = requireBrowser("fake-indexeddb") as { IDBFactory: new () => IDBFactory }
const names = (rows: ReadonlyArray<{ readonly chartName: string }>) => rows.map((row) => row.chartName)

it("upgrades a running tree leaf first and fires its V1 timer once, at the original deadline", async () => {
  const indexedDB = new IDBFactory()
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { before, upgrade, inspect } = yield* startMigration(indexedDB, 600)
        expect((yield* inspect).map((row) => row.migrations.length)).toEqual([0, 0, 0])
        const { commit, after, rows, fired } = yield* upgrade
        expect(names(commit.committed)).toEqual(["Decision", "Node", "Graph"])
        expect(rows.map((row) => row.migrations.length)).toEqual([1, 1, 1])
        expect(after).toEqual(before)
        expect(yield* fired).toMatchObject({ firingCount: 1, state: "Paused", reason: "Review overdue" })
        expect(Date.now()).toBeGreaterThanOrEqual(before.deadline)
        // A fresh V2 timer would not be due for a minute.
        expect(Date.now()).toBeLessThan(before.deadline + 30_000)
      }),
    ),
  )
  // The run leaves nothing behind in the reader's browser.
  await expect.poll(() => indexedDB.databases()).toEqual([])
})

it("resumes an interrupted tree under the same epoch without migrating its leaf again", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { before, epoch, interrupt, upgrade } = yield* startMigration(new IDBFactory())
        const stopped = yield* interrupt
        expect(stopped.map((row) => row.fence?.status)).toEqual(["closed", "open", "open"])
        expect(stopped.map((row) => row.migrations.length)).toEqual([1, 0, 0])
        const { commit, after, retry, rows } = yield* upgrade
        expect(rows.map((row) => row.fence?.status)).toEqual(["closed", "closed", "closed"])
        expect(rows[0]!.migrations).toEqual(stopped[0]!.migrations)
        expect(names(commit.committed)).toEqual(["Node", "Graph"])
        expect(commit.epoch).toBe(epoch)
        expect(after).toEqual(before)
        expect(yield* retry).toMatchObject({ epoch, committed: [], root: { _tag: "AlreadyMigrated" } })
      }),
    ),
  )
})

it("prepares the two active regions without entry and retains both original references", () => {
  const { source, prepared } = prepareBench(initial)
  expect(source.snapshot.states[1]).toMatchObject({ entries: 1 })
  expect(prepared?.microsteps).toBe(0)
  expect(prepared?.snapshot.states[1]).toMatchObject({ entries: 0 })
  expect(prepared?.snapshot.configuration).toEqual([
    "",
    "Working",
    "Working.Ready",
    "Working.Ready.Review",
    "Working.Ready.Review.Deferred",
    "Working.Ready.FactVerification",
    "Working.Ready.FactVerification.FactIdle",
  ])
  expect(prepared?.snapshot.timers[0]).toMatchObject({
    deadline: Date.parse("2026-09-08T10:30:00Z"),
    ref: source.snapshot.timers[0]!.ref,
  })
  expect(prepared?.snapshot.activities[0]?.ref).toBe(source.snapshot.activities[0]?.ref)
  expect(prepared?.plan).toEqual([])
  const fresh = prepareBench({ ...initial, timer: "replace" }).prepared!.snapshot.timers[0]!
  expect(fresh.ref).not.toBe(source.snapshot.timers[0]!.ref)
  expect(fresh.deadline).toBe(Date.parse("2026-09-08T11:12:00Z"))
  const cancel = prepareBench({ ...initial, timer: "cancel", activity: "cancel" }).prepared!
  expect(cancel.snapshot.timers).toEqual([])
  expect(cancel.snapshot.activities).toEqual([])
  expect(cancel.plan).toMatchObject([{ _tag: "Stop", member: { ref: source.snapshot.activities[0]!.ref } }])
})

it("can retain, replace or cancel a retry wait independently of the timer", () => {
  const retry = { ...initial, status: "Retrying" } as const
  const { source, prepared } = prepareBench(retry)
  const old = source.snapshot.activities[0]!
  expect(old.status).toBe("Retrying")
  expect(old.retryJournal?.evaluations).toHaveLength(1)
  expect(prepared?.snapshot.activities[0]).toMatchObject({
    status: "Retrying",
    ref: old.ref,
    retryJournal: old.retryJournal,
    deadline: old.deadline,
  })
  const replacement = prepareBench({ ...retry, activity: "replace" }).prepared!
  const next = replacement.snapshot.activities[0]!
  expect(next.ref).not.toBe(old.ref)
  expect(next.retryJournal).toBeUndefined()
  expect(next).toMatchObject({ status: "Running", attempt: 1 })
  expect(replacement.plan).toMatchObject([{ _tag: "Start" }])
  const cancel = prepareBench({ ...retry, activity: "cancel" }).prepared!
  expect(cancel.snapshot.activities).toEqual([])
  expect(cancel.plan).toEqual([])
  expect(prepareBench({ ...retry, activity: "omit" }).violation?._tag).toBe(
    "MigrationSourceActivityMustBeDispositioned",
  )
})

it("distinguishes a typed rejection from disposition and history defects", () => {
  const paused = { ...initial, preset: presets[1] }
  const cleared = prepareBench(paused)
  expect(cleared.source.history).toHaveLength(1)
  expect(cleared.prepared?.snapshot.history).toEqual({})
  for (const [choices, tag] of [
    [{ ...initial, timer: "omit" }, "MigrationSourceTimerMustBeDispositioned"],
    [{ ...initial, activity: "omit" }, "MigrationSourceActivityMustBeDispositioned"],
    [{ ...initial, activity: "replace" }, "MigrationRunningActivityCannotReplace"],
    [{ ...paused, history: histories[1] }, "MigrationHistoryMustMatchDestination"],
    [{ ...paused, history: histories[2] }, "MigrationHistoryMustMatchSource"],
  ] as const) {
    const { violation, rejection } = prepareBench(choices)
    expect(rejection).toBeUndefined()
    expect(violation).toBeInstanceOf(Violation)
    expect(violation?._tag).toBe(tag)
  }
  const draft = prepareBench({ ...initial, preset: presets[2] })
  expect(draft.rejection).toEqual({
    _tag: "MigrationRejected",
    reason: "Cards on round 0 cannot migrate yet",
  })
  expect(draft.source.snapshot.seq).toBe(1)
  expect(draft.source.snapshot.timers).toHaveLength(1)
  expect(draft.source.snapshot.activities[0]?.status).toBe("Running")
  expect(draft.prepared).toBeUndefined()
})

it("keeps the lesson and the IndexedDB engine behind separate dynamic imports", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const having = (text: string) =>
    [...files].filter(([, code]) => code.includes(text)).map(([name]) => name)
  const [engine = "", ...others] = having("motive-demo-migration-")
  expect(engine).toMatch(/^chunks\/treeUpgrade-/u)
  expect(others).toEqual([])
  const lesson = having("migration-bench")
  expect(lesson).toEqual([expect.stringMatching(/^chunks\/migrations-/u)])
  const name = engine.slice("chunks/".length)
  expect(having(name)).toEqual(lesson)
  const source = files.get(lesson[0]!)!
  expect(source.slice(0, source.indexOf(name))).toMatch(/import\(.\.\/$/u)
  expect(having("migration_fences")).not.toContain("site.js")
  expect(having("migration_fences")).not.toContain(lesson[0])
})

it("renders both previews on the server and indexes their outcomes at the correct headings", async () => {
  const catalog = createSiteCatalog()
  const render = (path: string) =>
    Effect.runPromise(
      HtmlServer.renderToHtml(SiteApp, {
        catalog,
        initialRoute: Option.getOrThrow(SiteRoute.parse(path)),
      }),
    )
  const path = "/docs/versioning-and-migrations/migrations"
  const page = await render(path)
  expect(page.failures).toEqual([])
  expect(page.head).toContain(styles)
  expect((await render("/docs/start/getting-started")).head).not.toContain(styles)
  for (const content of [
    "migration-bench",
    "Prepared V2",
    "10:30:00Z",
    "tree-upgrade",
    "Stop after leaf commit",
  ])
    expect(page.html).toContain(content)
  const lesson = catalog.getLesson(path.slice(6))!
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  expect(lesson.companionScenario).toBeUndefined()
  expect(lesson.boundaryCards).toBeUndefined()
  const prose = JSON.stringify(lesson, (key, value) => (key === "code" ? undefined : value))
  expect(prose).not.toMatch(/\u2014|the guides|\bStatechart\b(?!\.named)/iu)
  const { summary, full } = generateLlmsTxt(catalog)
  const { records } = buildSearchIndex(catalog)
  for (const [anchor, name] of [
    ["accounting-for-live-work", "Migration Preparation Bench"],
    ["fencing-and-migrating-trees", "Live Tree Upgrade in IndexedDB"],
  ] as const) {
    const href = path + "#" + anchor
    expect(records.find((item) => item.href === href)?.body).toContain(name)
    for (const doc of [summary, full]) expect(doc).toContain("[" + name + "](" + href + ")")
  }
})
