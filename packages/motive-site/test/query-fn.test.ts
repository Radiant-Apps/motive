import { Guard, Query, Selection, State } from "@radiantops/motive"
import { Option, Schema } from "effect"
import { expect, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  AddItem,
  Dispatch,
  Packing,
  Seal,
  Sealed,
  ShipmentChart,
  Warehouse,
  buildSealRecord,
  evaluatePlacement,
  fitsCarrierLimit,
  sendShipment,
  startShipment,
} from "../src/demos/queryFn/shipment.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

const carrier = "Air Express"
const seal = (maxWeightKg: number) => Seal.make({ carrier, maxWeightKg })

it("previews arguments without a step and commits the preview only when the carrier limit permits it", () => {
  const start = startShipment()
  expect(evaluatePlacement(start.snapshot, "strict", "Ground", 5)).toEqual({
    placement: "strict",
    record: Option.some({
      carrier: "Ground",
      manifest: "ORD-408 · West → Ground (2 items, 5.5 kg)",
      grossKg: 5.5,
    }),
    fits: Option.some(false),
  })
  expect(start.snapshot.seq).toBe(1)
  const add = AddItem.make({ weightKg: 3 })
  const loaded = sendShipment(sendShipment(start, add).run, add).run
  const record = { carrier, manifest: "ORD-408 · West → Air Express (4 items, 11.5 kg)", grossKg: 11.5 }
  expect(evaluatePlacement(loaded.snapshot, "strict", carrier, 10)).toEqual({
    placement: "strict",
    record: Option.some(record),
    fits: Option.some(false),
  })
  const refused = sendShipment(loaded, seal(10))
  expect(refused.outcome).toBe("Refused")
  expect(refused.run.trace.at(-1)?.outcome).toBe("Unhandled")
  expect(refused.run.snapshot.seq).toBe(3)
  expect(Option.getOrThrow(refused.run.snapshot.at(Packing))).toMatchObject({ itemsKg: 10, itemCount: 4 })
  expect(evaluatePlacement(refused.run.snapshot, "strict", carrier, 15)).toMatchObject({
    fits: Option.some(true),
  })
  const accepted = sendShipment(refused.run, seal(15))
  expect(accepted.outcome).toBe("Handled")
  expect(accepted.run.snapshot.seq).toBe(4)
  expect(evaluatePlacement(accepted.run.snapshot, "strict", "Ground", 25)).toEqual({
    placement: "strict",
    record: Option.none(),
    fits: Option.none(),
  })
  expect(Option.getOrThrow(accepted.run.snapshot.at(Sealed))).toMatchObject(record)
})

it("loses the optional Packing fields on Seal and the Warehouse anchor on Dispatch", () => {
  const start = startShipment()
  const sealed = sendShipment(start, seal(10)).run
  const dispatched = sendShipment(sealed, Dispatch.make({})).run
  const read = (run: typeof start) => evaluatePlacement(run.snapshot, "optional", carrier, 10)
  const label = "ORD-408 · West (Air Express)"
  expect(read(start)).toEqual({
    placement: "optional",
    headroom: Option.some({ label, grossKg: Option.some(5.5), headroomKg: Option.some(4.5) }),
  })
  expect(read(sealed)).toEqual({
    placement: "optional",
    headroom: Option.some({ label, grossKg: Option.none(), headroomKg: Option.none() }),
  })
  expect(read(dispatched)).toEqual({ placement: "optional", headroom: Option.none() })
  expect(dispatched.snapshot._tag).toBe("Done")
  for (const run of [start, sealed, dispatched])
    expect(evaluatePlacement(run.snapshot, "invalid", carrier, 10)).toBeUndefined()
})

it("passes the result of the first query to an uncalled helper", () => {
  const { snapshot } = startShipment()
  const fits = ShipmentChart.at(Packing).select(Query.flatMap(Query.of(10), fitsCarrierLimit))
  expect(Selection.option(fits, snapshot)).toEqual(Option.some(true))
})

const atPacking = ShipmentChart.at(Packing)
it("rejects structurally identical foreign states when the query runs", () => {
  class Packing extends State.Atomic<Packing>()("Packing", {
    itemsKg: Schema.Finite,
    itemCount: Schema.Int,
  }) {}
  const { snapshot } = startShipment()
  const strict = atPacking.select(
    Query.gen(function* () {
      return yield* Packing
    }),
  )
  const optional = atPacking.select(Query.option(Packing))
  expect(() => Selection.option(strict, snapshot)).toThrow("ReferenceMustBelongToChart")
  expect(() => Selection.option(optional, snapshot)).toThrow("ReferenceMustBelongToChart")
})

// Type witnesses only. The instrument never constructs a rejected selection.
export function invalidPlacements() {
  class Foreign extends State.Atomic<Foreign>()("Foreign") {}
  // @ts-expect-error Problem<"ReadMustBelongToChart", "Foreign">
  atPacking.select(Query.option(Foreign))
  const foreign = Query.gen(function* () {
    return yield* Foreign
  })
  // @ts-expect-error Problem<"ReadMustBelongToChart", "Foreign">
  atPacking.select(foreign)
  // @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "perspective">
  ShipmentChart.at(Warehouse).select(buildSealRecord(carrier))
  // @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "perspective">
  ShipmentChart.at(Sealed).select(fitsCarrierLimit(10))
  // @ts-expect-error StrictReadMustBeProvablyActive<"Packing", "guard">
  ShipmentChart.when(Guard.and(Guard.active(Warehouse), fitsCarrierLimit(10), Guard.active(Packing)))
}

it("indexes the live outcome and links only to published lessons", () => {
  const site = createSiteCatalog()
  const lesson = site.getLesson("data-and-queries/query-fn")!
  expect(lesson.pageLayout).toBe("reference")
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  const panels = blocks.filter((block) => block._tag === "Explorable")
  expect(panels).toHaveLength(1)
  const { outcome } = panels[0]!
  expect(outcome).toContain("StrictReadMustBeProvablyActive")
  expect(buildSearchIndex(site).records.some((record) => record.body.includes(plainText(outcome)))).toBe(
    true,
  )
  const { summary, full } = generateLlmsTxt(site)
  expect(summary).toContain(outcome)
  expect(full).toContain(outcome)
  const prose = blocks.flatMap((b) => (b._tag === "Paragraph" ? [b.text] : [])).join(" ")
  const urls = Array.from(prose.matchAll(/\]\((\/docs\/[^)]+)\)/gu), (m) => m[1])
  expect(urls).toHaveLength(4)
  for (const url of urls)
    expect(site.lessons.map((l) => "/docs/" + l.sectionId + "/" + l.slug)).toContain(url)
})
