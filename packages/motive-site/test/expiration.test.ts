import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { bench } from "../src/demos/expiration/bench.js"
import { expiry } from "../src/lessons/wave2d/expiry.js"

it("publishes one live bench, its verbatim sources and four standalone programs", () => {
  const { lesson, examples } = expiry
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((section) => section.id)).toEqual(["expiry-boundary", "settlement-order"])
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(1)
  for (const name of ["venue.ts", "code-store.ts"]) {
    const text = readFileSync(new URL("../src/demos/expiration/" + name, import.meta.url), "utf8")
    expect(blocks.find((b) => b._tag === "Code" && b.filename === name)).toMatchObject({
      code: text.trimEnd(),
    })
  }
  expect(examples).toHaveLength(4)
  for (const [index, example] of examples.entries()) {
    expect(example.beatId).toBeUndefined()
    expect(example.id).toBe("expiration-and-acknowledgement-0" + (index + 1))
    expect(
      blocks.some(
        (block) => block._tag === "Paragraph" && block.text.includes("/playground?example=" + example.id),
      ),
    ).toBe(true)
  }
})

it("refuses an unpublished code and keeps its first deadline across publication, exit, re-entry and interruption", () => {
  const step = bench()
  expect(step("read")).toMatchObject({
    admission: 'ResourceUnavailable · reason: "Expired"',
    acquired: 0,
    handler: 0,
  })
  const first = step("publish").live!
  step("tick")
  expect(step("publish")).toMatchObject({ now: 40, live: { generation: first.generation, deadline: 100 } })
  expect(step("close")).toMatchObject({ open: false, live: { detached: true } })
  expect(step("read").admission).toContain("Closed")
  expect(step("close")).toMatchObject({ open: true, live: { detached: true, deadline: 100 } })
  expect(step("interrupt").live?.detached).toBe(true)
  const expired = step("expire")
  expect(expired).toMatchObject({
    now: 100,
    state: "Interrupted",
    live: undefined,
    generations: [{ winner: "Expire" }],
  })
  expect(step("tick").packets.map((p) => p.call.order)).toEqual([1, 2, 3])
})

it.each(["expire", "ack", "finish"])("keeps a single winner when %s happens first", (first) => {
  const step = bench()
  step("policy")
  step("publish")
  step("tick")
  step("tick")
  expect(step("read")).toMatchObject({ readers: 1, acquired: 1, handler: 1, admission: "Granted" })
  const winner = step(first)
  expect(winner.live).toBeUndefined()
  expect(winner.readers).toBe(first === "finish" ? 0 : 1)
  expect(step("finish")).toMatchObject({ readers: 0, release: "Succeeded" })
  step("tick")
  const after = step("ack")
  expect(after.packets.map((p) => p.call._tag)).toEqual([
    "Publish",
    first === "expire" ? "Expire" : first === "ack" ? "Acknowledge" : "Consume",
  ])
  expect(after.cell).toEqual({ _tag: "Deleted", order: 3 })
  expect(step("read").admission).toContain("Expired")
})
it("releases an ordinary reader without consuming and cancels an exiting reader", () => {
  const step = bench()
  step("publish")
  step("read")
  expect(step("finish")).toMatchObject({ release: "Succeeded", live: { deadline: 100 } })
  step("read")
  expect(step("close")).toMatchObject({ release: "Cancelled", readers: 0, live: { detached: true } })
})
it("fences an old generation even at the replacement deadline", () => {
  const step = bench()
  const second = step("race")
  expect(second.packets[1]?.call).toMatchObject({
    _tag: "Acknowledge",
    evidence: { gate: "A" },
    order: 2,
    key: "code-1",
  })
  expect(second.generations[0]!.id).not.toBe(second.live!.generation)
  expect(step("stale")).toMatchObject({ notice: expect.stringContaining("Stale"), live: { deadline: 140 } })
  expect(step("expire").packets.map((p) => p.call._tag)).toEqual([
    "Publish",
    "Acknowledge",
    "Publish",
    "Expire",
  ])
})
it("holds Expire, then ignores a late call and a duplicate by identity until the new expiry arrives", () => {
  const step = bench()
  const current = step("late-expire").cell
  expect(current).toEqual({ _tag: "Published", order: 3, value: "code-1 (v2)" })
  expect(step("deliver-2")).toMatchObject({ naive: undefined, cell: current, loads: 2 })
  expect(step("deliver-3").cell).toBe(current)
  expect(step("deliver-3").loads).toBe(2)
  step("expire")
  expect(step("auto")).toMatchObject({ naive: undefined, cell: { _tag: "Deleted", order: 4 } })
})
it("keeps the tombstone and never loads a stale publication", () => {
  const step = bench()
  const tombstone = step("late-publish").cell
  expect(tombstone).toEqual({ _tag: "Deleted", order: 2 })
  expect(step("deliver-1")).toMatchObject({ naive: "code-1 (v1)", loads: 0 })
  expect(step("deliver-1").cell).toBe(tombstone)
})
