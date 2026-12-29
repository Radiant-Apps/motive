import { Query, Selection } from "@radiantops/motive"
import { Option } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
import {
  AddLine,
  Blocked,
  Drafting,
  Hold,
  InvoiceChart,
  Reviewing,
  anchors,
  approvalRecord,
  blockedReason,
  canApprove,
  dispatchInvoice,
  evaluateQueryAtAnchor,
  nextDraftTotals,
  queryIds,
  reviewStatus,
  selectApprovalRecord,
  selectCanApprove,
  selectRemainingBudget,
  startInvoice,
} from "../src/demos/queryGen/invoice.js"

it("updates the draft, refuses an over-limit approval without a commit, then produces the preview on approval", () => {
  const initial = startInvoice()
  const first = dispatchInvoice(initial, "AddLine").run
  expect(Option.getOrThrow(first.snapshot.at(Drafting))).toMatchObject({ subtotal: 750, lineCount: 2 })
  expect(Selection.option(selectCanApprove, first.snapshot)).toEqual(Option.some(true))
  const second = dispatchInvoice(first, "AddLine").run
  expect(Option.getOrThrow(second.snapshot.at(Drafting))).toMatchObject({ subtotal: 1100, lineCount: 3 })
  expect(Selection.option(selectRemainingBudget, second.snapshot)).toEqual(Option.some(-100))
  expect(Selection.option(selectCanApprove, second.snapshot)).toEqual(Option.some(false))
  const refusal = dispatchInvoice(second, "Approve")
  expect(refusal.lastOutcome).toBe("Refused")
  expect(refusal.run.trace.at(-1)?.outcome).toBe("Unhandled")
  expect(refusal.run.snapshot.seq).toBe(3)
  const held = dispatchInvoice(refusal.run, "Hold").run
  expect(evaluateQueryAtAnchor(held.snapshot, "canApprove", "Drafting").value).toEqual(Option.none())
  expect(evaluateQueryAtAnchor(held.snapshot, "blockedReason", "Blocked").value).toEqual(
    Option.some("Missing PO"),
  )
  expect(evaluateQueryAtAnchor(held.snapshot, "reviewStatus", "Reviewing")).toEqual({
    branch: "Blocked branch ran",
    value: Option.some("INV-204 · Maya · blocked (Missing PO)"),
  })
  const resumed = dispatchInvoice(held, "Resume").run
  const preview = Option.getOrThrow(Selection.option(selectApprovalRecord, resumed.snapshot))
  expect(preview).toEqual({
    invoiceId: "INV-204",
    owner: "Maya",
    subtotal: 450,
    summary: "INV-204 (Maya): $450 across 2 lines ($550 under limit)",
  })
  const approved = dispatchInvoice(resumed, "Approve")
  expect(approved.lastOutcome).toBe("Handled")
  expect(approved.run.snapshot._tag).toBe("Done")
  expect(approved.run.snapshot.value).toEqual(preview)
  expect(evaluateQueryAtAnchor(approved.run.snapshot, "reviewStatus", "Reviewing").value).toEqual(
    Option.none(),
  )
})

it("distinguishes every illegal placement from a legal but absent selection", () => {
  const draft = startInvoice()
  const held = dispatchInvoice(draft, "Hold").run
  for (const anchor of anchors) {
    for (const id of queryIds) {
      const required = id === "blockedReason" ? "Blocked" : "Drafting"
      const diagnostic =
        id === "nextDraftTotals"
          ? "QueryEventMustMatchTrigger"
          : id === "reviewStatus" || anchor === required
            ? undefined
            : `StrictReadMustBeProvablyActive<"${required}", "perspective">`
      for (const { snapshot } of [draft, held]) {
        const result = evaluateQueryAtAnchor(snapshot, id, anchor)
        expect(result.diagnostic).toBe(diagnostic)
        const present =
          anchor === "Reviewing" || anchor === (snapshot === draft.snapshot ? "Drafting" : "Blocked")
        expect(result.value?._tag).toBe(diagnostic ? undefined : present ? "Some" : "None")
      }
    }
  }
})

it("distinguishes one event read with two alternatives from two separate requirements", () => {
  const either = Query.event([AddLine, Hold])
  const both = Query.gen(function* () {
    yield* Query.event(AddLine)
    yield* Query.event(Hold)
  })
  expectTypeOf<Query.EventReadsOf<typeof either>>().toEqualTypeOf<{
    readonly accepts: typeof AddLine | typeof Hold
  }>()
  expectTypeOf<Query.EventReadsOf<typeof both>>().toEqualTypeOf<
    { readonly accepts: typeof AddLine } | { readonly accepts: typeof Hold }
  >()
})

it("retains nested, optional and event requirements at the selection call", () => {
  expectTypeOf<Query.StrictReadsOf<typeof canApprove>["tag"]>().toEqualTypeOf<"Invoice" | "Drafting">()
  expectTypeOf<Query.StrictReadsOf<typeof approvalRecord>["tag"]>().toEqualTypeOf<
    "Invoice" | "Reviewing" | "Drafting"
  >()
  expectTypeOf<Query.OptionalReadsOf<typeof reviewStatus>["tag"]>().toEqualTypeOf<"Drafting" | "Blocked">()
  expectTypeOf<Query.EventReadsOf<typeof nextDraftTotals>["accepts"]>().toEqualTypeOf<typeof AddLine>()
  // @ts-expect-error StrictReadMustBeProvablyActive<"Blocked", "perspective">
  const illegal = InvoiceChart.at(Drafting).select(blockedReason)
  expect(() => Selection.option(illegal, startInvoice().snapshot)).toThrow(
    /SnapshotStrictReadRequiresActiveState/u,
  )
  // @ts-expect-error StrictReadMustBeProvablyActive<"Drafting", "perspective">
  InvoiceChart.at(Blocked).select(canApprove)
  // @ts-expect-error StrictReadMustBeProvablyActive<"Drafting", "perspective">
  InvoiceChart.at(Reviewing).select(approvalRecord)
  // @ts-expect-error QueryEventMustMatchTrigger
  InvoiceChart.at(Drafting).select(nextDraftTotals)
})

it("indexes the one invoice instrument and links to published lessons", () => {
  const site = createSiteCatalog()
  const lesson = site.getLesson("data-and-queries/query-gen")!
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  const panels = blocks.filter((b) => b._tag === "Explorable")
  expect(panels).toHaveLength(1)
  const { outcome } = panels[0]!
  expect(outcome).toContain("Approve returns Refused")
  expect(buildSearchIndex(site).records.some((r) => r.body.includes(plainText(outcome)))).toBe(true)
  const { summary, full } = generateLlmsTxt(site)
  expect(summary).toContain(outcome)
  expect(full).toContain(outcome)
  const text = blocks.flatMap((b) => (b._tag === "Paragraph" ? [b.text] : [])).join(" ")
  const links = Array.from(text.matchAll(/\]\((\/docs\/[^)]+)\)/gu))
  expect(links).toHaveLength(4)
  for (const [, url] of links)
    expect(site.lessons.map((l) => "/docs/" + l.sectionId + "/" + l.slug)).toContain(url)
})
