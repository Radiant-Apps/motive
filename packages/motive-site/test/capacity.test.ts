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
      expect(freed.complete).toBe(false)
      const done = step("preview")
      expect(done.books.map((b) => b.history)).toEqual([
        ["transcode-01", "export-4k", "preview-cut", "scrub-grade"],
        ["transcode-01", "preview-cut", "scrub-grade", "playback-qc"],
        ["transcode-01", "preview-cut", "export-4k", "scrub-grade"],
        ["transcode-01", "preview-cut", "scrub-grade", "export-4k"],
      ])
      expect(done.complete).toBe(true)
    }),
  ))

it("routes actual refusals while keeping the waiter alive across the second probe", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const step = yield* openPool
        expect(yield* step("large")).toMatchObject({ result: "ExceedsCapacity", runs: 0 })
        expect(yield* step("grow")).toMatchObject({
          held: 2,
          book: { group: { capacity: 4, exclusive: true } },
        })
        expect(yield* step("same")).toMatchObject({ result: "Busy", runs: 0 })
        const queued = yield* step("queue")
        expect(queued.waiting).toEqual(["gpu-a"])
        const blocked = yield* step("other")
        expect(blocked).toMatchObject({ result: "Busy", runs: 0, released: 0, complete: false })
        expect(blocked.book.requests).toEqual(queued.book.requests)
        expect(yield* step("cancel")).toMatchObject({
          withdrawn: true,
          waiting: [],
          released: 0,
          runs: 0,
          complete: true,
        })
        expect(yield* step("other")).toMatchObject({ result: "Granted", runs: 1, released: 1 })
      }),
    ),
  ))

it("queues at zero, returns Busy on pause and withdraws without a release", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const step = yield* openPool
        expect(yield* step("other")).toMatchObject({ result: "Busy", runs: 0 })
        expect(yield* step("pause")).toMatchObject({ held: 2, book: { group: { capacity: 0 } } })
        expect(yield* step("large")).toMatchObject({ result: "Busy" })
        const queued = yield* step("queue")
        expect(queued.waiting).toHaveLength(1)
        expect((yield* step("shrink")).waiting).toEqual(queued.waiting)
        expect(yield* step("cancel")).toMatchObject({
          withdrawn: true,
          released: 0,
          runs: 0,
          complete: false,
        })
      }),
    ),
  ))

it("coalesces equal claims and distinguishes both invalid inputs without changing the pool", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const step = yield* openPool
        const { book, input } = yield* step("matching")
        expect(input).toMatchObject({ grants: 1, paths: [["audit"], ["primary"]] })
        expect(yield* step("conflict")).toMatchObject({
          book,
          input: { diagnostic: "ResourceClaimConflict", grants: 0 },
        })
        expect(yield* step("distinct")).toMatchObject({
          book,
          input: { diagnostic: "MultipleWaitingResourceClaims", grants: 0 },
        })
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
  const snippets = lesson.proseSections.flatMap(({ blocks }) => blocks.filter((b) => b._tag === "Code"))
  expect(snippets).toHaveLength(4)
  for (const block of snippets) {
    expect(block.expand).toBe(true)
    expect(block.language).toBe("ts")
    expect(block.code).not.toContain("/driver")
    expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
  }
})
