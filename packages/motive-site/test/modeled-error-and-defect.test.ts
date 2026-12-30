import { readFileSync } from "node:fs"
import { issues, StatechartEngine } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Cause, Effect, Logger } from "effect"
import { expect, it } from "vitest"
import { OrderReviewChart, ReviewUnavailable } from "../src/demos/modeledError/orderReview.js"
import { chartFor, openReview, triggerDefect } from "../src/demos/modeledError/runner.js"
import { modeledErrorAndDefect } from "../src/lessons/supervision/modeledErrorAndDefect.js"

function run<A, E>(
  effect: Effect.Effect<A, E, StatechartEngine.StatechartEngine | StatechartEngine.StatechartOps>,
) {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(StatechartEngine.layerMemory),
      Effect.provideService(Logger.CurrentLoggers, new Set()),
      Effect.timeout("4 seconds"),
    ),
  )
}

it("publishes the real order state machine, both labs and the payload link", () => {
  const { lesson } = modeledErrorAndDefect
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.beats).toEqual([])
  expect(lesson.exercises).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "classification",
    "bound-handlers",
    "payload",
    "listeners",
  ])
  expect(lesson.proseSections[2]?.heading).toBe("Fields on Error vs. Defect events")
  expect(
    lesson.proseSections.flatMap((s) => s.blocks.filter((b) => b._tag === "Explorable").map(() => s.id)),
  ).toEqual(["bound-handlers", "listeners"])
  const snippets = lesson.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
  expect(snippets).toHaveLength(2)
  expect(snippets[1]).toMatchObject({ filename: "reviewHandlers.ts", expand: true })
  expect(snippets[1]?.code).toContain('Schedule.spaced("20 millis")')
  for (const { filename, code } of snippets) expect(analyzeChartStyleSource(filename!, code)).toEqual([])
  expect(snippets[0]?.code).toBe(
    readFileSync(new URL("../src/demos/modeledError/orderReview.ts", import.meta.url), "utf8").trimEnd(),
  )
  expect(issues(OrderReviewChart)).toEqual([])
})

it("commits two retry waits before dispatching the first typed failure", async () => {
  const { reading: r } = await run(openReview("fail"))
  expect(r.attempts).toEqual([1, 2, 3])
  expect(r.timeline.map((s) => s.event)).toEqual([
    "Start",
    "WaitRetry",
    "Retry",
    "WaitRetry",
    "Retry",
    "Outcome",
  ])
  expect(r.state).toBe("NeedsManualReview")
  expect(r.failure?.error).toMatchObject({
    _tag: "ReviewUnavailable",
    code: "UPSTREAM_503",
    message: "Risk service unavailable",
  })
  expect(r.failure?.cause.reasons).toEqual([Cause.makeFailReason(r.failure!.error)])
  expect(r.halted).toBeUndefined()
})

it.each(["die", "mixed", "reverse", "interrupt"] as const)("bypasses retry for %s", async (outcome) => {
  const { reading: r } = await run(openReview(outcome))
  expect(r.attempts).toEqual([1])
  expect(r.timeline.map((s) => s.event)).toEqual(["Start", "Outcome"])
  expect(r.state).toBe("Halted")
  expect(r.failure).toBeUndefined()
  const { incident, defect } = r.halted!
  expect(incident.origin).toBe("Activity")
  expect(incident.incidentId).toMatch(/^incident-/u)
  expect(defect).toBe(Cause.squash(incident.cause))
})

it.each(["mixed", "reverse"] as const)(
  "preserves reason order and squashes the Fail for %s",
  async (outcome) => {
    const { reading } = await run(openReview(outcome))
    const { incident, defect } = reading.halted!
    expect(incident.cause.reasons.map((r) => r._tag)).toEqual(
      outcome === "mixed" ? ["Fail", "Die"] : ["Die", "Fail"],
    )
    expect(defect).toBeInstanceOf(ReviewUnavailable)
    expect(incident.cause.reasons.find(Cause.isDieReason)?.defect).toBeInstanceOf(TypeError)
  },
)

it("distinguishes a thrown Error from a synthetic interrupt defect", async () => {
  const die = await run(openReview("die"))
  const interrupted = await run(openReview("interrupt"))
  expect(die.reading.halted?.defect).toEqual(new Error("Risk service unavailable"))
  expect(interrupted.reading.halted?.defect).toMatchObject({
    _tag: "ActivityInterruptedWithoutCancellation",
  })
})

it("interrupts a suspended handler on owner exit without committing an outcome", async () => {
  await run(
    Effect.gen(function* () {
      const { reading, cancel } = yield* openReview("never")
      expect(reading).toMatchObject({ activities: 1, state: "Checking", attempts: [1] })
      const after = yield* cancel!
      expect(after).toMatchObject({
        activities: 0,
        state: "Cancelled",
        attempts: [1],
        failure: undefined,
        halted: undefined,
      })
      expect(after.timeline.map((s) => s.event)).toEqual(["Start", "CancelReview"])
    }),
  )
})

it.each(["exact", "scope"] as const)("handles a defect with the %s listener", async (listener) => {
  expect(issues(chartFor(listener))).toEqual([])
  const r = await run(triggerDefect(listener))
  expect(r).toMatchObject({
    snapshot: "Running",
    state: "Halted",
    listener,
    halted: { incident: { origin: "Activity" }, defect: new Error("Risk service unavailable") },
    start: { state: "Checking", seq: 1 },
    seq: 2,
    activities: 0,
    parked: [],
  })
})

it("allows assembly without a listener and matches the fenced read to the real incident", async () => {
  expect(issues(chartFor("unhandled"))).toEqual([])
  const r = await run(triggerDefect("unhandled"))
  expect(r).toMatchObject({ snapshot: "InstanceParked", state: "Checking", seq: 1 })
  if (r.snapshot !== "InstanceParked") throw new Error("Expected a parked root")
  expect(r.incidentId).toMatch(/^incident-/u)
  expect(r.parked).toMatchObject([{ incidentId: r.incidentId, origin: "Activity", seq: 1 }])
})
