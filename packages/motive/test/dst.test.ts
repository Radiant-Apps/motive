import { it, expect } from "@effect/vitest"
import { Cause, DateTime, Effect, Exit, Option, Result } from "effect"
import { Simulator, check } from "@radiantops/motive"
import { Snapshot } from "@radiantops/motive/driver"
import { isDeepStrictEqual } from "node:util"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { coverage, ddmin, Model, workload } from "./dst/model.js"
import type { Command } from "./dst/model.js"
import * as App from "./dst/workload.js"

class Mismatch extends Error {
  constructor(
    readonly invariant: string,
    expected: unknown,
    actual: unknown,
  ) {
    super(invariant + " expected " + JSON.stringify(expected) + " saw " + JSON.stringify(actual))
  }
}
function compare(label: string, expected: unknown, actual: unknown) {
  if (!isDeepStrictEqual(expected, actual)) throw new Mismatch(label, expected, actual)
}
const initial = Effect.runSync(Simulator.make(App.workload, { timers: { Beat: 7 } }))
type Simulation = typeof initial
function act(s: Simulation, c: Command, key: string | undefined, retired: string | undefined) {
  switch (c.op) {
    case "Change":
      return s.send(App.Change.make({ cap: c.cap, roster: c.roster, stamp: c.stamp }))
    case "Advance":
      return s.advance(c.elapsed)
    case "Late":
      return retired ? s.fireTimer(App.Beat, { ref: retired }) : Result.succeed(s)
    case "Complete":
      return key === undefined
        ? Result.succeed(s)
        : c.failed
          ? s.reject(App.Work, Cause.fail("err"), { key })
          : s.resolve(App.Work, c.value, { key })
    case "Check":
      return key === undefined
        ? Result.succeed(s)
        : c.failed
          ? s.reject(App.Fixed, Cause.fail("err"), { key })
          : s.resolve(App.Fixed, c.value, { key })
    case "Cancel":
      return key === undefined ? Result.succeed(s) : s.send(App.Cancel.make({ key }))
    case "Restart":
      return key === undefined ? Result.succeed(s) : s.send(App.Restart.make({ key }))
    default:
      return s.send(App[c.op].make({}))
  }
}
function status(m: Snapshot.Member) {
  if (!m.exit) return m.status
  return Exit.isSuccess(m.exit)
    ? "Success"
    : Cause.hasInterruptsOnly(m.exit.cause)
      ? "Cancelled"
      : "Failure"
}
function observe(s: Simulation, m: Model, refs: Map<number, string>, seen: Set<string>) {
  const frame = s.snapshot
  Snapshot.validate(frame.program, frame)
  const data = Option.getOrThrow(frame.at(App.Machine))
  compare("clock", m.now, DateTime.toEpochMillis(s.now))
  compare("lifecycle", "Running", frame._tag)
  compare(
    "configuration",
    m.visible
      ? [
          "",
          "Board",
          "Board.Left",
          "Board.Left." + (m.left ? "On" : "Off"),
          "Board.Right",
          "Board.Right." + (m.right ? "Up" : "Down"),
        ]
      : ["", "Away"],
    frame.configuration,
  )
  compare(
    "data",
    [m.cap, m.roster, m.stamp, m.beats, m.batches, m.successes, m.failures],
    [data.cap, data.roster, data.stamp, data.beats, data.batches, data.successes, data.failures],
  )
  compare(
    "deadlines",
    m.deadline === undefined ? [] : [m.deadline],
    frame.timers.map((t) => t.deadline),
  )
  const ordered = (keys: Iterable<string>) => Array.from(keys).sort()
  const work = frame.work[frame.program.locate(App.Work)]
  const batch = frame.work[frame.program.locate(App.Fixed)]
  compare("family presence", [m.visible, m.visible], [!!work, !!batch])
  compare("work keys", ordered(m.work.keys()), ordered(Object.values(work?.rows ?? {}).map((r) => r.key!)))
  compare(
    "batch keys",
    ordered(m.fixed.keys()),
    ordered(Object.values(batch?.rows ?? {}).map((r) => r.key!)),
  )
  for (const row of Object.values(work?.rows ?? {})) {
    const task = m.work.get(row.key!)!
    compare("work status", task.status, status(row))
    compare("captured input", task.stamp, Reflect.get(Object(row.input), "stamp"))
    if (!refs.has(task.token)) {
      compare("fresh generation", false, seen.has(row.ref))
      refs.set(task.token, row.ref)
      seen.add(row.ref)
    }
    compare("stable generation", refs.get(task.token), row.ref)
  }
  for (const row of Object.values(batch?.rows ?? {}))
    compare("batch status", m.fixed.get(row.key!), status(row))
  const p = Object.values(frame.facets.providers)[0]!
  const active = [...m.work].filter(([, t]) => t.status === "Running" || t.status === "Waiting")
  compare(
    "grant order",
    active.map(([k, t]) => [k, t.status === "Running" ? "Granted" : "Waiting"]),
    p.ledger.entries.map((e) => [e.key, e.status]),
  )
  compare("grant owners", active.length, Object.keys(p.owners).length)
  compare("capacity", m.cap, p.ledger.capacity)
}
function run(steps: readonly Command[], sometimes = coverage()) {
  const m = new Model(sometimes)
  const refs = new Map<number, string>(),
    seen = new Set<string>()
  let s = initial,
    retired: string | undefined
  observe(s, m, refs, seen)
  for (const c of steps) {
    const prior = s
    const timer = prior.snapshot.timers[0]?.ref
    const key = m.key(c)
    const waiting = new Set([...m.work.values()].filter((t) => t.status === "Waiting").map((t) => t.token))
    const beats = m.beats
    const visible = m.visible
    const next = act(s, c, key, retired)
    if (Result.isFailure(next)) throw new Mismatch("operation " + c.op, "ok", next.failure.message)
    m.apply(c, key)
    s = next.success
    const refused = c.op === "Deep" || c.op === "Shallow" ? visible : !visible && c.op !== "Change"
    const skipped = key === undefined && ["Cancel", "Restart", "Check", "Complete"].includes(c.op)
    const wakes = [...m.work.values()].filter((t) => t.status === "Running" && waiting.has(t.token)).length
    const commits =
      c.op === "Advance" ? m.beats - beats : c.op === "Late" || skipped || refused ? 0 : 1 + wakes
    compare("commit count", prior.snapshot.seq + commits, s.snapshot.seq)
    if (c.op === "Late" && retired) {
      compare("stale delivery", prior.snapshot.seq, s.snapshot.seq)
      compare("stale disposition", "Stale", s.trace.at(-1)?.outcome)
      sometimes.stale++
    }
    if (timer !== undefined && timer !== s.snapshot.timers[0]?.ref) retired = timer
    observe(s, m, refs, seen)
  }
}
function failure(steps: readonly Command[], hits = coverage()) {
  try {
    run(steps, hits)
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}
function invariant(reason: Error | undefined) {
  return reason instanceof Mismatch ? reason.invariant : reason?.message
}
function natural(name: string, fallback: number) {
  const n = Number(process.env[name] ?? fallback)
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(name + " must be a positive integer")
  return n
}
it("assigns a restarted grant and its ledger entry to the same new Ref (seed 1)", () => {
  const current = Result.getOrThrow(initial.send(App.Restart.make({ key: "a" }))).snapshot
  const previous = initial.snapshot.activities.find((m) => m.key === "a" && m.claims)!
  const next = current.activities.find((m) => m.key === "a" && m.claims)!
  const provider = Object.values(current.facets.providers)[0]!
  const entry = provider.ledger.entries.find((e) => e.key === "a")!
  expect(next.ref).not.toBe(previous.ref)
  expect(next.claims![0]!.owner).toBe(next.ref)
  expect(entry.owner).toBe(next.ref)
  expect(provider.owners[entry.id]?.ref).toBe(next.ref)
  Snapshot.validate(current.program, current)
})
it("admits the replacement for a waiting member on parallel re-entry (seed 2)", () => {
  const fresh = Result.getOrThrow(initial.send(App.Reset.make({}))).snapshot
  const permit = Object.values(fresh.facets.providers)[0]!
  expect(permit.ledger.entries.map((e) => [e.key, e.status])).toEqual([
    ["a", "Granted"],
    ["b", "Waiting"],
  ])
  expect(fresh.activities.find((m) => m.key === "b" && m.claims)?.status).toEqual("Waiting")
})
it("does not grant during a simultaneous removal and capacity pause (seed 2)", () => {
  const change = (cap: number, roster: string[]) => App.Change.make({ cap, roster, stamp: 2 })
  const busy = Result.getOrThrow(initial.send(change(1, ["x", "a", "q"])))
  const paused = Result.getOrThrow(busy.send(change(0, ["x", "q"])))
  expect(
    Object.values(paused.snapshot.facets.providers)[0]!.ledger.entries.map((e) => [e.key, e.status]),
  ).toEqual([
    ["q", "Waiting"],
    ["x", "Waiting"],
  ])
  expect(paused.trace.at(-1)?.step?.plan.some((i) => i._tag === "Wake")).toBe(false)
})
it("shrinks a failing command trace and keeps both necessary commands", () => {
  const corpus = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  expect(ddmin(corpus, (x) => x.includes(2) && x.includes(7))).toEqual([2, 7])
  expect(ddmin(corpus, () => true)).toEqual([])
})
it("checks each virtual decision against a separate multi-region and FIFO model", () => {
  check(App.workload)
  const first = natural("MOTIVE_SEED", 1)
  const seeds = natural("MOTIVE_SEEDS", 512)
  const length = natural("MOTIVE_STEPS", 96)
  const hits = coverage()
  for (let seed = first; seed < first + seeds; seed++) {
    const steps = workload(seed, length)
    const error = failure(steps, hits)
    if (error) {
      const reduced = ddmin(steps, (candidate) => invariant(failure(candidate)) === invariant(error))
      const counterexample = { seed, length, failure: error.message, reduced }
      if (process.env.ARTIFACTS)
        writeFileSync(
          join(process.env.ARTIFACTS, "counterexample.json"),
          JSON.stringify(counterexample, null, 2),
        )
      throw new Error(JSON.stringify(counterexample), { cause: error })
    }
  }
  const result = { first, seeds, length, commands: seeds * length, sometimes: hits }
  if (process.env.ARTIFACTS)
    writeFileSync(join(process.env.ARTIFACTS, "dst.json"), JSON.stringify(result, null, 2))
  const missing =
    seeds >= 500 && length >= 96 ? Object.keys(hits).filter((k) => hits[k as keyof typeof hits] === 0) : []
  expect(missing).toEqual([])
}, 120_000)
