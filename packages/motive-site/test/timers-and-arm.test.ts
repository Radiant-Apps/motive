import { readFileSync } from "node:fs"
import { join } from "node:path"
import { format } from "oxfmt"
import { expect, it } from "vitest"
import {
  describeHold,
  describeRace,
  startHold,
  startRace,
  stepHold,
  stepRace,
} from "../src/demos/timers/model.js"
import { timersAndArm } from "../src/lessons/wave2b/timersAndArm.js"

const time = (at: string) => Date.parse("2026-06-01T" + at + ":00Z")

it("publishes the live charts, both labs, all six modules and the clock deep link", async () => {
  const { lesson } = timersAndArm
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "checkout",
    "state-lifetime",
    "relative-vs-absolute",
    "coverage-and-fencing",
    "clock",
  ])
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const modules = blocks.filter((b) => b._tag === "Code")
  expect(modules.map((b) => b.filename)).toEqual([
    "holdChart.ts",
    "holdWithCutoff.ts",
    "graceNotice.ts",
    "staleRefs.ts",
    "holdLayer.ts",
    "holdSimulation.ts",
  ])
  for (const { filename, code } of modules.slice(0, 2)) {
    const path = join(import.meta.dirname, "../src/demos/timers", filename!)
    expect((await format(path, code, { semi: false, printWidth: 108 })).code).toBe(
      readFileSync(path, "utf8"),
    )
  }
  for (const table of blocks.filter((block) => block._tag === "Table"))
    for (const row of table.rows) expect(row).toHaveLength(table.headers.length)
})

it("advances after reset without arming, then measures from the first reservation", () => {
  const reset = stepHold(stepHold(startHold(), "expiry"), "reset")
  const quiet = stepHold(reset, "15")
  expect(describeHold(quiet)).toMatchObject({
    active: "Available",
    last: { op: "advance", outcome: "Noop", to: time("18:15") },
    rules: [],
  })
  expect(quiet.snapshot).toBe(reset.snapshot)
  const held = stepHold(quiet, "reserve")
  expect(describeHold(held)).toMatchObject({
    active: "Held",
    order: "ord-402",
    live: { deadline: time("18:30") },
    rules: ["reserve", "arm"],
  })
  const expired = stepHold(stepHold(held, "5"), "10")
  expect(describeHold(expired)).toMatchObject({ active: "Expired", order: "ord-402", rules: ["expire"] })
  expect(describeHold(stepHold(expired, "reserve"))).toMatchObject({
    order: "ord-403",
    rules: ["again", "arm"],
  })
})

it("fences retired refs without committing or displacing a new hold", () => {
  const first = stepHold(startHold(), "reserve")
  const released = stepHold(first, "release")
  const confirmed = stepHold(first, "confirm")
  expect(describeHold(released).rules).toEqual(["release"])
  expect(describeHold(confirmed).rules).toEqual(["confirm"])
  const replacement = stepHold(released, "reserve")
  for (const run of [released, confirmed, replacement]) {
    const after = stepHold(run, "fire")
    expect(after.snapshot).toBe(run.snapshot)
    expect(describeHold(after)).toMatchObject({
      previous: { ref: first.snapshot.timers[0]!.ref },
      rules: [],
      last: { op: "fireTimer", outcome: "Stale", reason: run === replacement ? "Superseded" : "NotArmed" },
    })
  }
  const { live, previous, order } = describeHold(stepHold(startHold(), "replace"))
  expect(live!.ref).not.toBe(previous!.ref)
  expect(order).toBe("ord-403")
  expect(describeHold(stepHold(startHold(), "early")).last.reason).toBe("NotArmed")
})

it("compares both branches at the same instant and spends the cutoff in a single commit", () => {
  const saved = startRace()
  expect(saved.checkpoint).toBe(saved.run)
  expect(saved.run.trace.at(-1)).toMatchObject({ op: "advance", outcome: "Noop", to: time("18:55") })
  const fork = stepRace(saved, "fork")
  expect(fork.run.trace).toEqual([])
  const recovered = stepRace(fork, "crash")
  expect(recovered.run.snapshot).toBe(saved.run.snapshot)
  expect(recovered.run.trace.at(-1)?.op).toBe("crash")
  for (const state of [saved, fork, recovered]) {
    expect(describeRace(state)).toMatchObject({
      active: "Held",
      now: time("18:55"),
      rows: [
        {
          tag: "HoldExpiry",
          clock: "relative",
          deadline: time(state === fork ? "19:10" : "19:05"),
          remaining: state === fork ? 15 : 10,
        },
        { tag: "WindowCutoff", clock: "absolute", deadline: time("19:00"), remaining: 5 },
      ],
    })
    const settled = stepRace(state, "next")
    expect(describeRace(settled)).toMatchObject({
      now: time("19:00"),
      active: "Expired",
      expired: { reason: "window-cutoff" },
      rows: [],
    })
    expect(settled.run.snapshot.seq).toBe(saved.run.snapshot.seq + 1)
    expect(describeRace(stepRace(settled, "reset"))).toEqual(describeRace(saved))
  }
})
