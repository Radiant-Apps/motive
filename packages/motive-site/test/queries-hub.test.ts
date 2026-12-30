import { issues, Selection } from "@radiantops/motive"
import { Option, Result } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { show } from "../src/demos/QueriesHubExplorable.js"
import {
  startStation,
  StationChart,
  sendStation,
  stationReads,
  type Collecting,
  type Ready,
  type Picking,
  type Labeling,
  type PackingStation,
} from "../src/demos/queriesHub/station.js"
import {
  events,
  label,
  listReads,
  nonEmptySummary,
  PackingListChart,
  startList,
} from "../src/lessons/wave2a/charts/queriesHub.js"
import { queries } from "../src/lessons/wave2a/queries.js"

it("keeps the hub anchors, both labs and the six parts of one TypeScript module", () => {
  const { lesson } = queries
  expect(lesson.proseSections.filter((s) => s.heading).map((s) => s.id)).toEqual([
    "a-perspective-proves-presence",
    "test-the-read",
    "when-to-use-each-piece",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable").map((b) => b.title)).toEqual([
    "PackingListChart",
    "PackingStationChart",
  ])
  expect(blocks.filter((b) => b._tag === "Code").map((b) => b.filename)).toEqual(
    Array(6).fill("queries-hub.ts"),
  )
})

it("distinguishes an empty active facet, a failed guard and an exited branch", () => {
  expect(issues(PackingListChart)).toEqual([])
  const initial = startList()
  const empty = Result.getOrThrow(initial.send(events.ClearItems))
  const ready = Result.getOrThrow(empty.send(events.FinishPacking))
  const reopened = Result.getOrThrow(ready.send(events.ReopenPacking))
  const added = Result.getOrThrow(empty.send(events.AddItem))
  const stages = [initial, empty, ready, reopened, added]
  expect(stages.map((run) => show(listReads(run).count))).toEqual([
    "Some(2)",
    "Some(0)",
    "None",
    "Some(2)",
    "Some(1)",
  ])
  expect(stages.map((run) => show(listReads(run).firstItem))).toEqual([
    'Some(Some("label"))',
    "Some(None)",
    "None",
    'Some(Some("label"))',
    'Some(Some("tape"))',
  ])
  expect(stages.map((run) => show(listReads(run).orderStatus))).toEqual(
    ["Some(2)", "Some(0)", "None", "Some(2)", "Some(1)"].map(
      (n) => 'Some({ orderId: "order-123", activeItems: ' + n + " })",
    ),
  )
  expect(stages.map((run) => Option.getOrThrow(listReads(run).root).substate._tag)).toEqual([
    "Collecting",
    "Collecting",
    "Ready",
    "Collecting",
    "Collecting",
  ])
  expect(Selection.option(label, empty.snapshot)).toEqual(Option.some("order-123 · 0 items"))
  expect(stages.map(({ snapshot }) => Option.isSome(Selection.option(nonEmptySummary, snapshot)))).toEqual([
    true,
    false,
    false,
    true,
    true,
  ])
})

it("reads immediate regions and tracks their descendants independently", () => {
  expect(issues(StationChart)).toEqual([])
  const initial = startStation()
  const before = stationReads(initial)
  type Regions = { readonly Picking: Picking; readonly Labeling: Labeling }
  expectTypeOf(before.atomic).toEqualTypeOf<Option.Option<Collecting>>()
  expectTypeOf(before.compound).toEqualTypeOf<
    Option.Option<{ readonly state: Picking; readonly substate: Collecting | Ready }>
  >()
  expectTypeOf(before.child).toEqualTypeOf<Option.Option<Collecting | Ready>>()
  expectTypeOf(before.parallel).toEqualTypeOf<
    Option.Option<{ readonly state: PackingStation; readonly substates: Regions }>
  >()
  expectTypeOf(before.regions).toEqualTypeOf<Option.Option<Regions>>()
  const printed = sendStation(initial, "PrintLabel")
  const ready = sendStation(printed, "FinishPacking")
  const after = stationReads(ready)
  expect(show(after.labeling)).toBe('Some(Printed({ carrier: "Ground" }))')
  expect(after.atomic).toEqual(Option.none())
  expect(show(after.child)).toBe("Some(Ready)")
  expect(show(after.compound)).toBe('Some({ state: Picking({ picker: "Mina" }), substate: Ready })')
  expect(show(after.parallel)).toBe(
    'Some({ state: PackingStation({ stationId: "Bay-4" }), substates: { Picking: Picking({ picker: "Mina" }), Labeling: Labeling } })',
  )
  expect(after.regions).toEqual(before.regions)
  const reopened = sendStation(ready, "ReopenPacking")
  expect(stationReads(reopened).labeling).toEqual(after.labeling)
  expect(stationReads(sendStation(reopened, "VoidLabel"))).toEqual(before)
})
