import { readFileSync } from "node:fs"
import { join } from "node:path"
import { issues } from "@radiantops/motive"
import { Cause } from "effect"
import { expect, it } from "vitest"
import { assemble, compare, disposition, supervise, variants } from "../src/demos/error/runtime.js"
import { errorLesson } from "../src/lessons/wave2a/error.js"
import { sources } from "../src/lessons/wave2a/sources.js"

it("publishes two live checks and preserves the original Job programs without lesson steps", () => {
  const { lesson, examples } = errorLesson
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  expect(blocks.filter((b) => b._tag === "Code").map((b) => b.code)).toEqual([
    expect.stringContaining('State.Error<Failed>()("Failed", Schema.String)'),
    sources.jobSupervised,
  ])
  expect(lesson.diagnostics).toEqual(["StateCompletionNeedsHandler", "AlreadyTerminal", "InstanceEnded"])
  expect(examples.map((e) => e.id)).toEqual(["error-01", "error-02", "error-03"])
  for (const [i, module] of ["jobAtomic", "jobTerminal", "jobNested"].entries()) {
    const example = examples[i]!
    expect(example.beatId).toBeUndefined()
    expect(example.sourceCode).toBe(
      readFileSync(
        join(import.meta.dirname, "../src/lessons/wave2a/charts", module + ".ts"),
        "utf8",
      ).trimEnd(),
    )
    expect(issues(example.chart!)).toEqual([])
  }
})

const reason = 'Migration "blue" checksum mismatch'
it.each([
  ["atomic", "Running", "Failed", undefined, "Working"],
  ["root", "Error", "Failed", reason, "Failed"],
  ["recover", "Running", "NeedsAttention", reason, "Attempt → Working"],
  ["consume", "Running", "Attempt → Failed", reason, "Attempt → Working"],
  ["escalate", "Escalated", "Attempt → Failed", reason, "Attempt → Failed"],
] as const)(
  "traces %s from Working through FailJob and a real Retry",
  (id, status, path, payload, after) => {
    const running = status === "Running"
    expect(compare(id, undefined, false)).toEqual({
      status: "Running",
      path: "Job → " + (id === "atomic" || id === "root" ? "" : "Attempt → ") + "Working",
    })
    const failure = compare(id, reason, false)
    expect(failure).toEqual({
      status,
      path: "Job → " + path,
      payload,
      cause: running ? undefined : Cause.fail(reason),
      followUp: undefined,
    })
    expect(compare(id, reason, true)).toEqual({
      status,
      path: "Job → " + after,
      payload: running ? undefined : payload,
      cause: failure.cause,
      followUp: running ? "Step" : "AlreadyTerminal",
    })
  },
)

it("pairs the five runnable charts with their standalone sources", () => {
  expect(disposition.literals.map((key) => variants[key].source)).toEqual([
    sources.jobRetry,
    sources.jobEnd,
    sources.jobRecover,
    sources.jobConsume,
    sources.jobEscalate,
  ])
  for (const id of disposition.literals) expect(issues(variants[id].job.JobChart)).toEqual([])
})

it("rechecks the missing handler at assembly in both directions", () => {
  for (const handled of [false, true, false])
    expect(assemble(handled)).toEqual(
      handled
        ? undefined
        : { _tag: "StateCompletionNeedsHandler", path: "Attempt", detail: "Attempt.Error" },
    )
})

it("records even transient entries and checks the completion winner, not just the final path", () => {
  expect(supervise(false)).toEqual({
    path: "Job → NeedsAttention",
    entries: ["Failed", "NeedsAttention"],
    entered: true,
    handled: true,
  })
  expect(supervise(true)).toEqual({
    path: "Job → Halted",
    entries: ["Halted"],
    entered: false,
    handled: false,
  })
})
