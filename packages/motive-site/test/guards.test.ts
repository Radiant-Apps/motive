import { Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"
import { expect, it, vi } from "vitest"
import {
  cascade,
  clauses,
  command,
  configure,
  defaults,
  enter,
  inspect,
  policy,
  start,
} from "../src/demos/guards/runtime.js"
import { proof } from "../src/demos/guards/proof.js"
import { matchesActiveBadge } from "../src/lessons/charts/doorAccess.js"
import { DualCustodyChart } from "../src/lessons/charts/dualCustody.js"

const declined = "false (declined)"
const skip = "not evaluated (short-circuited)"
const wrong = { ...defaults, pin: "0000" }
const results = (run: ReturnType<typeof start>) => cascade(run).rows.map((r) => r.result)

it("traces sibling and ancestor fallbacks from the pre-send path, preserving the last PIN across Lock", () => {
  const run = start()
  expect(inspect(run)).toMatchObject({ seq: 1, leaf: "Locked", history: [] })
  const standard = enter(run)
  expect(results(standard)).toEqual(["pass", "skipped", "skipped", "skipped"])
  expect(inspect(standard).session).toMatchObject({ badgeId: "ENG-42", clearance: 2 })
  const locked = command(standard, "Lock", "")
  expect(cascade(locked)).toEqual(cascade(standard))
  const override = enter(locked, { pin: "9911", clearance: 4, badgeId: "OPS-9" })
  expect(results(override)).toEqual([declined, declined, declined, "pass"])
  expect(cascade(override).rows.map((r) => r.id)).toEqual([
    "Locked#0",
    "Locked#1",
    "Locked#2",
    "Operational#0",
  ])
  expect(inspect(override)).toMatchObject({
    seq: 4,
    leaf: "Unlocked",
    session: { badgeId: "OPS-9", clearance: 4 },
  })
  expect(inspect(override).history.map(({ input, matched }) => [input, matched])).toEqual([
    ["4821 (c2)", "matchesStandardAccess"],
    ["Lock", "Unlocked#0"],
    ["9911 (c4)", "supervisorOverride"],
  ])
  expect(results(enter(override))).toEqual([declined])
})

it("charges two failed attempts, trips the earlier lockout rule on three, and walks an empty path", () => {
  let run = start()
  for (const failedAttempts of [1, 2]) {
    run = enter(run, wrong)
    expect(results(run)).toEqual([declined, declined, "pass", "skipped"])
    expect(inspect(run).locked?.failedAttempts).toBe(failedAttempts)
  }
  run = enter(run, wrong)
  expect(results(run)).toEqual([declined, "pass", "skipped", "skipped"])
  expect(inspect(run)).toMatchObject({ seq: 4, leaf: "Lockout", locked: undefined })
  run = enter(run)
  expect(cascade(run)).toEqual({ path: ["Lockout", "DoorAccess"], rows: [], outcome: "Refused" })
  run = command(run, "ResetLockout", "")
  expect(inspect(run)).toMatchObject({ seq: 5, leaf: "Locked", locked: { failedAttempts: 0 } })
})

it("keeps both insufficient clearances uncommitted and caps the visible history at six sends", () => {
  const failed = enter(start(), wrong)
  let run = failed
  for (const pin of ["9911", "4821", "9911", "4821", "9911", "4821"]) {
    run = enter(run, { ...defaults, pin, clearance: 1 })
    expect(run.snapshot).toBe(failed.snapshot)
    expect(results(run)).toEqual(Array(4).fill(declined))
    expect(run.trace.at(-1)?.step).toMatchObject({ committed: false, plan: [], outcome: "Refused" })
  }
  expect(inspect(run).last).toMatchObject({ input: "4821 (c1)", matched: "No match" })
  expect(inspect(run).history.map((row) => row.seq)).toEqual([2, 2, 2, 2, 2, 2])
})

it("never runs the strict query on Locked, declines another badge, and emits the matching session", () => {
  const read = vi.spyOn(matchesActiveBadge, "run")
  try {
    const locked = command(start(), "AuditSession", "ENG-42")
    expect(read).not.toHaveBeenCalled()
    expect(clauses(locked)?.rows).toEqual([
      ["Guard.active(Unlocked)", "false"],
      ["matchesActiveBadge", skip],
    ])
    const session = configure("Unlocked")
    const other = command(session, "AuditSession", "OPS-9")
    expect(clauses(other)?.rows.map(([, result]) => result)).toEqual(["true", "false"])
    expect(other.snapshot).toBe(session.snapshot)
    const audit = command(other, "AuditSession", "ENG-42")
    expect(read).toHaveBeenCalledTimes(2)
    expect(clauses(audit)).toEqual({
      rows: [
        ["Guard.active(Unlocked)", "true"],
        ["matchesActiveBadge", "true"],
      ],
      emission: { _tag: "SessionAudited", doorId: policy.doorId, badgeId: "ENG-42", clearance: 2 },
    })
    expect(inspect(audit)).toMatchObject({ seq: 3, last: { outcome: "Handled" } })
  } finally {
    read.mockRestore()
  }
})

it("intersects the shift proofs, short-circuits or, and distinguishes absence from a missing listener", () => {
  for (const state of ["Locked", "Unlocked", "Lockout"]) {
    const run = configure(state)
    const shift = command(run, "CheckShift", "")
    expect(clauses(shift)?.rows.map(([, result]) => result)).toEqual(
      state === "Unlocked" ? ["true", skip] : ["false", String(state === "Locked")],
    )
    expect(clauses(shift)?.emission).toEqual(
      state === "Lockout" ? undefined : { _tag: "ShiftChecked", shift: "day" },
    )
    expect(clauses(command(run, "CheckLock", ""))?.rows).toEqual(
      state === "Locked" ? [["Guard.inactive(Lockout)", "true"]] : [],
    )
  }
  expect(proof("or", "Operational").facts).toBe("DoorAccess, Operational")
  expect(proof("and", "").facts).toContain("Unlocked")
  for (const name of ["early", "reversed"]) expect(proof(name, "").facts).not.toContain("Unlocked")
})

it("refuses the escort until the primary region settles and then refuses a reminder", () => {
  const run = Effect.runSync(Simulator.make(DualCustodyChart))
  const refused = Result.getOrThrow(run.send({ _tag: "ApproveEscort" }))
  expect(refused.snapshot.seq).toBe(1)
  const primary = Result.getOrThrow(refused.send({ _tag: "ApprovePrimary" }))
  expect(Result.getOrThrow(primary.send({ _tag: "RemindPrimary" })).snapshot.seq).toBe(2)
  expect(Result.getOrThrow(primary.send({ _tag: "ApproveEscort" })).snapshot.seq).toBe(3)
})

it.each(["GuardMustReturnBoolean", "SimulatorDefect"])("aborts before commit on %s", (fault) => {
  const Try = Schema.TaggedStruct("Try", {})
  const invalid = (): unknown => {
    if (fault === "SimulatorDefect") throw new Error("badge unavailable")
    return "yes"
  }
  class Door extends State.Atomic<Door>()("Door") {
    static rules = Rules.of<typeof Door>()(this, ({ on }) => [on(Try).when(() => invalid() as boolean)])
  }
  const run = Effect.runSync(Simulator.make(Statechart.make(Door, { accepts: [Try] })))
  const result = run.send(Try.make({}))
  expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: fault } })
  expect(run.snapshot.seq).toBe(1)
  expect(run.trace).toHaveLength(1)
})
