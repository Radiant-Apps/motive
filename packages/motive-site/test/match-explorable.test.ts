import { Rules, State, States } from "@radiantops/motive"
import { Cause, Option } from "effect"
import { expect, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import { Publish, failures, startPublisher } from "../src/demos/match/errorArms.js"
import { Review, startGate } from "../src/demos/match/parallelJoin.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

it.each(["exhaustive", "guarded"] as const)(
  "runs every Publish.Error choice through %s and retries with fresh work",
  (mode) => {
    const first = startPublisher(mode)
    expect(first.view).toMatchObject({ running: true, path: "Publishing", seq: 2, winner: undefined })
    expect(new Set(failures.map((f) => f.error._tag)).size).toBe(6)
    const manual = mode === "guarded" ? 3 : 2
    const expected = [
      [0, "NeedsEdit"],
      [2, mode === "guarded" ? "RetryReady" : "ManualReview"],
      [manual, "ManualReview"],
      [manual, "ManualReview"],
      [manual, "ManualReview"],
      [1, "InfraBlocked"],
      [1, "InfraBlocked"],
    ]
    for (const [i, { id, error }] of failures.entries()) {
      const result = first.step(id)
      const { winner, delivered, path, seq } = result.view
      expect([winner?.branch, path]).toEqual(expected[i])
      expect(winner?.position).toBe(2)
      expect(seq).toBe(3)
      expect(delivered?.error).toEqual(error)
      expect(Option.getOrThrow(Cause.findErrorOption(delivered!.cause))).toEqual(error)
      const repeated = result.step(id)
      expect(repeated.view).toMatchObject({ path, seq: 5, delivered: { error } })
      expect(repeated.trace.at(-2)!.step!.snapshot.activities[0]?.status).toBe("Running")
      const retried = result.step("Retry")
      expect(retried.view).toMatchObject({ running: true, seq: 4, winner: undefined, delivered: undefined })
      expect(retried.trace.at(-1)!.step!.snapshot.activities[0]!.ref).not.toBe(
        first.trace.at(-1)!.step!.snapshot.activities[0]!.ref,
      )
    }
    expect(first.view.running).toBe(true)
  },
)
it("replays a short rate limit when the guard replaces the last tag arm", () => {
  const start = startPublisher().step("RateLimited 10s")
  const changed = start.step("guarded")
  expect(start.view.arms.map((a) => a.remaining.length)).toEqual([5, 3, 0])
  expect(changed.view.arms.map((a) => a.remaining.length)).toEqual([5, 3, 3, 3])
  expect(changed.view.arms[2]!.remaining).toEqual(["RateLimited", "Unreadable", "Conflict"])
  expect(changed.view.path).toBe("RetryReady")
  expect(changed.step("exhaustive").view.path).toBe("ManualReview")
})
it.each(["exhaustive", "guarded"] as const)("delivers a kernel refusal without injection in %s", (mode) => {
  const locked = startPublisher(mode).step("lock")
  expect(locked.view.path).toBe("Idle")
  expect(locked.step("InvalidMarkup")).toBe(locked)
  const blocked = locked.step("Begin")
  expect(blocked.trace.map((t) => t.op)).toEqual(["make", "send", "Outcome"])
  const failure = {
    _tag: "ResourceUnavailable",
    resource: "Draft",
    key: "draft-42",
    path: ["draft"],
    permits: 1,
    reason: "Busy",
  }
  expect(blocked.trace[1]!.step!.snapshot.activities[0]?.refusal).toEqual(failure)
  expect(blocked.view).toMatchObject({
    path: "InfraBlocked",
    seq: 3,
    winner: { branch: 1 },
    delivered: { error: failure },
    retained: true,
  })
  const again = blocked.step("Begin")
  expect(again).not.toBe(blocked)
  expect(again.trace.map((t) => t.op)).toEqual(["make", "send", "Outcome"])
  expect(again.view.delivered?.error).toEqual(failure)
  expect(blocked.step("InvalidMarkup")).toBe(blocked)
  expect(blocked.step("lock").view.running).toBe(true)
})

it.each(["Legal", "Editorial"] as const)(
  "keeps the join open after %s settles first, including on replay",
  (first) => {
    for (const order of ["legal-first", "editorial-first"] as const) {
      const gate = startGate(order)
      const other = order === "legal-first" ? "editorial-first" : "legal-first"
      expect(gate.view.settled).toBe(0)
      for (const [legal, editorial, legalBranch, editorialBranch] of [
        ["Approve", "Approve", 0, 0],
        ["Approve", "Reject", 2, 1],
        ["Reject", "Approve", 1, 2],
        ["Reject", "Reject", 1, 1],
      ] as const) {
        const votes = ["Legal." + legal, "Editorial." + editorial]
        if (first === "Editorial") votes.reverse()
        const half = gate.step(votes[0]!)
        expect(half.view).toMatchObject({ settled: 1, seq: 2, winner: undefined, destination: undefined })
        expect(half.step(votes[0]!)).toBe(half)
        expect(half.step(other).view.lanes).toEqual(half.view.lanes)
        const joined = half.step(votes[1]!)
        const replacement = first + (votes[0]!.endsWith(".Approve") ? ".Reject" : ".Approve")
        const replayed = joined.step(replacement)
        expect(replayed.view).toEqual(gate.step(replacement).step(votes[1]!).view)
        expect(replayed.trace).toHaveLength(joined.trace.length)
        const swapped = joined.step(other)
        for (const result of [joined, swapped]) {
          const legalFirst = result.order === "legal-first"
          const branch = legalFirst ? legalBranch : editorialBranch
          const hold = legal === "Reject" && (legalFirst || editorial === "Approve")
          const destination = branch === 0 ? "Ship" : hold ? "LegalHold" : "EditorialRework"
          expect(result.view).toMatchObject({ settled: 2, seq: 3, winner: { branch }, destination })
          expect(result.view.fields).toEqual(
            branch === 0
              ? { value: { legal: "cleared", editorial: "ready" } }
              : { reason: hold ? "policy hold" : "missing citation" },
          )
          expect(result.view.arms[branch]!.types).toEqual(
            branch === 0
              ? ["Legal: Exit.Success<string>", "Editorial: Exit.Success<string>"]
              : hold
                ? ["Legal: Exit.Failure<never, string>", "Editorial: Exit.Exit<string, string>"]
                : ["Legal: Exit.Exit<string, string>", "Editorial: Exit.Failure<never, string>"],
          )
          expect(result.trace.map((t) => t.event)).toEqual(joined.trace.map((t) => t.event))
        }
      }
    }
  },
)
it("publishes both instruments and links only to catalog lessons", () => {
  const site = createSiteCatalog()
  const lesson = site.getLesson("events-and-transitions/match")!
  const index = buildSearchIndex(site)
  const { summary, full } = generateLlmsTxt(site)
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections).toHaveLength(5)
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  const panels = blocks.filter((b) => b._tag === "Explorable")
  expect(panels).toHaveLength(2)
  expect(lesson.proseSections[1]!.blocks[2]).toBe(panels[0])
  expect(lesson.proseSections[3]!.blocks.slice(-2)).toMatchObject([
    panels[1],
    { _tag: "Code", expand: false },
  ])
  expect(blocks.filter((b) => b._tag === "Code")).toMatchObject([
    { filename: "match-resource-errors.ts", expand: false },
    { filename: "match-parallel-done.ts", expand: false },
  ])
  for (const { outcome } of panels) {
    expect(index.records.some((r) => r.body.includes(plainText(outcome)))).toBe(true)
    expect(summary).toContain(outcome)
    expect(full).toContain(outcome)
  }
  const prose = blocks.flatMap((b) => (b._tag === "Paragraph" ? [b.text] : [])).join(" ")
  const links = Array.from(prose.matchAll(/\]\((\/docs\/[^)]+)\)/gu), (m) => m[1])
  expect(links).toHaveLength(3)
  for (const url of links)
    expect(site.lessons.map((l) => "/docs/" + l.sectionId + "/" + l.slug)).toContain(url)
})

// Type-only witnesses use the same two placements and widened Activity as the instruments.
export function checkMatchTypes() {
  const rules = Rules.of<typeof Reviewing>()
  class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
    static states = States.make(() => [Legal, Editorial])
  }
  class Legal extends Review.as<Legal>()("Legal") {}
  class Editorial extends Review.as<Editorial>()("Editorial") {}
  rules(Reviewing, ({ on }) => [
    on(State.done(Reviewing), ({ match }) => match.when([[Legal, Legal.Approved]]).orElse()),
    // @ts-expect-error OutcomeNeedsRegionPin: either placement can produce a string.
    on(State.done(Reviewing), ({ match }) => match.when([Legal.Approved]).orElse()),
    // @ts-expect-error OutcomeMustBelongToRegion: this constructor belongs to Editorial.
    on(State.done(Reviewing), ({ match }) => match.when([[Legal, Editorial.Approved]]).orElse()),
    on(Publish.Error, ({ match }) =>
      // @ts-expect-error MatchMustBeExhaustive: ResourceUnavailable and ResourcePublicationRefused remain.
      match.tag(["InvalidMarkup", "RateLimited", "Unreadable", "Conflict"]).exhaustive(),
    ),
  ])
}
