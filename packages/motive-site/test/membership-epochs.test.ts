import { issues } from "@radiantops/motive"
import ts from "typescript-ts6"
import { expect, it } from "vitest"
import { EpochRun } from "../src/demos/epochs/engine.js"
import { QueueChart as live } from "../src/demos/epochs/live.js"
import { QueueChart as loop } from "../src/demos/epochs/loop.js"
import { QueueChart as single } from "../src/lessons/wave2c/charts/epochs01.js"
import { QueueChart as guarded } from "../src/lessons/wave2c/charts/epochs02.js"
import { membershipEpochs } from "../src/lessons/wave2c/membershipEpochs.js"
import { sources } from "../src/lessons/wave2c/sources.js"

it("keeps both browser programs, their source, and the old deep links", () => {
  const { lesson, examples } = membershipEpochs
  expect(lesson.id).toBe("multiplicity/membership-epochs")
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.exercises).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "premature-drained",
    "sealed-epochs",
    "batch-vs-each-and-recovery",
    "convergence",
  ])
  expect(lesson.proseSections.slice(0, 2).map((s) => s.headingAlias)).toEqual(["beat-1", "beat-2"])
  expect(examples).toHaveLength(2)
  for (const [i, chart] of [single, guarded].entries()) {
    expect(examples[i]).toMatchObject({
      id: "membership-epochs-0" + (i + 1),
      filename: "membership-epochs.ts",
      mode: "browser",
      lessonId: lesson.id,
      lessonAnchor: lesson.proseSections[i]!.id,
      sourceCode: i === 0 ? sources.epochs01 : sources.epochs02,
    })
    expect(examples[i]!.chart).toBe(chart)
  }
  for (const chart of [single, guarded, live, loop]) expect(issues(chart)).toEqual([])
})

it("parses each copyable excerpt without its enclosing rules array", () => {
  const excerpts = membershipEpochs.lesson.proseSections.flatMap(({ blocks }) =>
    blocks.flatMap((block) => (block._tag === "Code" && block.excerpt ? [block.excerpt] : [])),
  )
  expect(excerpts).toHaveLength(2)
  for (const excerpt of excerpts) {
    expect(ts.transpileModule(excerpt, { reportDiagnostics: true }).diagnostics).toEqual([])
  }
})

it("opens with a single batch that leaves C waiting after the first two clicks", () => {
  const run = new EpochRun()
  run.act("Index:A")
  run.act("Index:B")
  expect(run.reading).toMatchObject({ state: "Drained", queue: ["C", "D", "E"] })
  expect(run.snapshot.activities).toEqual([])
})

it("can leave work stranded even after the first batch succeeded", () => {
  const run = new EpochRun("single")
  for (const cmd of ["Index:B", "Enqueue", "Resize", "Index:A"]) run.act(cmd)
  expect(run.reading).toMatchObject({
    state: "Drained",
    queue: ["C", "D", "E", "F"],
    token: undefined,
  })
  const before = run.snapshot
  run.act("Enqueue")
  expect(run.last).toEqual(["Enqueue", "Refused"])
  expect(run.snapshot).toBe(before)
})

it("runs MemberDone before Done and drains the final short wave", () => {
  const run = new EpochRun("guarded")
  for (const key of "BACDE") run.act("Index:" + key)
  expect(run.last).toEqual(["Jobs.MemberDone(E)", "Jobs.Done", "exit Working", "enter Drained"])
  expect(run.epochs.map((e) => e.keys)).toEqual([["A", "B"], ["C", "D"], ["E"]])
  expect(run.reading.queue).toEqual([])
})

it("preserves the sealed cohort and only re-begins unfinished deliveries", () => {
  const run = new EpochRun("guarded")
  const initial = run.reading.token
  for (const cmd of ["Index:A", "Enqueue", "Resize"]) run.act(cmd)
  const [a, b] = run.snapshot.activities
  run.act("Crash")
  expect(run.last).toEqual(["crash", "Begin(B)"])
  expect(run.reading.token).toBe(initial)
  expect(run.snapshot.activities[0]).toEqual(a)
  expect(run.running[0]).toMatchObject({
    key: "B",
    input: b!.input,
    ref: b!.ref,
    delivery: { epoch: 2, delivery: 2 },
  })
  const checkpoint = run.snapshot
  run.act("Stale:B")
  expect(run.last.at(-1)).toBe("Stale")
  expect(run.snapshot).toBe(checkpoint)
  run.act("Index:B")
  expect(run.reading.token).not.toBe(initial)
  expect(run.stale).toEqual([])
  expect(run.last).toEqual(["Jobs.MemberDone(B)", "Jobs.Done", "exit Working", "enter Working"])
  for (const key of "CDEF") run.act("Index:" + key)
  expect(run.epochs.map((e) => e.keys.length)).toEqual([2, 1, 1, 1, 1])
  expect(run.reading).toMatchObject({ state: "Drained", queue: [] })
})

it("fences both live deliveries across successive takeovers", () => {
  const run = new EpochRun("live")
  run.act("Crash")
  run.act("Crash")
  expect(run.running.map((m) => m.delivery?.epoch)).toEqual([3, 3])
  run.act("Index:A")
  expect(run.running.map((m) => m.key)).toEqual(["B", "C"])
  expect(run.stale.map((m) => m.key)).toEqual(["B"])
  run.act("Stale:B")
  expect(run.last.at(-1)).toBe("Stale")
  run.act("Resize")
  expect(run.last).toContain("cancelled C")
})

it("shows reconciliation before the premature Settled and the queued notifications after it", () => {
  const run = new EpochRun("live")
  run.act("Resize")
  expect(run.last).toContain("cancelled B")
  run.act("Index:A")
  expect(run.last).toEqual([
    "Jobs.MemberDone(A)",
    "reconcile(+B)",
    "Jobs.Settled",
    "exit Working",
    "enter Drained",
    "Jobs.MemberRemoved(A)",
    "Jobs.MemberAdded(B)",
    "Jobs.MemberRemoved(B)",
    "cancelled B",
  ])
  expect(run.reading.queue).toEqual(["B", "C", "D", "E"])
})

it("guards the zero crossing without changing the live mount token", () => {
  const run = new EpochRun("live")
  const token = run.reading.token
  for (const cmd of ["Resize", "Guard", "Index:A"]) run.act(cmd)
  expect(run.reading.token).toBe(token)
  expect(run.running.map((m) => m.key)).toEqual(["B"])
  for (const key of "BCDE") run.act("Index:" + key)
  expect(run.last).toContain("Jobs.Empty")
  expect(run.reading).toMatchObject({ state: "Drained", queue: [] })
})

it("rolls back the entire finishing step when an empty batch loops", () => {
  const run = new EpochRun("loop")
  const before = run.snapshot
  run.act("Index:A")
  expect(run.last).toEqual(["MicrostepLimitExceeded (limit 256)", "Rolled back"])
  expect(run.snapshot).toBe(before)
  expect(run.reading.queue).toEqual(["A"])
  expect(run.running.map((m) => m.key)).toEqual(["A"])
  expect(run.epochs).toHaveLength(1)
})
