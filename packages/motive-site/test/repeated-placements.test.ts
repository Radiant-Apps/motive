import { readFileSync } from "node:fs"
import { issues } from "@radiantops/motive"
import { expect, it } from "vitest"
import { ResetDomain, Switchboard } from "../src/demos/placements/models.js"
import { repeatedPlacements } from "../src/lessons/wave2d/repeatedPlacements.js"

it("publishes the live modules verbatim and keeps all three standalone Playground files", async () => {
  const { lesson, examples } = repeatedPlacements
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  const files = blocks.filter((block) => block._tag === "Code" && block.filename)
  let generated = "// Generated from demos/placements by repeated-placements.test.ts --update.\n"
  for (const [key, file] of [
    ["switchboard", "switchboard-chart.ts"],
    ["reset", "reset-domain-chart.ts"],
  ] as const) {
    const code = readFileSync(new URL("../src/demos/placements/" + file, import.meta.url), "utf8").trimEnd()
    generated += "export const " + key + "Source = `" + code + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2d/placementSources.ts")
  expect(files).toHaveLength(2)
  for (const block of files) {
    if (block._tag !== "Code") throw new Error("Expected source")
    expect(block.code).toBe(
      readFileSync(new URL("../src/demos/placements/" + block.filename, import.meta.url), "utf8").trimEnd(),
    )
  }
  expect(examples).toHaveLength(3)
  for (const [i, example] of examples.entries()) {
    expect(example.beatId).toBeUndefined()
    expect(example.id).toBe(lesson.slug + "-0" + (i + 1))
    expect(example.lessonAnchor).toBe(lesson.proseSections[i]!.id)
    expect(example.mode).toBe("browser")
    expect(example.filename).toBe(lesson.slug + ".ts")
    expect(issues(example.chart!)).toEqual([])
  }
})

it("routes local pings and commits the shared update once without rearming either reminder", () => {
  const run = new Switchboard()
  const before = run.sim.snapshot
  expect(run.read("Left").mount).not.toBe(run.read("Right").mount)
  run.dispatch("bare-ping")
  expect(run.outcome).toBe("AmbiguousEventAddress")
  expect(run.detail).toBe("Left/Ping, Right/Ping, Global/Ping")
  expect(run.tone).toBe("rejected")
  run.dispatch("bare-timer")
  expect(run.outcome).toBe("AmbiguousInjection")
  expect(run.tone).toBe("rejected")
  expect(run.detail).toBe("Left.Waiting.timers.Reminder, Right.Waiting.timers.Reminder")
  expect(run.sim.snapshot).toBe(before)
  run.dispatch("left")
  expect(run.tone).toBe("commit")
  expect(run.changed).toEqual(["Left"])
  expect(run.read("Left").timer!.ref).not.toBe(run.read("Left").original.ref)
  expect(run.read("Right").timer).toBe(run.read("Right").original)
  const timers = run.sim.snapshot.timers
  run.dispatch("global")
  expect(run.changed).toEqual(["Left", "Right"])
  expect(run.sim.snapshot.seq).toBe(before.seq + 2)
  expect(run.sim.snapshot.timers).toEqual(timers)
  expect([run.read("Left").count, run.read("Right").count]).toEqual([2, 1])
  run.dispatch("right")
  expect(run.changed).toEqual(["Right"])
  run.dispatch("reset")
  expect(run.sim.snapshot).toEqual(before)
})

it("distinguishes an inactive mount from a superseded generation and reports each virtual firing", () => {
  const run = new Switchboard()
  run.dispatch("fire-left")
  expect(run.read("Left").path).toBe("Left.Escalated")
  expect(run.read("Left").timer).toBeUndefined()
  run.dispatch("fire-left")
  expect(run.outcome).toBe("Stale · NotArmed")
  expect(run.tone).toBe("stale")
  expect(run.sim.snapshot.seq).toBe(2)
  run.dispatch("left")
  const before = run.sim.snapshot
  run.dispatch("replay")
  expect(run.outcome).toBe("Stale · Superseded")
  expect(run.tone).toBe("stale")
  expect(run.sim.snapshot).toBe(before)
  expect(before.timers).toHaveLength(2)
  run.dispatch("advance")
  expect(run.outcome).toBe("Step #4 · Step #5")
  expect(run.sim.snapshot.timers).toHaveLength(0)
  run.dispatch("advance")
  expect(run.outcome).toBe("Noop")
  expect(run.tone).toBe("neutral")
  run.dispatch("right")
  expect(run.read("Right").timer!.deadline).toBe(15000)
  run.dispatch("fire-right")
  expect(run.read("Right").path).toBe("Right.Escalated")
  run.dispatch("fire-right")
  expect(run.outcome).toBe("Stale · NotArmed")
  expect(run.tone).toBe("stale")
})

it("reports the selected source, retained domain and ordered exits for all three reset rules", () => {
  const run = new ResetDomain()
  const approved = "Reviewing.Right.Approved"
  const waiting = "Reviewing.Left.Waiting"
  expect(run.read("Right").path).toBe(approved)
  for (const command of ["reset-leaf", "reset-root"]) {
    const ref = run.read("Left").timer!.ref
    run.dispatch(command)
    expect(run.transition).toMatchObject({
      source: command === "reset-leaf" ? waiting : "Reviewing.Left",
      domain: "Reviewing.Left",
      exits: [waiting],
      entries: [waiting],
      crossed: false,
    })
    expect(run.read("Left").timer!.ref).not.toBe(ref)
    expect(run.read("Right").path).toBe(approved)
  }
  run.dispatch("reopen")
  expect(run.transition).toMatchObject({
    source: waiting,
    rule: "on(local.Reopen, Review)",
    domain: "Desk",
    crossed: true,
    exits: [approved, "Reviewing.Right", waiting, "Reviewing.Left", "Reviewing"],
    entries: ["Reviewing", "Reviewing.Left", waiting, "Reviewing.Right", "Reviewing.Right.Waiting"],
  })
  expect(run.read("Right").timer).toBeDefined()
  run.dispatch("approve")
  expect(run.read("Right").path).toBe(approved)
  run.dispatch("restore")
  expect(run.sim.snapshot.seq).toBe(2)
})
