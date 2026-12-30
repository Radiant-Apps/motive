import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { openBench } from "../src/demos/engines/memory.js"
import { engines } from "../src/lessons/wave2e/engines.js"
import { SiteApp } from "../src/pages/SiteApp.js"

it("keeps both incoming links and renders dormant labs without browser services", async () => {
  const catalog = createSiteCatalog()
  const { lesson } = engines
  expect(lesson.pageLayout).toBe("hub")
  expect(lesson.beats).toEqual([])
  expect(lesson.exercises).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "wiring",
    "memory",
    "boundaries",
    "worker",
    "limits",
  ])
  const page = await Effect.runPromise(
    HtmlServer.renderToHtml(SiteApp, {
      catalog,
      initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/" + lesson.id)),
    }),
  )
  expect(page.failures).toEqual([])
  expect(page.html).toContain('data-explorable="commit-bench"')
  expect(page.html).toContain('data-explorable="worker-succession"')
  expect(page.html).toContain("Connect tabs to start")
  expect(page.html).not.toContain("\u2014")
  expect(
    lesson.proseSections
      .at(-1)
      ?.blocks.filter((b) => b._tag === "Table")
      .map((t) => t.rows.length),
  ).toEqual([5, 12, 7])
})

it("loads each listing directly by Playground ID without a phantom story step", async () => {
  const blocks = engines.lesson.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
  const listings = blocks.filter((block) => block.filename)
  const excerpts = blocks.filter((block) => !block.filename)
  expect(excerpts.map((block) => block.expand)).toEqual([true, true, true, true])
  for (const [i, source] of [0, 1, 1, 2].entries()) {
    const code = excerpts[i]!.code
    expect(code.split("\n").length).toBeLessThanOrEqual(15)
    expect(listings[source]!.code).toContain(code)
  }
  expect(listings.map((l) => l.filename)).toEqual(["engines-01.ts", "engines-02.ts", "engines-03.ts"])
  for (const listing of listings) {
    const browser = createBrowserCatalog()
    const example = listing.filename!.slice(0, -3)
    await browser.loader(SiteRoute.Playground({ search: { example } }))?.()
    const program = browser.catalog.getPlaygroundExample(example)
    expect(program?.beatId).toBeUndefined()
    expect(program?.sourceCode).toBe(listing.code)
    expect(program?.mode).toBe(example === "engines-01" ? "browser" : "host")
  }
})

it("keeps the committed decision while the sink waits, replays a receipt, refuses a conflict and loses the head on close", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openBench
        expect(yield* act("birth")).toMatchObject({ head: "Draft #1", outcome: "Started #1" })
        const sent = yield* act("publish")
        expect(sent).toMatchObject({
          head: "Published #2",
          timeline: [1, 2],
          count: 1,
          hold: true,
          commit: {
            address: "IndexRequested",
            delivery: { event: { edition: 1 }, stamp: { seq: 2 }, redelivery: "fresh" },
          },
        })
        expect(sent.commit?.delivery.idempotencyKey).toBeTruthy()
        expect(yield* act("replay")).toMatchObject({
          outcome: "Handled #2 · CommandReceipt · guide-1",
          timeline: [1, 2],
          count: 1,
        })
        expect(yield* act("conflict")).toMatchObject({
          outcome: "Conflict · guide-1 (edition 2)",
          count: 1,
          head: "Published #2",
        })
        expect(yield* act("close")).toMatchObject({
          head: "InstanceNotStarted",
          interrupted: true,
          count: 0,
          timeline: [],
          commit: sent.commit,
        })
        expect(yield* act("birth")).toMatchObject({ timeline: [1], head: "Draft #1" })
        yield* act("publish")
        expect(yield* act("hold")).toMatchObject({ hold: false, count: 1 })
      }),
    ),
  )
})
