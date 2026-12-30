import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { groups, probe } from "../src/demos/namedOccurrences/probe.js"
import { openRelease } from "../src/demos/namedOccurrences/release.js"
import { namedOccurrences } from "../src/lessons/wave2c/namedOccurrences.js"

it("keeps the opening syntax visible and both labs in the reference", () => {
  const { lesson } = namedOccurrences
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "two-mounts-one-handler",
    "site-identity",
    "choosing-as-batch-each",
    "namespaces-and-diagnostics",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const sources = blocks.filter((b) => b._tag === "Code")
  expect(sources[0]).toMatchObject({ expand: true, filename: "render-aliases.ts" })
  expect(sources).toHaveLength(2)
  for (const { code } of sources) {
    expect(code).toContain('const RenderAsset = Activity.make("RenderAsset", {')
    expect(code).toContain(
      'const Hero = RenderAsset.as("Hero")\nconst Thumbnail = RenderAsset.as("Thumbnail")',
    )
  }
  for (const { filename, code } of sources)
    expect(analyzeChartStyleSource(filename ?? "aliases.ts", code)).toEqual([])
})

it("retries only Thumbnail and carries its warning into Ready", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const dispatch = yield* openRelease
        const first = yield* dispatch("start")
        expect(first.phase).toBe("Rendering")
        expect(first.calls).toHaveLength(2)
        expect(first.cards).toMatchObject([
          {
            address: { statePath: "Rendering", occurrence: "Hero" },
            input: { variant: "hero", width: 1600 },
            attempt: 1,
            limit: 3,
          },
          {
            address: { statePath: "Rendering", occurrence: "Thumbnail" },
            input: { variant: "thumbnail", width: 320 },
            attempt: 1,
            limit: 2,
          },
        ])
        expect(first.cards[0]!.ref).not.toBe(first.cards[1]!.ref)
        const retry = yield* dispatch("Fail:Thumbnail")
        expect(retry.cards[0]).toEqual(first.cards[0])
        expect(retry.calls[2]).toMatchObject({ ref: first.cards[1]!.ref, attempt: 2 })
        const warned = yield* dispatch("Fail:Thumbnail")
        expect(warned.cards[0]).toEqual(first.cards[0])
        expect(warned.cards[1]).toMatchObject({
          status: "Error",
          field: "thumbnailWarning",
          result: "thumbnail unavailable",
          enabled: false,
        })
        const ready = yield* dispatch("Resolve:Hero")
        expect(ready.phase).toBe("Ready")
        expect(ready.cards[0]!.result).toBe("hero-1600.webp")
        expect(ready.cards[1]).toEqual(warned.cards[1])
        expect(ready.calls).toHaveLength(3)
      }),
    ),
  )
})

it("reenters both mounts, then exhausts Hero without retrying Thumbnail", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const dispatch = yield* openRelease
        yield* dispatch("start")
        yield* dispatch("Fail:Hero")
        const first = yield* dispatch("Fail:Thumbnail")
        const reset = yield* dispatch("Reenter")
        for (const [i, entry] of reset.cards.entries()) {
          expect(entry.ref).not.toBe(first.cards[i]!.ref)
          expect(entry.attempt).toBe(1)
        }
        yield* dispatch("Fail:Hero")
        const last = yield* dispatch("Fail:Hero")
        expect(last.cards[0]!.attempt).toBe(3)
        expect(last.cards[1]).toEqual(reset.cards[1])
        const failed = yield* dispatch("Fail:Hero")
        expect(failed.phase).toBe("Failed")
        expect(failed.cards.map((c) => c.status)).toEqual(["Error", "Cancelled"])
        expect(failed.calls).toHaveLength(8)
      }),
    ),
  )
})

it.each(["Hero", "Thumbnail"])("settles %s first and stores both files", async (first) => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const dispatch = yield* openRelease
        yield* dispatch("start")
        const partial = yield* dispatch("Resolve:" + first)
        expect(partial.phase).toBe("Rendering")
        const ready = yield* dispatch(first === "Hero" ? "Resolve:Thumbnail" : "Resolve:Hero")
        expect(ready.phase).toBe("Ready")
        expect(ready.cards.map((entry) => entry.result)).toEqual(["hero-1600.webp", "thumbnail-320.webp"])
      }),
    ),
  )
})

it("executes every preset and reports the actual stage and violation", () => {
  expect(groups.map((g) => g.presets.length)).toEqual([6, 3, 5])
  for (const [id, tag] of Object.entries({
    reserved: "OccurrenceNameReserved",
    empty: "InvalidOccurrenceName",
    dotted: "InvalidOccurrenceName",
    pool: "ResourceNameReserved",
    poolDot: "InvalidResourceName",
    child: "DuplicateOccurrence",
    reuse: "OccurrenceMountsAtMostOnce",
    listener: "AmbiguousInjection",
    spread: "InvalidOccurrence",
    spreadPool: "ResourceSiteRequired",
  })) {
    expect(probe(id)).toMatchObject({
      ok: false,
      tag,
      message: expect.stringContaining(tag),
      stage: ["reserved", "empty", "dotted", "pool", "poolDot"].includes(id) ? "Runtime" : "Assembly",
    })
  }
  expect(probe("reserved")).toMatchObject({ literal: true })
  expect(probe("pool")).toMatchObject({ literal: false })
  for (const [id, paths] of Object.entries({
    hero: ["/Activity/Hero"],
    timer: ["/Activity/Audit", "/Timer/Audit"],
    resource: ["/Activity/Audit", "/Provider/Audit"],
    distinct: ["Draft/Activity/Check", "Review/Activity/Check"],
  })) {
    const result = probe(id)
    if (!result.ok) throw new Error(result.message)
    expect(result.mounts.join(" ")).not.toContain("%2f")
    expect(result.mounts).toHaveLength(paths.length)
    expect(new Set(result.mounts).size).toBe(paths.length)
    for (const path of paths)
      expect(result.mounts.some((m) => m.startsWith("mount:state:") && m.endsWith(path))).toBe(true)
  }
})
