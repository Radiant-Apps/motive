import { Effect, Result } from "effect"
import { expect, it } from "vitest"
import { reservedEventPrefixes } from "../../motive/src/Event.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { fork, start } from "../src/lessons/wave2f/charts/deadline.js"

const catalog = createSiteCatalog()
function lesson(id: string) {
  const item = catalog.getLesson(id)
  if (!item) throw new Error("Unknown lesson " + id)
  return item
}

function prose(id: string) {
  return lesson(id)
    .proseSections.flatMap((section) =>
      section.blocks.flatMap((block) => {
        if (block._tag === "List") return block.items.map(({ lead, detail }) => lead + " " + detail)
        if (block._tag === "Table") return block.rows.map((row) => row.join(" "))
        if (block._tag === "Paragraph" || block._tag === "Callout") return [block.text]
        return []
      }),
    )
    .join("\n")
}

it("distinguishes engine cases, terminal sends, deep initials and counted microsteps", () => {
  expect(prose("understand/concepts")).toContain(
    "SQLite or PostgreSQL checkpoints, outbox, timers, and parking",
  )
  expect(prose("understand/testing-simulation-and-conformance")).toContain(
    "41-case engine conformance suite (26 common, 6 timer-control, 9 child)",
  )
  const outcomes = prose("understand/events-selection-and-refusal")
  expect(outcomes).toContain("Engine send `InstanceEnded`")
  expect(outcomes).toContain("Simulator send `AlreadyTerminal`")
  expect(prose("understand/state-topology-and-history")).toMatch(
    /grandchild or deeper.*direct child or a history node.*InitialMustBeDeepDescendant/u,
  )
  expect(prose("understand/scxml-conformance")).toMatch(
    /256-microstep.*MemberAdded.*MemberRemoved.*only if.*adds or removes/u,
  )
})

it("restores full durations on forks and preserves the deadline on crash", () => {
  const run = Effect.runSync(start)
  const later = Result.getOrThrow(run.advance(350))
  const recovered = Result.getOrThrow(later.crash())
  expect(recovered.snapshot.timers[0]?.deadline).toBe(1000)
  expect(Effect.runSync(fork(later)).snapshot.timers[0]?.deadline).toBe(1350)
  expect(Result.isFailure(later.advanceTo(run.now))).toBe(true)
  expect(prose("understand/testing-simulation-and-conformance")).toMatch(
    /crash\(\).*preserves every committed deadline.*fromSnapshot.*relative timers restart.*absolute timers resolve/su,
  )
  expect(prose("run-and-observe/virtual-time")).toContain("failed `Result` with `CannotReverseClock`")
})

it("names the actual controls and every reserved event prefix", () => {
  const parallel = lesson("state-modeling/parallel-states").beats.at(-1)!
  expect(parallel.note).toContain("`Reset demo`")
  const tags = prose("events-and-transitions/event-schemas")
  for (const prefix of reservedEventPrefixes) expect(tags).toContain("`" + prefix + "`")
  const timer = lesson("time/timers-and-arm").beats.at(-1)!
  expect(timer.body).toMatch(/`Reset`.*`Begin waiting`.*`Advance 1600 ms`/u)
  const run = timer.createRuntime!()
  expect(run.reset().actions.find((action) => action.id === "1600")?.enabled).toBe(false)
  expect(run.dispatch("BeginWaiting").actions.find((action) => action.id === "1600")?.enabled).toBe(true)
  expect(run.dispatch("1600").activePaths).toContain("Expired")
})

it("separates membership and running counts, alias diagnostics and retained refs", () => {
  const id = "multiplicity/dynamic-families"
  expect(prose(id)).toContain(
    "Last running member removed while settled keys remain `MemberRemoved`, then `Settled`",
  )
  expect(prose(id)).toContain(
    "Only mounted member removed while still running `MemberRemoved`, then `Settled`, then `Empty`",
  )
  expect(prose(id)).toContain(
    "Only mounted member removed after already settling `MemberRemoved`, then `Empty`",
  )
  const named = prose("multiplicity/named-occurrences")
  expect(named).toContain("Activities and child state machines share one namespace")
  expect(named).toMatch(/ResourceNameReserved.*Pool.tag/u)
  expect(named).toMatch(/same occurrence object.*Assembly.*OccurrenceMountsAtMostOnce/u)
  expect(named).toMatch(/InvalidOccurrenceName.*compile time.*OccurrenceNameReserved.*runtime/u)
  expect(prose("recursive-systems/depth-and-recursion-queries")).toMatch(
    /MemberDefect.*retained member row.*`ref`/u,
  )
})

it("keeps incident evidence, policy forwarding and revision names consistent with the host programs", () => {
  expect(prose("observability/committed-inspection-and-provenance")).toContain(
    "Pending, delivering, or exhausted",
  )
  const incidents = prose("operations/incidents-and-parking")
  expect(incidents).toContain("Engine.Evidence")
  expect(incidents).toContain("InstanceParked")
  const listing = lesson("views-and-rpc/overview")
    .proseSections.flatMap((section) => section.blocks)
    .find((block) => block._tag === "Code" && block.filename === "operator-surfaces.ts")
  const rpc = listing?._tag === "Code" ? listing.code : ""
  expect(rpc).toContain("redactIncident")
  expect(rpc).toContain("policy: OpsRpc.Policy<never>")
  expect(rpc).toContain("OpsRpc.toLayer(policy,")
  const revisions = lesson("versioning-and-migrations/overview")
  expect(revisions.summary).toContain("six Order state machine revisions")
})
