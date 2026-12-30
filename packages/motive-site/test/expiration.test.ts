import { readFileSync } from "node:fs"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { bench } from "../src/demos/expiration/bench.js"
import { codeStore } from "../src/demos/expiration/code-store.js"
import { expiry } from "../src/lessons/wave2d/expiry.js"

it("places each lab at its teaching section and preserves all six fragment targets", () => {
  const { lesson, examples } = expiry
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((section) => section.id)).toEqual(["expiry-boundary", "settlement-order"])
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(
    lesson.proseSections.map(({ id, headingAlias, blocks }) => ({
      anchors: [
        id,
        headingAlias,
        ...blocks.flatMap((b) => (b._tag === "Subheading" && b.headingAlias ? [b.headingAlias] : [])),
      ],
      labs: blocks.flatMap((b) => (b._tag === "Explorable" ? [b.title] : [])),
    })),
  ).toEqual([
    { anchors: ["expiry-boundary", "beat-1", "beat-2", "beat-3"], labs: ["Retention timeline"] },
    { anchors: ["settlement-order", "beat-4"], labs: ["Settlement wire"] },
  ])
  for (const name of ["venue.ts", "code-store.ts"]) {
    const text = readFileSync(new URL("../src/demos/expiration/" + name, import.meta.url), "utf8")
    expect(blocks.find((b) => b._tag === "Code" && b.filename === name)).toMatchObject({
      code: text.trimEnd(),
      foldLabel: expect.any(String),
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

it("opens with a published code and replays the selected scenario on a policy change", () => {
  const step = bench()
  expect(step("first")).toMatchObject({
    scenario: "first",
    readOutcome: "Expired",
    beforePublication: true,
    acquired: 0,
    handler: 0,
    live: { deadline: 100 },
  })
  expect(step("read")).toMatchObject({ readOutcome: "Granted", beforePublication: false })
  expect(step("retain").readers).toBe(1)
  expect(step("consume")).toMatchObject({ scenario: "first", consume: true, readers: 0 })
  step("read")
  expect(step("finish").generations[0]?.winner).toBe("Consume")
  step("detached")
  expect(step("retain")).toMatchObject({ scenario: "detached", consume: false, now: 60, open: false })
})

it("refuses an unpublished code and keeps its first deadline across publication, exit, re-entry and interruption", () => {
  const step = bench()
  expect(step("read")).toMatchObject({
    readOutcome: "Expired",
    acquired: 0,
    handler: 0,
  })
  const first = step("publish").live!
  step("tick")
  expect(step("publish")).toMatchObject({ now: 40, live: { generation: first.generation, deadline: 100 } })
  expect(step("close")).toMatchObject({ open: false, live: { detached: true } })
  expect(step("read").readOutcome).toContain("Closed")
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
  step("consume")
  step("tick")
  step("tick")
  expect(step("read")).toMatchObject({ readers: 1, acquired: 1, handler: 1, readOutcome: "Granted" })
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
  expect(step("read").readOutcome).toContain("Expired")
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

it("abandons every staged path for the cancelled grant and publishes sibling paths independently", () => {
  const { hooks, staged } = codeStore()
  const step = bench()
  const first = step("publish").packets[0]!.call
  const second = step("publish").packets[1]!.call
  for (const op of [first, second]) {
    Effect.runSync(hooks.prepare({ ...op, material: "code" }))
    Effect.runSync(hooks.prepare({ ...op, path: ["copy"], material: "copy" }))
  }
  expect(first.path).toEqual(["code"])
  expect(staged.get(first.grant.id)?.size).toBe(2)
  Effect.runSync(hooks.abandon({ ...first, path: [] }))
  Effect.runSync(hooks.abandon({ ...first, path: [] }))
  expect(staged.has(first.grant.id)).toBe(false)
  expect(staged.get(second.grant.id)?.size).toBe(2)
  Effect.runSync(hooks.settle(second))
  expect([...staged.get(second.grant.id)!.values()]).toEqual(["copy"])
  Effect.runSync(hooks.settle({ ...second, path: ["copy"], order: second.order + 1 }))
  expect(staged.size).toBe(0)
})

it("keeps the soft expiry reader alive while a separate wire replays a late publication", () => {
  const timeline = bench()
  const wire = bench()
  expect(timeline("soft")).toMatchObject({ now: 100, readOutcome: "Granted", readers: 1, live: undefined })
  wire("late-publish")
  expect(wire("deliver-1").naive).toBe("code-1 (v1)")
  expect(timeline("finish").release).toBe("Succeeded")
  expect(timeline("read").readOutcome).toBe("Expired")
})
