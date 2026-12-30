import { DateTime, Result } from "effect"
import { expect, it } from "vitest"
import {
  currentRight,
  operate,
  origin,
  start,
  timeline,
  type Clock,
} from "../src/demos/virtualTime/clock.js"
import { sources } from "../src/lessons/wave2e/sources.js"
import { virtualTime } from "../src/lessons/wave2e/virtualTime.js"

function windowRun(...actions: string[]) {
  const clock = actions.reduce<Clock>(operate, start())
  if (clock.preset !== "ServiceWindow") throw new Error("Expected ServiceWindow")
  return clock
}

it("keeps the original modules and links each standalone program to its explanation", () => {
  expect(virtualTime.lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const sections = virtualTime.lesson.proseSections
  for (const [i, example] of virtualTime.examples.entries()) {
    expect(example.beatId).toBeUndefined()
    expect(example.sourceCode).toBe(sources.serviceWindow)
    expect(example.filename).toBe("virtual-time-0" + (i + 1) + ".ts")
    expect(sections.find((s) => s.id === example.lessonAnchor)?.headingAlias).toBe("beat-" + (i + 1))
  }
})

it("keeps quiet advances, failures and tied steps separate", () => {
  const first = start()
  const early = operate(first, "four")
  expect(early.sim.snapshot).toBe(first.sim.snapshot)
  expect(early.sim.trace.at(-1)).toMatchObject({
    op: "advance",
    outcome: "Noop",
    from: origin,
    to: origin + 4000,
  })
  expect(operate(early, "reverse")).toEqual({ ...early, failure: "CannotReverseClock" })
  for (const amount of [-1, Infinity]) {
    const result = early.sim.advance(amount)
    expect(Result.isFailure(result) && result.failure._tag).toBe("CannotReverseClock")
  }
  const tied = operate(early, "until").sim
  const { bars, fired } = timeline(tied)
  expect([...fired.values()]).toEqual(["LeftDeadline", "RightDeadline"])
  expect(bars.map((b) => [b.member.mount, b.end?.seq, b.end?.time])).toEqual([
    [0, 2, origin + 5000],
    [1, 3, origin + 5000],
  ])
  expect(first.sim.snapshot.seq).toBe(1)
})

it("indexes each documented failure in the Simulator diagnostics table", () => {
  const { proseSections, diagnostics } = virtualTime.lesson
  const section = proseSections.find((s) => s.id === "simulator-diagnostics")
  expect(section?.heading).toBe("Simulator diagnostics")
  const table = section?.blocks.find((b) => b._tag === "Table")
  expect(table?.rows.map(([name]) => name)).toEqual(diagnostics.map((name) => "`" + name + "`"))
})

it("retains a retired ref across targeted firing without changing the other timer", () => {
  const restart = windowRun("four", "restart")
  const current = currentRight(restart.sim)!
  expect(current.deadline).toBe(origin + 9000)
  expect(current.ref).not.toBe(restart.old)
  expect(restart.sim.trace.at(-1)?.step?.trace?.[0]).toMatchObject({ exits: [], entries: [] })
  const stale = operate(restart, "old")
  expect(stale.sim.snapshot).toBe(restart.sim.snapshot)
  expect(stale.sim.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "Superseded" })
  const fired = operate(stale, "fire")
  expect(fired.sim.snapshot.configuration).toContain("Right.RightExpired")
  expect(fired.sim.snapshot.timers).toMatchObject([{ deadline: origin + 5000 }])
  expect(timeline(fired.sim).bars.find((bar) => bar.member.ref === current.ref)).toMatchObject({
    start: origin + 4000,
    end: { time: origin + 4000, seq: 3, superseded: false },
    member: { deadline: origin + 9000 },
  })
  expect(fired.sim.trace.at(-1)).toMatchObject({ op: "fireTimer", from: origin + 4000, to: origin + 4000 })
  expect(operate(fired, "old").sim.trace.at(-1)?.reason).toBe("NotArmed")
})

it("advances the original, recovered run and clean fork against the same instant", () => {
  const early = windowRun("four", "compare")
  expect(early.comparison!.recovered.snapshot).toBe(early.sim.snapshot)
  expect(early.comparison!.recovered.trace.at(-1)).toMatchObject({ op: "crash", outcome: "Noop" })
  expect(early.comparison!.fork.trace).toEqual([])
  const due = windowRun("four", "compare", "all")
  const { recovered, fork, seed } = due.comparison!
  for (const sim of [due.sim, recovered, fork]) expect(DateTime.toEpochMillis(sim.now)).toBe(origin + 5000)
  expect(recovered.snapshot.timers).toEqual([])
  expect(due.sim.snapshot.timers).toEqual([])
  expect(timeline(fork, seed).bars.map(({ start, member }) => [start, member.deadline])).toEqual(
    Array(2).fill([origin + 4000, origin + 9000]),
  )
  const expired = windowRun("four", "compare", "all", "four").comparison!
  expect(timeline(expired.fork, expired.seed).bars.map((b) => b.end?.time)).toEqual([
    origin + 9000,
    origin + 9000,
  ])
})

it("draws each restarted beat from its step and discards the entire runaway cascade", () => {
  const regular = operate(start(), "heartbeat")
  const result = operate(regular, "pulse")
  expect(DateTime.toEpochMillis(result.sim.now)).toBe(310)
  expect(timeline(result.sim).bars.map((b) => [b.start, b.member.deadline, b.end?.seq])).toEqual([
    [0, 100, 2],
    [100, 200, 3],
    [200, 300, 4],
    [300, 400, undefined],
  ])
  const immediate = operate(result, "immediate")
  const failure = operate(immediate, "pulse")
  expect(failure.failure).toBe("CascadeLimitExceeded")
  expect(failure.sim).toBe(immediate.sim)
  expect(failure.sim.snapshot.seq).toBe(1)
})
