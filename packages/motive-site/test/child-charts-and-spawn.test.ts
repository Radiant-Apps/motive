import { readFileSync } from "node:fs"
import { issues, Rules, State, Statechart } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import {
  AwaitingOfficerReview,
  IdentityCheckChart,
  RunSanctionsCheck,
} from "../src/demos/spawn/identityCheck.js"
import { OnboardingChart, Verification } from "../src/demos/spawn/onboarding.js"
import { openLab, type Mode } from "../src/demos/spawn/runtime.js"
import { childChartsAndSpawn } from "../src/lessons/wave2c/childChartsAndSpawn.js"

const { lesson } = childChartsAndSpawn
it("keeps the four reference anchors, both instruments and the live chart sources together", () => {
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.beats).toEqual([])
  expect(lesson.exercises).toEqual([])
  expect(lesson.proseSections.map((section) => section.id)).toEqual([
    "when-to-spawn",
    "child-and-parent",
    "outcomes-and-cancellation",
    "ownership",
  ])
  expect(
    lesson.proseSections.flatMap((section) =>
      section.blocks.filter((b) => b._tag === "Explorable").map(() => section.id),
    ),
  ).toEqual(["outcomes-and-cancellation", "ownership"])
  const code = lesson.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
  expect(code.map((b) => b.filename)).toEqual([
    "verifying.ts",
    "identityCheck.ts",
    "onboarding.ts",
    "onboarding.live.ts",
  ])
  for (const block of code) {
    expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
    if (block.filename !== "identityCheck.ts" && block.filename !== "onboarding.ts") continue
    const source = readFileSync(new URL("../src/demos/spawn/" + block.filename, import.meta.url), "utf8")
    expect(block.code).toBe(source.trimEnd())
  }
  expect(issues(OnboardingChart)).toEqual([])
  expect(issues(IdentityCheckChart)).toEqual([])
})

function run(mode: Mode, ...commands: string[]) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const dispatch = yield* openLab(mode)
      return yield* Effect.forEach(["start", ...commands], (command) => dispatch(command))
    }).pipe(Effect.scoped, Effect.timeout("4 seconds")),
  )
}

it("boots the mounted child and joins automatic clearance across independent commits", async () => {
  const [submitted, active, approved] = await run("lifecycle", "Begin", "Clear")
  expect(submitted!.parent?.configuration).toContain("Submitted")
  expect(submitted!.parent?.instanceId).toBe("onb-42")
  expect(submitted!.child).toBeUndefined()
  expect(active!.parent?.seq).toBe(2)
  expect(active!.child?.instanceId).toBe(Identity.child(active!.parent!.children[0]!))
  expect(active!.child?.seq).toBe(1)
  expect(active!.child?.activities[0]?.input).toEqual({ applicantId: "app-42" })
  expect(active!.activity).toBe("Running")
  expect(approved!.child?.seq).toBe(2)
  expect(approved!.child?._tag).toBe("Done")
  expect(approved!.parent?.seq).toBe(3)
  expect(approved!.parent?.value).toEqual({ referenceId: "chk-app-42", approvedBy: "automated" })
  expect(approved!.parent?.children).toHaveLength(0)
})

it.each([
  ["Approve", "Done", "Approved"],
  ["Decline", "Error", "Rejected"],
] as const)("delivers %s through the child mailbox", async (command, status, state) => {
  const [, active, flagged, final] = await run("lifecycle", "Begin", "Flagged", command)
  expect(flagged!.parent?.seq).toBe(active!.parent?.seq)
  expect(flagged!.parent?.configuration).toContain("Verifying")
  expect(flagged!.child?.seq).toBe(2)
  expect(Option.getOrThrow(flagged!.child!.at(AwaitingOfficerReview))).toMatchObject({
    referenceId: "chk-app-42",
    reason: "Name match requires officer review",
  })
  expect(final!.receipt).toMatchObject({
    outcome: "Handled",
    position: { chart: "IdentityCheck", instance: active!.child?.instanceId, seq: 3 },
  })
  expect(final!.child?._tag).toBe(status)
  expect(final!.parent?._tag).toBe(status)
  expect(final!.parent?.configuration).toContain(state)
  expect(final!.parent?.seq).toBe(3)
})

it.each([true, false])("cancels without delivering an outcome, screening completed: %s", async (review) => {
  const steps = await run("lifecycle", "Begin", ...(review ? ["Flagged"] : []), "Withdraw", "Late")
  const withdrawn = steps.at(-2)!
  const late = steps.at(-1)!
  expect(withdrawn.parent?.configuration).toContain("Withdrawn")
  expect(withdrawn.parent?.children).toHaveLength(0)
  expect(withdrawn.child?._tag).toBe("Cancelled")
  expect(withdrawn.activity).toBe(review ? "Completed" : "Interrupted")
  expect(late.receipt).toMatchObject({
    _tag: "InstanceEnded",
    status: "cancelled",
    instanceId: steps[1]!.child?.instanceId,
  })
  expect(late.parent?.seq).toBe(3)
  expect(late.timeline).toEqual(withdrawn.timeline)
  expect(late.child?.seq).toBe(withdrawn.child?.seq)
})

it("rejects before commit, then registers and retries on the same engine", async () => {
  const [empty, started, failed, registered, retry] = await run(
    "registration",
    "Start",
    "Begin",
    "Register",
    "Retry",
  )
  expect(empty!.registered).toBe(false)
  expect(empty!.parent).toBeUndefined()
  expect(started!.receipt).toMatchObject({ outcome: "Started", position: { seq: 1 } })
  expect(failed!.receipt).toMatchObject({ _tag: "ChartNotRegistered", chartName: "IdentityCheck" })
  expect(failed!.parent?.configuration).toContain("Submitted")
  expect(failed!.parent?.seq).toBe(1)
  expect(failed!.timeline).toHaveLength(1)
  expect(failed!.timeline).toEqual(started!.timeline)
  expect(registered!.registered).toBe(true)
  expect(registered!.timeline).toEqual(started!.timeline)
  expect(retry!.receipt).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
  expect(retry!.parent?.configuration).toContain("Verifying")
  expect(retry!.timeline).toHaveLength(2)
  expect(retry!.child?.configuration).toContain("Screening")
  expect(retry!.child?.seq).toBe(1)
})

it("rejects an Activity and child with the same occurrence name at assembly", () => {
  const sanctions = RunSanctionsCheck.as("Verification")
  const rules = Rules.of<typeof Collision>()
  class Collision extends State.Atomic<Collision>()("Collision") {
    static rules = rules(this, ({ invoke, spawn, on }) => [
      invoke(sanctions, () => ({ applicantId: "app-42" })),
      spawn(Verification, () => ({ applicantId: "app-42" })),
      on(sanctions.Done),
      on(Verification.Done),
      on(Verification.Error),
    ])
  }
  expect(() => Statechart.make(Collision)).toThrow(expect.objectContaining({ _tag: "DuplicateOccurrence" }))
})
