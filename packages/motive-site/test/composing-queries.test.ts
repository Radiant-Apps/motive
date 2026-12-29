import { Query, type State } from "@radiantops/motive"
import { Option } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  activePath,
  anchors,
  combinators,
  Collecting,
  controls,
  deskSummary,
  dispatchPacking,
  emptyRecord,
  emptyTuple,
  evaluateCombinator,
  fields,
  itemLabel,
  Packing,
  PackingList,
  PackingListChart,
  scannerTuple,
  startPacking,
  zippedPair,
} from "../src/demos/composingQueries/packing.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

it("preserves separate read channels and positional types through composition", () => {
  type P = State.Meta<typeof Packing>
  type C = State.Meta<typeof Collecting>
  type Root = State.Meta<typeof PackingList>
  expectTypeOf<Query.StrictReadsOf<typeof fields>>().toEqualTypeOf<Root | P | C>()
  expectTypeOf<Query.StrictReadsOf<typeof itemLabel>>().toEqualTypeOf<P | C>()
  expectTypeOf<Query.OptionalReadsOf<typeof itemLabel>>().toBeNever()
  expectTypeOf<Query.StrictReadsOf<typeof deskSummary>>().toEqualTypeOf<P>()
  expectTypeOf<Query.OptionalReadsOf<typeof deskSummary>>().toEqualTypeOf<C>()
  expectTypeOf(scannerTuple).toEqualTypeOf(zippedPair)
  expectTypeOf<Query.ResultOf<typeof scannerTuple>>().toEqualTypeOf<readonly [string, number]>()
  expectTypeOf<Query.StrictReadsOf<typeof scannerTuple>>().toEqualTypeOf<Root | C>()
  type Empty = typeof emptyTuple | typeof emptyRecord
  expectTypeOf<Query.StrictReadsOf<Empty>>().toBeNever()
  expectTypeOf<Query.OptionalReadsOf<Empty>>().toBeNever()
  expectTypeOf<Query.EventReadsOf<Empty>>().toBeNever()
  expectTypeOf<Query.ContextOf<Empty>>().toBeNever()
  expectTypeOf<Query.ResultOf<typeof emptyTuple>>().toEqualTypeOf<readonly []>()
  expectTypeOf<Query.ResultOf<typeof emptyRecord>>().toEqualTypeOf<{}>()
  const generated = Query.gen(function* () {
    return yield* emptyTuple
  })
  expectTypeOf<Query.ContextOf<typeof generated>>().toBeUnknown()
  expectTypeOf<Query.StrictReadsOf<typeof generated>>().toBeNever()
  expectTypeOf<Query.OptionalReadsOf<typeof generated>>().toBeNever()
  expectTypeOf<Query.EventReadsOf<typeof generated>>().toBeNever()
  // @ts-expect-error StrictReadMustBeProvablyActive<"Collecting", "perspective">
  PackingListChart.at(Packing).select(itemLabel)
  // @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "perspective">
  PackingListChart.at(PackingList).select(deskSummary)
  // The numeric overload accepts this, but only depth has a registered reference.
  expect(() => Query.option(Query.of(1))).toThrow("InvalidQuerySubject")
  // @ts-expect-error A composed record is not an individual read.
  expect(() => Query.option(fields)).toThrow("InvalidQuerySubject")
})

it("runs both flatMap branches without changing the proof required at each anchor", () => {
  const start = startPacking()
  const empty = dispatchPacking(start, "Empty")
  const populated = dispatchPacking(empty, "Populated")
  const ready = dispatchPacking(empty, "FinishPacking")
  const reopened = dispatchPacking(ready, "ReopenPacking")
  const shipped = dispatchPacking(ready, "Ship")
  expect(activePath(shipped.snapshot)).toEqual(["PackingList", "Shipped"])
  expect(controls(ready.snapshot)).toEqual({ collecting: false, populated: false, ready: true })
  expect(controls(shipped.snapshot)).toEqual({ collecting: false, populated: false, ready: false })
  for (const run of [start, empty, populated, ready, reopened, shipped]) {
    const { snapshot } = run
    const count = run === empty ? 0 : 2
    const collecting = run !== ready && run !== shipped
    const some = (value: unknown) => (collecting ? Option.some(value) : Option.none())
    const pair = some(["order-123", count])
    const desk = "West (" + count + " items)"
    const expected = {
      "all-record": [some({ phase: "packing", orderId: "order-123", warehouse: "West", itemCount: count })],
      "all-tuple": [pair, pair],
      map: [some("order-123 · West · " + count + " items · packing")],
      flatMap: [some(count ? "2 items in West" : "Empty")],
      "zipWith-mixed": [some(desk)],
      "all-empty": [some([]), some({})],
    }
    for (const { id } of combinators) {
      const read = evaluateCombinator(snapshot, id, "Collecting")
      expect(read.results).toEqual(expected[id])
    }
    const flatMap = evaluateCombinator(snapshot, "flatMap", "Collecting")
    expect(flatMap.query.strict).toEqual(["Packing", "Collecting"])
    expect(flatMap.branch).toBe(
      !collecting
        ? "anchor inactive"
        : count
          ? "warehouse branch ran"
          : 'Query.of("Empty") ran (warehouse skipped, still required in S)',
    )
    const packing = (value: unknown) => (run === shipped ? Option.none() : Option.some(value))
    expect(evaluateCombinator(snapshot, "zipWith-mixed", "Packing").results).toEqual([
      packing(collecting ? desk : "West (ready)"),
    ])
    expect(evaluateCombinator(snapshot, "all-empty", "Packing").results).toEqual([packing([]), packing({})])
    expect(evaluateCombinator(snapshot, "all-empty", "PackingList").results).toEqual([
      Option.some([]),
      Option.some({}),
    ])
  }
})

it("reports only unproven strict reads and never evaluates an invalid selection", () => {
  const { snapshot } = startPacking()
  const collecting = '"Collecting"'
  const both = '"Packing" | "Collecting"'
  const missing = {
    "all-record": [undefined, collecting, both],
    "all-tuple": [undefined, collecting, collecting],
    map: [undefined, collecting, both],
    flatMap: [undefined, collecting, both],
    "zipWith-mixed": [undefined, undefined, '"Packing"'],
    "all-empty": [undefined, undefined, undefined],
  }
  for (const [index, anchor] of anchors.entries())
    for (const { id } of combinators) {
      const read = evaluateCombinator(snapshot, id, anchor)
      const states = missing[id][index]
      expect(read.diagnostic).toBe(
        states && "StrictReadMustBeProvablyActive<" + states + ', "perspective">',
      )
      expect(read.results === undefined).toBe(Boolean(states))
    }
})

it("opens with one indexed lab and links to other lessons", () => {
  const site = createSiteCatalog()
  const lesson = site.getLesson("data-and-queries/composing-queries")!
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  const labs = blocks.filter((b) => b._tag === "Explorable")
  expect(labs).toHaveLength(1)
  expect(blocks[0]).toBe(labs[0])
  const listing = blocks.find((b) => b._tag === "Code")!.code
  for (const { expression } of combinators) {
    expect(expression).toMatch(/^const \w+ = /u)
    for (const [binding] of expression.matchAll(/^const \w+ = /gmu)) expect(listing).toContain(binding)
  }
  const { outcome } = labs[0]!
  expect(buildSearchIndex(site).records.some((r) => r.body.includes(plainText(outcome)))).toBe(true)
  const { summary, full } = generateLlmsTxt(site)
  expect(summary).toContain(outcome)
  expect(full).toContain(outcome)
  expect(blocks.find((b) => b._tag === "Table")?.rows).toHaveLength(10)
  const paths = site.lessons
    .filter((l) => l.id !== lesson.id)
    .map((l) => "/docs/" + l.sectionId + "/" + l.slug)
  for (const [, path] of JSON.stringify(blocks).matchAll(/\]\((\/docs\/[^)]+)\)/gu))
    expect(paths).toContain(path)
})
