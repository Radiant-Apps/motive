import { readFileSync } from "node:fs"
import { issues } from "@radiantops/motive"
import { Cause, Option } from "effect"
import { expect, it } from "vitest"
import { roundTrip, trace } from "../src/demos/causes/model.js"
import { causesAndDefectChannels } from "../src/lessons/supervision/causesAndDefectChannels.js"

it("keeps both original Review programs independent of the reference sections", () => {
  const { lesson, examples } = causesAndDefectChannels
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.beats).toEqual([])
  expect(lesson.proseSections.map((section) => section.id)).toEqual(["beat-1", "beat-2", "reasons", "json"])
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((block) => block._tag === "Explorable")).toHaveLength(2)
  expect(examples).toHaveLength(2)
  for (const [index, example] of examples.entries()) {
    const n = "0" + (index + 1)
    expect(example.id).toBe("causes-and-defect-channels-" + n)
    expect(example.beatId).toBeUndefined()
    expect(issues(example.chart!)).toEqual([])
    expect(example.sourceCode).toEqual(
      readFileSync(new URL("../src/lessons/wave2c/charts/causes" + n + ".ts", import.meta.url), "utf8"),
    )
  }
})

it("distinguishes the modeled error from an exception", () => {
  const failure = trace("fail")
  expect(failure).toMatchObject({
    state: "NeedsReview",
    channel: "ReviewOrder.Error",
    payload: "ReviewUnavailable",
    input: {
      fails: true,
      dies: false,
      squash: "ReviewUnavailable",
      first: Option.some("ReviewUnavailable"),
    },
  })
  expect(failure.incident).toBeUndefined()
  expect(trace("die")).toMatchObject({
    state: "Halted",
    channel: "ReviewOrder.Defect",
    payload: "Error: Parser crashed",
    input: { fails: false, dies: true, first: Option.none(), squash: "Error: Parser crashed" },
    incident: { origin: "Activity", reasons: [{ index: 0, kind: "Die" }] },
  })
})

it.each([
  ["mixed", ["Fail", "Die"]],
  ["reverse", ["Die", "Fail"]],
] as const)(
  "keeps ordered evidence for %s even when squash returns the modeled failure",
  (choice, order) => {
    const run = trace(choice)
    expect(run.input?.reasons.map((r) => r.kind)).toEqual(order)
    expect(run.input).toMatchObject({
      fails: true,
      dies: true,
      first: Option.some("ReviewUnavailable"),
      squash: "ReviewUnavailable",
    })
    expect(run).toMatchObject({
      channel: "ReviewOrder.Defect",
      state: "Halted",
      payload: "ReviewUnavailable",
    })
    expect(run.incident).toEqual({
      incidentId: expect.stringMatching(/^incident-/u),
      origin: "Activity",
      reasons: order.map((kind, index) => ({ kind, index })),
    })
  },
)

it("wraps an unexpected interruption and produces no outcome on state exit", () => {
  expect(trace("interrupt")).toMatchObject({
    input: { fails: false, dies: false, reasons: [{ kind: "Interrupt" }] },
    channel: "ReviewOrder.Defect",
    state: "Halted",
    payload: "ActivityInterruptedWithoutCancellation",
    incident: { reasons: [{ index: 0, kind: "Die" }] },
  })
  expect(trace("cancel")).toEqual({
    input: undefined,
    channel: "Clean exit (no outcome)",
    state: "Cancelled",
    payload: undefined,
    incident: undefined,
  })
})

it("loses the custom tag on decode only, keeping both reason kinds and both messages", () => {
  const typed = roundTrip("NeedsReview")
  const loose = roundTrip("Halted")
  const failure = { _tag: "ReviewUnavailable", message: "Review unavailable" }
  expect(typed.wire).toBe(loose.wire)
  expect(JSON.parse(loose.wire)).toEqual([
    { _tag: "Fail", error: failure },
    { _tag: "Die", defect: { name: "Error", message: "Parser crashed" } },
  ])
  for (const { original, decoded } of [typed, loose]) {
    expect(Cause.squash(original)).toEqual(failure)
    expect(decoded.reasons.map((r) => r._tag)).toEqual(["Fail", "Die"])
    const die = decoded.reasons[1]!
    expect(Cause.isDieReason(die) && die.defect).toEqual(new Error("Parser crashed"))
  }
  expect(Cause.squash(typed.decoded)).toEqual(failure)
  const error = Cause.squash(loose.decoded)
  expect(error).toBeInstanceOf(Error)
  expect(error).toMatchObject({ message: failure.message })
  expect(error).not.toHaveProperty("_tag")
})
