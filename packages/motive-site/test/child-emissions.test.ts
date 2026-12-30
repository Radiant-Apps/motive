import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Snapshot } from "@radiantops/motive/driver"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { openChannels } from "../src/demos/emissions/channels.js"
import { DeliveryQueue } from "../src/demos/emissions/cursor.js"
import { BookExportChart } from "../src/demos/emissions/family-emissions.js"
import { childEmissions } from "../src/lessons/wave2c/childEmissions.js"

it("keeps external receipts, commands and subscribed progress independent across Layer changes", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openChannels
        const initial = yield* run("Start")
        expect(initial).toMatchObject({ seq: 1, childSeq: 1, childThrough: 0, receipts: [] })
        const progress = yield* run("40")
        expect(progress).toMatchObject({
          seq: 2,
          childSeq: 2,
          childThrough: 1,
          fromChild: 40,
          fromExternal: 0,
        })
        const beat = yield* run("heartbeat")
        expect(beat).toMatchObject({
          seq: 2,
          childSeq: 3,
          childThrough: 1,
          receipts: [
            { event: { _tag: "RenderProgress", percent: 40 } },
            { event: { _tag: "RenderHeartbeat" } },
          ],
        })
        const plain = yield* run("external")
        expect(plain).toMatchObject({
          seq: 3,
          childSeq: 3,
          childThrough: 1,
          fromChild: 40,
          fromExternal: 50,
          receipts: beat.receipts,
        })
        expect(yield* run("toggle")).toEqual({ ...plain, bound: false })
        const unbound = yield* run("80")
        expect(unbound).toMatchObject({
          seq: 4,
          childSeq: 4,
          childThrough: 2,
          fromChild: 80,
          fromExternal: 50,
          receipts: plain.receipts,
        })
        const quiet = yield* run("heartbeat")
        expect(quiet).toEqual({ ...unbound, childSeq: 5 })
        expect(yield* run("toggle")).toEqual({ ...quiet, bound: true })
        const resumed = yield* run("80")
        expect(resumed).toMatchObject({ seq: 5, childThrough: 3 })
        expect(new Set(resumed.receipts.map((r) => r.idempotencyKey)).size).toBe(3)
      }),
    ),
  )
})

it("holds early packets and advances the parent once per subscribed emission", () => {
  const q = new DeliveryQueue()
  q.produce("first")
  q.produce("second")
  q.produce("finish")
  expect(q.child._tag).toBe("Done")
  expect(q.rows.map((r) => r.packet)).toMatchObject([
    { _tag: "ChildEmit", n: 1, event: { percent: 40 } },
    { _tag: "ChildEmit", n: 2, event: { percent: 80 } },
    { _tag: "ChildOutcome", through: 2 },
  ])
  for (const [index, outcome, seq, progress, through] of [
    [1, "Gap", 1, 0, 0],
    [2, "Gap", 1, 0, 0],
    [0, "Handled", 2, 40, 1],
    [0, "Duplicate", 2, 40, 1],
    [2, "Gap", 2, 40, 1],
    [1, "Handled", 3, 80, 2],
    [0, "Duplicate", 3, 80, 2],
  ] as const) {
    q.deliver(index)
    expect(q.last?.decision).toMatchObject({ outcome, committed: outcome === "Handled" })
    expect([q.frame.seq, q.progress, q.member?.childThrough]).toEqual([seq, progress, through])
  }
  q.deliver(2)
  expect(q.state).toBe("Published")
  expect(q.member).toBeUndefined()
  q.deliver(0)
  expect(q.last?.decision.outcome).toBe("AlreadyTerminal")
})

it("gates retry on delivery and keeps old packets addressable after retry and re-entry", () => {
  const q = new DeliveryQueue()
  const original = q.member!
  q.produce("first")
  q.produce("disconnect")
  q.deliver(1)
  expect(q.last?.decision.outcome).toBe("Gap")
  q.deliver(0)
  q.deliver(1)
  expect(q.member).toMatchObject({ status: "Retrying", childThrough: 1 })
  Snapshot.validate(q.frame.program, q.frame)
  q.restart("retry")
  expect(q.member).toMatchObject({ ref: original.ref, attempt: 2, childThrough: 0 })
  q.deliver(0)
  expect(q.last?.decision).toMatchObject({ outcome: "Stale", committed: false })
  q.produce("first")
  q.deliver(2)
  expect(q.member?.childThrough).toBe(1)
  q.restart("replace")
  expect(q.member).toMatchObject({ attempt: 1, childThrough: 0 })
  expect(q.member?.ref).not.toBe(original.ref)
  for (const index of [0, 1, 2]) {
    q.deliver(index)
    expect(q.last?.decision).toMatchObject({ outcome: "Stale", committed: false })
  }
  Snapshot.validate(q.frame.program, q.frame)
})

it("delivers the modeled error when the renderer exhausts its one retry", () => {
  const q = new DeliveryQueue()
  q.produce("disconnect")
  q.deliver(0)
  q.restart("retry")
  q.produce("disconnect")
  q.deliver(1)
  expect(q.state).toBe("Failed")
})

it("publishes the four runnable modules verbatim and preserves the cursor link", async () => {
  const { lesson } = childEmissions
  expect(BookExportChart.name).toBe("BookExport")
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "external-vs-parent",
    "distinct-channels",
    "singular-vs-family",
    "cursor",
    "checks",
  ])
  expect(lesson.exercises).toEqual([])
  expect(
    lesson.proseSections
      .filter((section) => section.headingAlias)
      .map(({ id, headingAlias }) => [id, headingAlias]),
  ).toEqual([
    ["external-vs-parent", "beat-1"],
    ["cursor", "beat-2"],
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const examples = blocks.filter((b) => b._tag === "Code")
  let generated = "// Generated by child-emissions.test.ts --update.\n"
  for (const [i, name] of [
    "renderEmissions",
    "separateChannels",
    "familyEmissions",
    "orderedRetryExport",
  ].entries()) {
    const source = readFileSync(
      join(import.meta.dirname, "../src/demos/emissions", examples[i]!.filename!),
      "utf8",
    ).trimEnd()
    expect(examples[i]!.code).toBe(source)
    generated +=
      "export const " + name + " = `" + source.replaceAll("`", "\\`").replaceAll("${", "\\${") + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2c/emissionSources.ts")
})

it.each(["child-emissions-01", "child-emissions-02"])(
  "loads bookmarked Playground program %s on a cold visit",
  async (example) => {
    const browser = createBrowserCatalog()
    const load = browser.loader(SiteRoute.Playground({ search: { example } }))
    expect(load).toBeDefined()
    await load!()
    const program = browser.catalog.getPlaygroundExample(example)!
    expect(program).toEqual(childEmissions.examples.find((item) => item.id === example))
    expect(program.sourceCode).toContain("export default ExportJobChart")
    expect(program.beatId).toBeUndefined()
  },
)
