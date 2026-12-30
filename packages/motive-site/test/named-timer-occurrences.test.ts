import { Effect, Result } from "effect"
import { expect, it } from "vitest"
import { checkAlias, race } from "../src/demos/namedTimers/model.js"
import * as single from "../src/lessons/wave2b/charts/namedTimerOccurrences01.js"
import * as pair from "../src/lessons/wave2b/charts/namedTimerOccurrences02.js"
import { namedTimerOccurrences } from "../src/lessons/wave2b/namedTimerOccurrences.js"

it("keeps both Playground sessions runnable with return links to their original sections", () => {
  const { lesson, examples } = namedTimerOccurrences
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map((section) => section.id)).toEqual(["beat-1", "beat-2", "names"])
  expect(examples.map((program) => program.lessonAnchor)).toEqual(["beat-1", "beat-2"])
  expect(examples.map((program) => program.chart)).toEqual([single.SessionChart, pair.SessionChart])
  const start = Result.getOrThrow(Effect.runSync(single.start).send(single.BeginWaiting.make({})))
  expect(start.snapshot.timers[0]?.deadline).toBe(1400)
  expect(Result.getOrThrow(start.advance(1400)).snapshot.configuration).toContain("Expired")
  const both = Result.getOrThrow(
    Effect.runSync(pair.start).send(pair.BeginWaiting.make({ reminderMs: 1900, expirationMs: 800 })),
  )
  const early = Result.getOrThrow(both.advance(800))
  expect(early.snapshot.configuration).toContain("Expired")
  expect(early.snapshot.timers).toHaveLength(0)
  expect(Result.getOrThrow(early.advance(1100)).trace.at(-1)?.outcome).toBe("Noop")
})

it("retains Expiration through Reminder.Done and keeps the last Waiting flag on exit", () => {
  const run = race()
  const start = run.read()
  expect(start.calls).toEqual(["Reminder", "Expiration"])
  expect(start.reminder.ref).not.toBe(start.expiration.ref)
  expect(start.reminder.deadline).toBe(800)
  expect(start.expiration.deadline).toBe(1900)
  run.send("next")
  expect(run.read()).toMatchObject({
    now: 800,
    session: "Waiting",
    reminded: true,
    reminder: { status: "Fired" },
    expiration: start.expiration,
  })
  run.send("next")
  expect(run.read()).toMatchObject({
    now: 1900,
    session: "Expired",
    reminded: true,
    expiration: { status: "Fired" },
    calls: start.calls,
  })
})

it("cancels the outstanding Reminder on exit and commits ties in mount order", () => {
  const swap = race("1900", "800")
  swap.send("next")
  expect(swap.read()).toMatchObject({
    now: 800,
    next: undefined,
    session: "Expired",
    reminded: false,
    reminder: { status: "Canceled" },
    expiration: { status: "Fired" },
    firings: [{ at: 800, event: "Expiration.Done" }],
  })
  const tie = race("800", "800")
  tie.send("next")
  expect(tie.read()).toMatchObject({
    now: 800,
    session: "Expired",
    reminded: true,
    reminder: { status: "Fired" },
    expiration: { status: "Fired" },
    firings: [
      { at: 800, event: "Reminder.Done" },
      { at: 800, event: "Expiration.Done" },
    ],
  })
})

it("binds only the restarted timer and advances past its superseded deadline", () => {
  const run = race()
  run.send("step")
  const before = run.read()
  run.send("restart")
  const after = run.read()
  expect(after.reminder.ref).not.toBe(before.reminder.ref)
  expect(after.expiration).toEqual(before.expiration)
  expect(after.calls).toEqual(["Reminder", "Expiration", "Reminder"])
  expect(after.next).toBe(1200)
  run.send("next")
  expect(run.read().firings).toEqual([{ at: 1200, event: "Reminder.Done" }])
})

it("can move the reminder past expiration and leaves invalid inputs idle", () => {
  const run = race("512", "900")
  run.send("step")
  run.send("restart")
  expect(run.read().reminder.deadline).toBe(912)
  run.send("next")
  expect(run.read().reminder.status).toBe("Canceled")
  for (const value of ["", "0", "-10", "1.2", "100000"]) {
    expect(race(value, "800").read()).toMatchObject({ session: "Idle", calls: [], next: undefined })
  }
})

it("steps through due timers and stops advancing once none remain armed", () => {
  const run = race()
  run.send("step")
  run.send("step")
  expect(run.read()).toMatchObject({ now: 800, reminded: true, next: 1900 })
  const short = race("100", "275")
  short.send("step")
  expect(short.read()).toMatchObject({
    now: 400,
    session: "Expired",
    firings: [
      { at: 100, event: "Reminder.Done" },
      { at: 275, event: "Expiration.Done" },
    ],
  })
  short.send("step")
  expect(short.read().now).toBe(400)
})

it("checks declarations before assembling the actual alias on Waiting", () => {
  for (const twice of [false, true]) {
    expect(checkAlias("Deadline", twice)).toMatchObject({
      stage: "Declaration",
      accepted: false,
      detail: "OccurrenceNameReserved · Deadline already names the default occurrence.",
    })
    for (const name of ["", "billing.retry"])
      expect(checkAlias(name, twice)).toMatchObject({
        stage: "Declaration",
        accepted: false,
        detail: expect.stringMatching(/^InvalidOccurrenceName/u),
      })
  }
  for (const name of ["Reminder", "Invoice/Nudge", 'a"b']) {
    expect(checkAlias(name, false)).toMatchObject({ stage: "Assembly", accepted: true })
    expect(checkAlias(name, true)).toMatchObject({
      stage: "Assembly",
      accepted: false,
      detail: "DuplicateOccurrence · Waiting already mounts this timer.",
    })
  }
})
