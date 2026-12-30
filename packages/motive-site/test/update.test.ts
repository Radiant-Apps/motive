import { expect, it } from "vitest"
import { abort, assembly, atFourMinutes, startIncident } from "../src/demos/update/model.js"
import { reassign, timerRules } from "../src/demos/update/programs.js"
import { update } from "../src/lessons/wave2b/update.js"

it("publishes standalone labs in reading order and keeps the patch-owner deep link", () => {
  const { lesson } = update
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "incident",
    "explicit-patching",
    "chaining-updates",
    "patch-owner",
    "schema-validation",
  ])
  expect(
    lesson.proseSections.map((section) =>
      section.blocks.flatMap((block) => (block._tag === "Explorable" ? [block.title] : [])),
    ),
  ).toEqual([
    [],
    ["Handling Reassign", "Check-in at four minutes"],
    ["Sequential Visibility"],
    ["Patch legality probes"],
    ["Schema validation and rollback"],
  ])
  const excerpts = lesson.proseSections.flatMap((section) =>
    section.blocks.flatMap((block) => (block._tag === "Code" && block.excerpt ? [block.excerpt] : [])),
  )
  expect(excerpts).toHaveLength(5)
  for (const rule of excerpts) {
    expect(rule).toMatch(/^on\(/u)
    expect(rule.split("\n").length).toBeGreaterThanOrEqual(6)
    expect(rule.split("\n").length).toBeLessThanOrEqual(14)
    expect(rule).not.toMatch(/arm\(|CheckInTimer\.Done|Statechart\.make/u)
  }
  expect(JSON.stringify(lesson.proseSections)).not.toContain("\u2014")
})

it("keeps the interactive rule excerpts in the compiled modules", () => {
  const programs = update.lesson.proseSections.flatMap((s) =>
    s.blocks.flatMap((block) => (block._tag === "Code" ? [block.code] : [])),
  )
  const normalize = (code: string) => code.replace(/^ +/gmu, "")
  expect(normalize(programs[0]!)).toContain(normalize(reassign))
  for (const rule of Object.values(timerRules)) expect(normalize(programs[1]!)).toContain(normalize(rule))
})

it("requires an explicit patch and preserves every omitted field, the leaf and the timer", () => {
  const start = startIncident()
  const bare = start.send({ _tag: "Reassign", owner: "maya", order: "bare" })
  expect(bare.outcome).toBe("Handled")
  expect(bare.branch.current).toEqual({ ...start.current, seq: 2 })
  const prior = start
    .send({ _tag: "Reassign", owner: "maya", order: "A" })
    .branch.send({ _tag: "LogNote", text: "test" }).branch
  const next = prior.send({ _tag: "Reassign", owner: "priya", order: "patch" }).branch.current
  expect(next).toEqual({ ...prior.current, seq: 4, data: { ...prior.current.data, owner: "priya" } })
  expect(Object.isFrozen(next.data)).toBe(true)
  expect(prior.current.data.owner).toBe("maya")
})

it("forks the same snapshot and observes the input to each second producer", () => {
  const start = startIncident()
  const a = start.send({ _tag: "Reassign", owner: "maya", order: "A" })
  const b = start.send({ _tag: "Reassign", owner: "maya", order: "B" })
  expect(a.intermediate).toMatchObject({ owner: "alex", previousOwner: "alex", revision: 1 })
  expect(b.intermediate).toMatchObject({ owner: "maya", previousOwner: "", revision: 0 })
  expect(a.branch.current.data).toMatchObject({ owner: "maya", previousOwner: "alex", revision: 1 })
  expect(b.branch.current.data).toMatchObject({ owner: "maya", previousOwner: "maya", revision: 1 })
  for (const [order, step, previousOwner] of [
    ["A", a, "maya"],
    ["B", b, "priya"],
  ] as const) {
    expect(step.branch.send({ _tag: "Reassign", owner: "priya", order }).branch.current).toMatchObject({
      data: { owner: "priya", previousOwner, revision: 2 },
      seq: 3,
      entries: 1,
      timer: start.current.timer,
    })
  }
})

it("distinguishes a retained timer, a restart with new input and a fresh mount", () => {
  const patch = atFourMinutes("patch")
  const restart = atFourMinutes("restart")
  const fresh = atFourMinutes("reenter")
  for (const step of [patch, restart, fresh]) {
    expect(step.before).toMatchObject({
      runbook: "DB-12",
      entries: 1,
      data: { severity: 2 },
      timer: { due: 15, remaining: 11, input: { severity: 2 } },
    })
    expect(step.branch.current.data.severity).toBe(1)
  }
  expect(patch.branch.current).toMatchObject({ entries: 1, runbook: "DB-12", timer: patch.before.timer })
  for (const step of [restart, fresh]) {
    expect(step.branch.current.timer).toMatchObject({ input: { severity: 1 }, due: 9, remaining: 5 })
    expect(step.branch.current.timer!.ref).not.toBe(step.before.timer!.ref)
  }
  expect(restart.branch.current).toMatchObject({ entries: 1, runbook: "DB-12" })
  expect(fresh.branch.current).toMatchObject({ entries: 2, runbook: "DB-07" })
})

it("reads the departing state and retained target and permits a guarded strict read", () => {
  const start = startIncident()
  const noted = start.send({ _tag: "LogNote", text: "ready" }).branch.current
  expect(noted.data.lastNote).toBe("[DB-07] ready")
  const prior = start.send({ _tag: "Reassign", owner: "maya", order: "A" }).branch
  const step = prior.send({ _tag: "Escalate", lead: "sam", reason: "db failover" })
  expect(step.branch.current).toMatchObject({
    active: ["Incident", "Escalated"],
    timer: undefined,
    reason: "db failover",
    data: { owner: "sam", previousOwner: "maya", revision: 2, lastNote: "DB-07: db failover" },
  })
})

it.each([
  ["write", "UpdateTargetMustBeActive"],
  ["exit", "UpdateTargetMustRemainActive"],
  ["reentry", "UpdateTargetMustRemainActive"],
] as const)("rejects %s during assembly", (probe, law) => {
  expect(assembly(probe)).toContain(law)
  expect(assembly(probe)).toContain("Mitigating")
})

it("assembles the parallel rules but rolls back the sibling exit on Abort", () => {
  const attempt = abort()
  expect(attempt.error).toBe("UpdateTargetMustRemainActive (Active.Comms)")
  expect(attempt.before).toEqual({
    seq: 1,
    count: 0,
    active: ["Incident", "Active", "Engineering", "Comms"],
  })
  expect(attempt.after).toEqual(attempt.before)
})

it.each([-2, 3])(
  "discards revision and timer changes for delta %i and continues from the last commit",
  (delta) => {
    const start = startIncident()
    const invalid = start.send({ _tag: "BumpSeverity", delta })
    expect(invalid.intermediate).toMatchObject({ revision: 1, severity: 2 })
    expect(invalid.candidate).toMatchObject({ revision: 1, severity: 2 + delta })
    expect(invalid.error).toMatch(/Schema validation failed.*severity/su)
    expect(invalid.branch.current).toEqual(start.current)
    const valid = invalid.branch.send({ _tag: "BumpSeverity", delta: 1 })
    expect(valid.branch.current).toMatchObject({
      seq: 2,
      data: { severity: 3, revision: 1 },
      timer: { input: { severity: 3 } },
    })
    expect(valid.branch.current.timer!.ref).not.toBe(start.current.timer!.ref)
    const later = valid.branch.send({ _tag: "BumpSeverity", delta: 3 })
    expect(later.intermediate?.revision).toBe(2)
    expect(later.branch.current).toEqual(valid.branch.current)
  },
)
