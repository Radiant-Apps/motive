import { DateTime, Effect, Option, Result } from "effect"
import { expect, it } from "vitest"
import { Found, Lookup, fork, start } from "../src/lessons/wave2f/charts/deadline.js"

it("keeps the saved simulator and both winners intact when the losing input arrives", () => {
  const saved = Effect.runSync(start)
  const found = Result.getOrThrow(saved.resolve(Lookup, "Ada"))
  const expired = Result.getOrThrow(saved.advance(1000))
  const quiet = Result.getOrThrow(found.advance(1000))
  const late = Result.getOrThrow(expired.resolve(Lookup, "Ada"))
  expect(saved.trace).toHaveLength(1)
  expect(DateTime.toEpochMillis(saved.now)).toBe(0)
  expect(saved.snapshot.configuration).toEqual(["", "Waiting"])
  expect(saved.snapshot.seq).toBe(1)
  expect(saved.snapshot.timers[0]?.deadline).toBe(1000)
  expect(quiet.snapshot).toBe(found.snapshot)
  expect(Option.getOrThrow(quiet.snapshot.at(Found)).name).toBe("Ada")
  expect(quiet.snapshot.timers).toEqual([])
  expect(quiet.trace.at(-1)).toEqual({ op: "advance", outcome: "Noop", from: 0, to: 1000 })
  expect(late.snapshot).toBe(expired.snapshot)
  expect(late.snapshot.configuration).toEqual(["", "Expired"])
  expect(late.snapshot.activities).toEqual([])
  expect(late.trace.at(-1)).toEqual({
    op: "resolve",
    outcome: "Stale",
    reason: "NotArmed",
    from: 1000,
    to: 1000,
  })
  expect([quiet.snapshot.seq, late.snapshot.seq]).toEqual([2, 2])
})

it("preserves the crash clock, trace and deadline, and begins delivery under the new owner only", () => {
  const mid = Result.getOrThrow(Effect.runSync(start).advance(600))
  const crash = Result.getOrThrow(mid.crash())
  const branch = Effect.runSync(fork(mid))
  expect(crash.snapshot).toBe(mid.snapshot)
  expect(crash.trace).toEqual([...mid.trace, { op: "crash", outcome: "Noop", from: 600, to: 600 }])
  expect(branch.trace).toEqual([])
  for (const run of [crash, branch]) {
    expect(DateTime.toEpochMillis(run.now)).toBe(600)
    expect(run.snapshot.seq).toBe(1)
  }
  expect(crash.snapshot.timers[0]?.deadline).toBe(1000)
  expect(branch.snapshot.timers[0]?.deadline).toBe(1600)
  const recovered = Result.getOrThrow(crash.resolve(Lookup, "Ada"))
  const explored = Result.getOrThrow(branch.resolve(Lookup, "Ada"))
  expect(crash.snapshot.activities[0]?.delivery).toMatchObject({ epoch: 1, delivery: 1 })
  expect(recovered.trace.at(-2)).toMatchObject({
    op: "Begin",
    outcome: "Step",
    step: { snapshot: { seq: 2 } },
  })
  expect(recovered.trace.at(-2)?.step?.snapshot.activities[0]?.delivery).toMatchObject({
    epoch: 2,
    delivery: 2,
  })
  expect(recovered.trace.at(-1)).toMatchObject({
    op: "resolve",
    outcome: "Step",
    step: { snapshot: { seq: 3 } },
  })
  expect(explored.trace).toMatchObject([{ op: "resolve", outcome: "Step", step: { snapshot: { seq: 2 } } }])
})
