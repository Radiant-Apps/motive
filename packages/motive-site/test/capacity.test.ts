import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { contention } from "../src/lessons/wave2d/contention.js"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { openPool } from "../src/demos/capacity/pool.js"
import { openComparison } from "../src/demos/capacity/disciplines.js"

it("preserves exact finishes through a pause and grants four different sequences", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const step = yield* openComparison
      const initial = step("Start")
      const weighted = initial.books[3]!.requests
      expect(weighted.map((r) => r.order)).toEqual([1, 2, 3, 4, 5])
      expect(weighted.map((r) => r.finish)).toEqual([
        [2n, 1n],
        [4n, 1n],
        [8n, 3n],
        [10n, 3n],
        [4n, 1n],
      ])
      const paused = step("pause")
      expect(paused.capacity).toBe(0)
      expect(paused.books.map((b) => b.requests)).toEqual(initial.books.map((b) => b.requests))
      expect(paused.books.map((b) => b.held)).toEqual([2, 2, 2, 2])
      const grown = step("grow")
      expect(grown.books[2]!.requests.find((r) => r.key === "export-4k")).toMatchObject({
        status: "Waiting",
        overtakes: 1,
      })
      expect(grown.preview).toBe(false)
      expect(step("shrink").books.map((b) => b.held)).toEqual([4, 4, 4, 4])
      step("grow")
      const freed = step("transcode")
      expect(freed.preview).toBe(true)
      expect(freed.tieWon).toBe(false)
      const done = step("preview")
      expect(done.books.map((b) => b.history)).toEqual([
        ["transcode-01", "export-4k", "preview-cut", "scrub-grade"],
        ["transcode-01", "preview-cut", "scrub-grade", "playback-qc"],
        ["transcode-01", "preview-cut", "export-4k", "scrub-grade"],
        ["transcode-01", "preview-cut", "scrub-grade", "export-4k"],
      ])
      expect(done.tieWon).toBe(true)
      for (const book of done.books) {
        expect(book.requests.map((r) => r.status)).toEqual(["Granted", "Granted", "Waiting"])
        for (const row of book.requests)
          expect(row.arrival).toBe(weighted.find((r) => r.key === row.key)!.order)
      }
      expect(done.books[3]!.requests.map((r) => r.arrival)).toEqual([4, 2, 5])
    }),
  ))

it("routes actual refusals while keeping the waiter alive across the second probe", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const step = yield* openPool
        expect(yield* step("large")).toMatchObject({ outcome: "ExceedsCapacity: 3p > cap 2", runs: 0 })
        expect(yield* step("grow")).toMatchObject({
          holder: { key: "gpu-a", permits: 2 },
          book: { group: { capacity: 4, exclusive: true } },
        })
        expect(yield* step("same")).toMatchObject({ outcome: "Busy: gpu-a held exclusively", runs: 0 })
        const queued = yield* step("queue")
        expect(queued.waiter).toMatchObject({ key: "gpu-a", permits: 1 })
        const blocked = yield* step("other")
        expect(blocked).toMatchObject({
          outcome: "Busy: blocked behind gpu-a waiter",
          runs: 0,
          released: 0,
        })
        expect(blocked.book.requests).toEqual(queued.book.requests)
        expect(yield* step("cancel")).toMatchObject({
          outcome: "Waiter withdrawn: never granted, so no release hook runs",
          waiter: undefined,
          released: 0,
          runs: 0,
        })
        expect(yield* step("other")).toMatchObject({
          outcome: "Granted: probe acquired and immediately released gpu-b",
          runs: 1,
          released: 1,
        })
      }),
    ),
  ))

it("queues at zero, returns Busy on pause and withdraws without a release", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const step = yield* openPool
        expect(yield* step("other")).toMatchObject({ outcome: "Busy: 1p requested, 0p free", runs: 0 })
        expect(yield* step("pause")).toMatchObject({
          holder: { permits: 2 },
          book: { group: { capacity: 0 } },
        })
        expect(yield* step("large")).toMatchObject({ outcome: "Busy: pool paused at 0" })
        const queued = yield* step("queue")
        expect(queued.waiter?.key).toBe("gpu-a")
        expect((yield* step("shrink")).waiter).toEqual(queued.waiter)
        expect(yield* step("cancel")).toMatchObject({ waiter: undefined, released: 0, runs: 0 })
      }),
    ),
  ))

it("keeps all four standalone examples visible and attaches both labs to the original article", () => {
  const { lesson } = contention
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map(({ id }) => id)).toEqual([
    "permits-and-exclusivity",
    "fail-fast-and-waiting",
    "capacity-boundary",
    "observing-the-ledger",
  ])
  expect(
    lesson.proseSections.map(({ blocks }) =>
      blocks.filter((b) => b._tag === "Explorable").map((b) => b.title),
    ),
  ).toEqual([[], ["Contention in RenderStudio"], ["Four scheduling disciplines"], []])
  const boundary = lesson.proseSections[1]!.blocks.find((b) => b._tag === "Table")!
  expect(boundary.rows.map((row) => row[1])).toEqual([
    expect.stringContaining("one 1-permit grant"),
    expect.stringContaining("ResourceClaimConflict"),
    expect.stringContaining("MultipleWaitingResourceClaims"),
  ])
  const snippets = lesson.proseSections.flatMap(({ blocks }) => blocks.filter((b) => b._tag === "Code"))
  expect(snippets).toHaveLength(4)
  for (const block of snippets) {
    expect(block.expand).toBe(true)
    expect(block.language).toBe("ts")
    expect(block.code).not.toContain("/driver")
    expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
  }
})
