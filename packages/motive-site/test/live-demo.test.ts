import { createRequire } from "node:module"
import { join } from "node:path"
import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { bundleBrowser } from "../scripts/build-site.mjs"
import { demoStyles } from "../src/components/LiveDemo.js"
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
        expect(stopped.map((row) => row.migrations.length)).toEqual([1, 0, 0])
        const { commit, after, retry } = yield* upgrade
        expect(names(commit.committed)).toEqual(["Node", "Graph"])
        expect(commit.epoch).toBe(epoch)
        expect(after).toEqual(before)
        expect(yield* retry).toMatchObject({ epoch, committed: [], root: { _tag: "AlreadyMigrated" } })
      }),
    ),
  )
})

it("loads the block with its lesson, and the engine only once a reader starts the demo", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const having = (text: string) =>
    [...files].filter(([, code]) => code.includes(text)).map(([name]) => name)
  const [chunk = "", ...others] = having("Stop After Leaf Commit")
  expect(chunk).toMatch(/^chunks\/migrationDemo-/u)
  expect(others).toEqual([])
  const lesson = having("motive-live-demo")
  expect(lesson).toEqual([expect.stringMatching(/^chunks\/migrations-/u)])
  // A static import would fetch the engine with the page.
  const name = chunk.slice("chunks/".length)
  expect(having(name)).toEqual(lesson)
  const source = files.get(lesson[0]!)!
  expect(source.slice(0, source.indexOf(name))).toMatch(/import\(.\.\/$/u)
})

it("ships the demo's styles with its lesson alone, and describes it to search and llms.txt", async () => {
  const catalog = createSiteCatalog()
  const render = (path: string) =>
    Effect.runPromise(
      HtmlServer.renderToHtml(SiteApp, {
        catalog,
        initialRoute: Option.getOrThrow(SiteRoute.parse(path)),
      }),
    )
  const lesson = "/docs/versioning-and-migrations/migrations"
  const page = await render(lesson)
  expect(page.failures).toEqual([])
  expect(page.head).toContain(demoStyles)
  expect((await render("/docs/start/getting-started")).head).not.toContain(demoStyles)

  const href = lesson + "#participant-receipts"
  const { body } = buildSearchIndex(catalog).records.find((item) => item.href === href)!
  const { full } = generateLlmsTxt(catalog)
  for (const text of ["Which deadline governs a card already in review?", "keeps its original deadline"]) {
    expect(body).toContain(text)
    expect(full).toContain(text)
  }
  expect(full).toContain("[Live tree upgrade](" + href + ")")
})
