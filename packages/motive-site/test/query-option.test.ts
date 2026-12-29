import { execFileSync } from "node:child_process"
import { Guard, Query, Selection, State } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  absenceCase,
  assignedBanner,
  optionalAssignee,
  startAbsenceLab,
  ticketTrace,
  workingHeader,
} from "../src/demos/queryOption/absenceLab.js"
import { queries } from "../src/lessons/queries.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { Assigned, TicketChart, Working } from "../src/scenarios/charts/ticketChart.js"

const blocks = queries.lesson.proseSections.flatMap((section) => section.blocks)
const snippets = blocks.filter((block) => block._tag === "Code")

it("keeps the outer and inner results distinct through deep history and resolution", () => {
  const trace = ticketTrace()
  expect(trace.map(({ id, snapshot }) => [id, snapshot.seq, absenceCase(snapshot)])).toEqual([
    ["Start", 1, "some-none"],
    ["Assign", 2, "some-some"],
    ["Pause", 3, "none"],
    ["Resume", 4, "some-some"],
    ["Resolve", 5, "none"],
  ])
  const nothing = Option.none()
  const sam = Option.some("Sam")
  const select = (snapshot: (typeof trace)[number]["snapshot"]) => [
    Selection.option(optionalAssignee, snapshot),
    Selection.option(workingHeader, snapshot),
    Selection.option(assignedBanner, snapshot),
  ]
  const assigned = [
    Option.some(sam),
    Option.some({ id: "42", assignee: sam }),
    Option.some({ id: "42", assignee: "Sam" }),
  ]
  const absent = [nothing, nothing, nothing]
  expect(trace.map(({ snapshot }) => select(snapshot))).toEqual([
    [Option.some(nothing), Option.some({ id: "42", assignee: nothing }), nothing],
    assigned,
    absent,
    assigned,
    absent,
  ])
  expect(trace.at(-1)!.snapshot.value).toEqual({ assignee: "Sam", summary: "done" })
})

it("distinguishes unsupported subjects, foreign references and wrong state kinds from absence", () => {
  const read = Query.snapshotArgs(TicketChart, startAbsenceLab().snapshot)
  const composed = Query.gen(function* () {
    return (yield* Assigned).assignee
  })
  // @ts-expect-error A composed string query has no optional subject.
  expect(() => Query.option(composed)).toThrow("InvalidQuerySubject")
  expect(() => Query.option(Query.of(1))).toThrow("InvalidQuerySubject")
  expect(() => Query.option(Object.assign({}, Query.substate(Working)))).toThrow("InvalidQuerySubject")
  class Foreign extends State.Atomic<Foreign>()("Foreign") {}
  expect(() => Query.evaluateSnapshot(Query.option(Foreign), read)).toThrow("ReferenceMustBelongToChart")
  // @ts-expect-error An inactive atomic state still has no children.
  const wrong = Query.option(Query.substate(Assigned))
  expect(() => Query.evaluateSnapshot(wrong, read)).toThrow("HierarchyReadRequiresExpectedStateKind")
  // @ts-expect-error Guard.inactive cannot prove a state present.
  expect(() => TicketChart.when(Guard.inactive(Assigned))).toThrow("GuardMustProveActiveState")
})

// Execute the exact text readers can copy, including the local state classes.
function run(filename: string, assertions: string) {
  const code = snippets.find((s) => s.filename === filename)!.code
  execFileSync(process.execPath, ["--input-type=module-typescript"], {
    cwd: import.meta.dirname,
    input: 'import assert from "node:assert/strict"\n' + code + "\n" + assertions,
    timeout: 10000,
  })
}

it("reads the departing Right before the new one enters", () => {
  expect(() =>
    run(
      "entry-parallel.ts",
      `
    assert.deepEqual(Option.getOrThrow(atBirth), ["none", "fresh"])
    assert.deepEqual(Option.getOrThrow(afterReset), ["departing", "fresh"])
  `,
    ),
  ).not.toThrow()
})

it("separates empty and torn-down mounts in the published family example", () => {
  expect(() =>
    run(
      "interrupted-family.ts",
      `
    import { Option } from "effect"
    const before = Option.getOrThrow(whileRunning.optional)
    assert.deepEqual(Object.keys(Option.getOrThrow(before.kids)), ["alpha"])
    assert.deepEqual(Object.keys(Option.getOrThrow(before.empty)), [])
    assert.equal(interrupted.snapshot._tag, "Interrupted")
    assert.throws(() => Selection.option(strictKids, interrupted.snapshot), /StrictEachReadRequiresMountedSite/)
    const after = Option.getOrThrow(afterInterrupt)
    assert(Option.isNone(after.kids) && Option.isNone(after.empty))
    for (const query of [Query.option(Kids), Query.optionEach(Kids), Query.option(Query.each(Kids))]) {
      const result = Selection.option(HomeChart.select(query), interrupted.snapshot)
      assert(Option.isNone(Option.getOrThrow(result)))
    }
  `,
    ),
  ).not.toThrow()
})

it("renders the initial reference and its one lab on the server with portable source", async () => {
  const initialRoute = Option.getOrThrow(SiteRoute.parse("/docs/" + queries.lesson.id))
  const page = await Effect.runPromise(
    HtmlServer.renderToHtml(SiteApp, { catalog: createSiteCatalog(), initialRoute }),
  )
  expect(page.failures).toEqual([])
  expect(page.html).toContain('data-page-layout="reference"')
  const article = page.html.slice(page.html.indexOf("<article"), page.html.indexOf("</article>"))
  expect(article.match(/data-explorable="absence-lab"/gu)).toHaveLength(1)
  expect(article).toContain("Some(None)")
  expect(article).not.toMatch(/ms-eyebrow|\u2014|\*\*/u)
  for (const { filename, code } of snippets) {
    expect(analyzeChartStyleSource(filename!, code)).toEqual([])
    expect(Math.max(...code.split("\n").map((line) => line.length))).toBeLessThanOrEqual(82)
  }
})
