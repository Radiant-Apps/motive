import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"
import { durableKeys } from "../src/lessons/wave2d/durableKeys.js"
import {
  initial,
  inspect,
  openComparison,
  preset,
  presets,
  project,
} from "../src/demos/resourceInput/model.js"

it("reads the projected claim, committed input and acquired manuscript independently", () => {
  for (const classified of [false, true]) {
    for (const contention of ["Wait", "FailFast"] as const) {
      const view = inspect({ ...initial, classified, contention, permits: 2 })
      if (typeof view === "string") throw new Error(view)
      const attrs = { key: "embargo-42", permits: 2, ...(classified && { serviceClass: "breaking" }) }
      expect(view.producer).toEqual({
        manuscript: { _tag: "ResourceClaim", resource: "Manuscript", ...attrs },
        rubricVersion: 2,
      })
      expect(view.durable).toEqual({ manuscript: { ...attrs, contention }, rubricVersion: 2 })
      const acquired = view.acquire()
      expect(acquired.handler).toEqual({
        manuscript: { body: "The tide turned before dawn.", embargoed: true, title: "The night crossing" },
        rubricVersion: 2,
      })
      expect(view.matches()).toBe(0)
      expect(view.bytes).toBe(new TextEncoder().encode(JSON.stringify(view.durable)).length)
      acquired.release()
    }
  }
  const collision = inspect({ ...initial, key: "The tide turned before dawn." })
  if (typeof collision === "string") throw new Error(collision)
  expect(collision.matches()).toBeGreaterThan(0)
  expect(inspect({ ...initial, key: "" })).toBe("InvalidResourceKey")
  expect(() => project({ ...initial, key: "" })).toThrow("Schema validation failed")
  expect(inspect({ ...initial, permits: 0 })).toBe("PositivePermitsRequired")
  expect(inspect({ ...initial, key: "é".repeat(550) })).toBe("KeyTooLong")
})

it("runs the real handler with each admitted grant and preserves the prior invocation on rejection", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const compare = yield* openComparison
        const same = preset(presets[0])
        const alias = yield* compare(same)
        expect(alias.error).toBeUndefined()
        expect(alias.a.keyId).toBe('${"revision":3,"slug":"embargo-42"}')
        expect(alias.a.keyId).toBe(alias.b.keyId)
        expect(alias.claims).toMatchObject([
          { keyId: alias.a.keyId, path: ["primary"], aliases: [["references", 0, "source"]] },
        ])
        expect(alias.calls).toBe(1)
        expect(alias.handler.primary).toBe(alias.handler.references[0]!.source)
        const swapped = yield* compare({ ...same, reversed: false })
        expect(swapped.b.keyId).toBe(alias.b.keyId)
        for (const name of presets.slice(1, 4)) {
          const rejected = yield* compare(preset(name))
          expect(rejected.error).toBe("ResourceClaimConflict")
          expect(rejected.claims).toBe(swapped.claims)
          expect(rejected.handler).toBe(swapped.handler)
        }
        const two = yield* compare(preset(presets[4]))
        expect(two.claims.map((c) => c.keyId)).toEqual([two.a.keyId, two.b.keyId])
        expect(two.calls).toBe(2)
        expect(two.handler.primary).not.toBe(two.handler.references[0]!.source)
        const waiting = yield* compare(preset(presets[5]))
        expect(waiting.error).toBe("MultipleWaitingResourceClaims")
        expect(waiting.claims).toBe(two.claims)
        const distinct = yield* compare({
          ...same,
          primary: { ...same.primary, revision: 4, contention: "FailFast" },
        })
        expect(distinct.claims.map((c) => c.keyId)).toEqual([distinct.b.keyId, distinct.a.keyId])
      }),
    ),
  )
})

it("keeps the published example routes in the browser, search and llms-full.txt", async () => {
  const site = createSiteCatalog()
  const index = buildSearchIndex(site)
  const { full } = generateLlmsTxt(site)
  const anchors = durableKeys.lesson.proseSections.flatMap(({ id, blocks }) => [
    id,
    ...blocks.flatMap((b) => (b._tag === "Subheading" ? [b.id] : [])),
  ])
  expect(anchors).toEqual(expect.arrayContaining(["beat-1", "beat-2", "input-boundary"]))
  for (const example of durableKeys.examples) {
    const browser = createBrowserCatalog()
    const search = { example: example.id }
    const href = SiteRoute.Playground.href({ search })
    await browser.loader(SiteRoute.Playground({ search }))?.()
    expect(browser.catalog.getPlaygroundExample(example.id)?.sourceCode).toBe(example.sourceCode)
    expect(index.records.some((r) => r.href === href)).toBe(true)
    expect(full).toContain(href)
  }
})

it("assembles all four copied listings and exercises matching and conflicting permits", () => {
  const dir = mkdtempSync(join(import.meta.dirname, "../.manuscript-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  for (const { blocks } of durableKeys.lesson.proseSections) {
    for (const block of blocks) {
      if (block._tag === "Code" && block.filename) writeFileSync(join(dir, block.filename), block.code)
    }
  }
  expect(readdirSync(dir)).toHaveLength(4)
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict"
    import { Effect, Result } from "effect"
    import { Rules, Simulator, State, Statechart } from "@radiantops/motive"
    import { Manuscript, ReviewManuscript } from "./manuscript-input.ts"
    import "./review-brief.ts"
    import "./review-failure.ts"
    import { CompareChart } from "./compare-revisions.ts"

    // Use a plain literal to check the structural rule during normal arming.
    const arm = key => {
      const rules = Rules.of()
      class Reviewing extends State.Atomic()("Reviewing") {
        static rules = rules(this, ({ provide, invoke, on }) => [
          provide(Manuscript),
          invoke(ReviewManuscript, () => ({
            manuscript: { _tag: "ResourceClaim", resource: "Manuscript", key, permits: 1 },
            rubricVersion: 2,
          })),
          on(ReviewManuscript.Done),
          on(ReviewManuscript.Error),
        ])
      }
      return Effect.runSync(Effect.result(Simulator.make(Statechart.make(Reviewing))))
    }
    assert.equal(Result.getOrThrow(arm("doc-42")).snapshot.activities[0].claims.length, 1)
    const invalid = arm("").failure
    assert.equal(invalid._tag, "SimulatorDefect")
    assert.match(invalid.detail, /Schema validation failed/u)

    const start = referencePermits => Effect.runSync(Effect.result(Simulator.make(CompareChart, {
      input: { slug: "embargo-42", revision: 3, referencePermits },
    })))
    const claims = Result.getOrThrow(start(1)).snapshot.activities[0].claims
    assert.equal(claims.length, 1)
    assert.deepEqual(claims[0].aliases, [["references", 0, "source"]])
    assert.equal(start(2).failure._tag, "ResourceClaimConflict")
  `,
    ],
    { cwd: dir, timeout: 10000 },
  )
})
