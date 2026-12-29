import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { expect, it } from "vitest"
import { reservedEventPrefixes } from "../../motive/src/Event.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  OpenDocuments,
  Watching,
  Watchers,
  WorkspaceChart,
} from "../src/lessons/wave2c/charts/dynamic02.js"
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
    "41 contract cases (26 common, 6 timer-control, 9 child)",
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
    /fromSnapshot.*full durations.*crash\(\).*preserves outstanding deadlines/u,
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
  const watchers = Effect.runSync(Simulator.make(WorkspaceChart))
  const pair = Result.getOrThrow(watchers.send(OpenDocuments.make({ keys: ["guide", "changelog"] })))
  const oneRunning = Result.getOrThrow(pair.resolve(Watchers, undefined, { key: "changelog" }))
  const settled = Result.getOrThrow(oneRunning.send(OpenDocuments.make({ keys: ["changelog"] })))
  expect(Option.getOrThrow(settled.snapshot.at(Watching)).events.slice(-2)).toEqual([
    "MemberRemoved guide",
    "Settled",
  ])
  const empty = Result.getOrThrow(settled.send(OpenDocuments.make({ keys: [] })))
  expect(Option.getOrThrow(empty.snapshot.at(Watching)).events.slice(-2)).toEqual([
    "MemberRemoved changelog",
    "Empty",
  ])
  const removed = Result.getOrThrow(watchers.send(OpenDocuments.make({ keys: [] })))
  expect(Option.getOrThrow(removed.snapshot.at(Watching)).events.slice(-3)).toEqual([
    "MemberRemoved guide",
    "Settled",
    "Empty",
  ])
  expect(prose(id)).toContain("settled members still mounted `MemberRemoved` → `Settled`.")
  expect(prose(id)).toContain("removed while running `MemberRemoved` → `Settled` → `Empty`.")
  expect(prose(id)).toContain("removed after settling `MemberRemoved` → `Empty`.")
  expect(prose("multiplicity/named-occurrences")).toMatch(
    /InvalidOccurrenceName.*compile time.*OccurrenceNameReserved.*runtime/u,
  )
  expect(prose("recursive-systems/depth-and-recursion-queries")).toMatch(
    /MemberDefect.*retained member row.*`ref`/u,
  )
})

it("keeps incident evidence, policy forwarding and revision names consistent with the host programs", () => {
  expect(prose("observability/committed-inspection-and-provenance")).toContain(
    "Pending, delivering, or exhausted",
  )
  const list = lesson("operations/incidents-and-parking").beats[0]!
  expect(list.sourceCode).toContain("Effect.die")
  expect(
    list.createRuntime!()
      .dispatch("List")
      .readouts.find((row) => row.label === "Incident")?.value,
  ).toContain("Die [0]")
  const rpc = lesson("views-and-rpc/overview").beats[1]!.sourceCode
  expect(rpc).toContain("policy: OpsRpc.Policy<never>")
  expect(rpc).toContain("OpsRpc.toLayer(policy,")
  const revisions = lesson("versioning-and-migrations/overview")
  expect(revisions.summary).toContain(revisions.beats[0]!.chart!.name + " chart revisions")
})
