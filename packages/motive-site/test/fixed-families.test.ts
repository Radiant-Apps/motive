import { join } from "node:path"
import { issues, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Exit, Option } from "effect"
import { expect, it } from "vitest"
import { bundleBrowser } from "../scripts/build-site.ts"
import {
  EscalatingPreflightChart,
  Reviewed,
  SupervisedPreflightChart,
  readBatch,
  startBatch,
  stepBatch,
} from "../src/demos/fixedFamilies/batch.js"

const batch = (...commands: string[]) => commands.reduce(stepBatch, startBatch())

it("captures desired keys only on entry and gives the next cohort fresh refs", () => {
  expect(issues(SupervisedPreflightChart)).toEqual([])
  expect(issues(EscalatingPreflightChart)).toEqual([])
  const first = batch("Fail:billing")
  const edited = stepBatch(first, "Toggle")
  expect(readBatch(edited).desired).toEqual(["auth", "billing", "search", "webhooks"])
  expect(edited.run.snapshot.activities).toEqual(first.run.snapshot.activities)
  const next = readBatch(stepBatch(edited, "Rearm"))
  expect(next.members.map(({ key }) => key)).toEqual(next.desired)
  expect(next.members[0]?.ref).not.toBe(readBatch(first).members[0]?.ref)
  expect(next.memberLog).toEqual([])
  expect(next.members.every((m) => !m.exit)).toBe(true)
})

it("rejects duplicate keys without committing even the edit, and joins an empty cohort in one step", () => {
  const prior = batch("Done:search")
  const failure = stepBatch(prior, "Duplicate")
  expect(failure.diagnostic).toBe('Rearm(["auth", "auth"]) → DuplicateMember: auth')
  expect(failure.run).toBe(prior.run)
  const empty = readBatch(stepBatch(failure, "Empty"))
  expect(empty.seq).toBe(prior.run.snapshot.seq + 1)
  expect(empty.triggers).toEqual(["Rearm", "Checks.Done"])
  expect(empty.reviewed).toEqual({})
  expect(empty.optional).toEqual(Option.none())
})

it("logs in arrival order but delivers keyed Exits in roster order after the last signal", () => {
  const partial = batch("Fail:billing", "Done:auth")
  const { optional, reviewed } = readBatch(partial)
  expect(reviewed).toBeUndefined()
  const active = Option.getOrThrow(optional)
  expect(active.billing?.exit).toEqual(Option.some(Exit.fail("rate_limited")))
  expect(active.search?.exit).toEqual(Option.none())
  const complete = readBatch(stepBatch(partial, "Die:search"))
  expect(complete.memberLog).toEqual([
    "billing MemberError(rate_limited)",
    "auth MemberDone(200 OK)",
    "search MemberDefect(crash)",
  ])
  expect(complete.triggers).toEqual(["Checks.MemberDefect", "Checks.Done"])
  expect(complete.optional).toEqual(Option.none())
  expect(Object.keys(complete.reviewed!)).toEqual(["auth", "billing", "search"])
  expect(complete.reviewed).toEqual({
    auth: Exit.succeed("200 OK"),
    billing: Exit.fail("rate_limited"),
    search: Exit.die("crash"),
  })
})

it("logs the defect that transitions to Halted and leaves unhandled defects out of the log", () => {
  expect(readBatch(batch("Halt", "Die:auth")).memberLog).toEqual(["auth MemberDefect(crash)"])
  expect(readBatch(batch("Escalate", "Die:auth")).memberLog).toEqual([])
})

it.each([
  ["Aborted", ["Done:auth", "Abort"]],
  ["Halted", ["Halt", "Die:billing"]],
  ["Halted", ["Halt", "Done:auth", "Fail:search", "Die:billing"]],
  ["Escalated", ["Escalate", "Die:search"]],
] as const)("suppresses Checks.Done on %s and leaves no active peers", (phase, commands) => {
  const lab = batch(...commands)
  const result = readBatch(lab)
  expect(result.phase).toBe(phase)
  expect(lab.run.snapshot._tag).toBe(phase === "Escalated" ? "Escalated" : "Running")
  expect(result.reviewed).toBeUndefined()
  expect(result.triggers).not.toContain("Checks.Done")
  expect(result.optional).toEqual(Option.none())
  expect(lab.run.snapshot.activities).toEqual([])
  expect(result.halted?.key).toBe(phase === "Halted" ? "billing" : undefined)
  expect(readBatch(stepBatch(lab, phase === "Escalated" ? "Reset" : "Rearm")).phase).toBe("Checking")
})

it("keeps live memory-engine members across edits and rearms from the latest request", async () => {
  const chart = SupervisedPreflightChart
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* chart.register({ activities: { VerifyCheck: () => Effect.never } })
      const client = (yield* chart.client)(Statechart.id("live"))
      yield* client.start()
      const members = (yield* client.snapshot).activities
      expect(members.map((m) => m.key)).toEqual(["auth", "billing", "search"])
      yield* client.send.SetDesired({ keys: ["webhooks", "billing"] })
      expect((yield* client.snapshot).activities.map((m) => m.ref)).toEqual(members.map((m) => m.ref))
      yield* client.send.Rearm({ exitOnDefect: false })
      const next = (yield* client.snapshot).activities
      expect(next.map((m) => m.key)).toEqual(["billing", "webhooks"])
      expect(next[0]!.ref).not.toBe(members[1]!.ref)
      yield* client.send.Rearm({ keys: [], exitOnDefect: false })
      expect(Option.getOrThrow((yield* client.snapshot).at(Reviewed)).results).toEqual({})
    }).pipe(Effect.provide(StatechartEngine.layerMemory)),
  )
})

it("keeps the batch instrument in its own lazy browser chunk", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const chunks = [...files].filter(([, code]) => code.includes("batchBarrierLab"))
  expect(chunks.map(([name]) => name)).toEqual([expect.stringMatching(/^chunks\/fixedFamilies-/u)])
  expect(chunks[0]![1]).toContain("VerifyCheck")
  expect(chunks[0]![1]).not.toContain("WatchDocument")
})
