import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { openRelease } from "../src/demos/namedOccurrences/release.js"
import { namedOccurrences } from "../src/lessons/wave2c/namedOccurrences.js"

it("keeps the opening syntax visible and the shared handler lab in the reference", () => {
  const { lesson } = namedOccurrences
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "two-mounts-one-handler",
    "site-identity",
    "choosing-as-batch-each",
    "namespaces-and-diagnostics",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(1)
  const diagnostics = blocks.find((b) => b._tag === "Table" && b.foldLabel)
  if (diagnostics?._tag !== "Table") throw new Error("Missing diagnostics disclosure")
  expect(diagnostics.foldLabel).toBe("Naming and assembly diagnostics · 12 codes")
  expect(diagnostics.rows).toHaveLength(12)
  expect(diagnostics.rows.map(([code]) => code)).toEqual(
    expect.arrayContaining(lesson.diagnostics.map((code) => "`" + code + "`")),
  )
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
        expect(retry.calls[2]).toMatchObject({ ref: first.cards[1]!.ref, arming: 1, attempt: 2 })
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
          expect(first.cards[i]!.arming).toBe(1)
          expect(entry.arming).toBe(2)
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
