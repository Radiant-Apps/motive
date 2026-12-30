import { providersAndRequirementClosure } from "../src/lessons/wave2d/providersAndRequirementClosure.js"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect } from "effect"
import { expect, it } from "vitest"
import {
  assemble,
  claim,
  claimants,
  pools,
  policies,
  type Placement,
} from "../src/demos/providerClosure/engine.js"

function prepare(placement: Placement["placement"], options: Partial<Placement> = {}) {
  return assemble({ placement, local: true, ancestor: false, target: "Primary", ...options })
}

it("resolves only guaranteed mounts and commits the actual acquisition", async () => {
  for (const [placement, options, served] of [
    ["Same state", {}, "Primary"],
    ["Ancestor", {}, "Primary"],
    ["Parallel peer", {}, "Primary"],
    ["Exclusive sibling", { ancestor: true }, "Primary"],
    ["Explicit binding", { target: "Primary" }, "Primary"],
    ["Explicit binding", { target: "Fallback" }, "Fallback"],
  ] as const) {
    const lab = prepare(placement, options)
    expect(lab.requirements).toEqual([])
    expect(lab.route).toBe(
      placement === "Explicit binding" ? "WorkerCompletion → Completion → " + served : undefined,
    )
    expect(await Effect.runPromise(lab.run!)).toEqual({ start: "Started", served })
  }
})
it("registers an open machine but rejects birth with the actual requirement", async () => {
  for (const placement of ["Same state", "Exclusive sibling"] as const) {
    const lab = prepare(placement, { local: false })
    const path = placement === "Same state" ? "CompletePrompt" : "Working.CompletePrompt"
    expect(lab.requirements).toMatchObject([
      {
        source: "ModelPool",
        direction: "Input",
        mount: expect.any(Number),
        path,
        reason: "Unresolved",
        candidatePaths: [],
      },
    ])
    expect(await Effect.runPromise(lab.run!)).toMatchObject({
      start: "ResourceRequirementsNotClosed",
      error: { requirements: [{ resource: "ModelPool", path, reason: "Unresolved" }] },
    })
  }
})
it("reports assembly violations before any registration", () => {
  expect(prepare("Two providers")).toMatchObject({
    assembly: "AmbiguousResourceProvider",
    context: [{ path: "Working", detail: "Primary, Fallback" }],
  })
  expect(prepare("Explicit binding", { target: "Backup" })).toMatchObject({
    assembly: "BoundProviderMustBeActive",
    context: [{ path: "Working", detail: "Completion" }],
  })
})
for (const pool of pools)
  for (const policy of policies)
    for (const claimant of claimants) {
      it(`${pool} / ${policy} / ${claimant}`, async () => {
        const run = await Effect.runPromise(claim({ pool, policy, claimant }))
        const allowed =
          policy === "Allow both" || (policy === "Allow Job, deny Sandbox" && claimant === "Job")
        expect(run.mount).toBe(
          pool === "Open" ? "Pool.Open" : pool === "Draining" ? "Pool.Draining" : "Not started",
        )
        expect(run.calls).toEqual(
          policy === "Omit input policy"
            ? []
            : [{ consumerRoot: "Job", claimant, key: "small", permits: 1, decision: allowed }],
        )
        expect(run.outcome).toBe(
          !allowed
            ? "ResourceUnavailable · Unauthorized"
            : pool === "Open"
              ? 'Done ("ready")'
              : "ResourceUnavailable · Closed",
        )
      })
    }

it("preserves the original fragments and standalone Playground programs", () => {
  const { lesson, examples } = providersAndRequirementClosure
  expect(
    lesson.proseSections.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block._tag === "Subheading" && block.id ? [block.id] : [])),
    ),
  ).toEqual(["beat-1", "beat-2", "beat-3"])
  expect(examples.map((example) => example.id)).toEqual([
    "providers-and-requirement-closure-01",
    "providers-and-requirement-closure-02",
    "providers-and-requirement-closure-03",
  ])
  for (const example of examples) {
    expect(example.beatId).toBeUndefined()
    expect(example.lessonId).toBe(lesson.id)
    expect(example.chart).toBeDefined()
  }
})

it("publishes the four anchors and lint-clean examples around two embedded labs", () => {
  const { lesson } = providersAndRequirementClosure
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "provider-boundary",
    "open-requirements-and-root-start",
    "slots-and-explicit-binding",
    "cross-root-access-and-slots",
  ])
  expect(lesson.proseSections.map((s) => s.blocks.filter((b) => b._tag === "Explorable").length)).toEqual([
    1, 0, 0, 1,
  ])
  const examplesInProse = lesson.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
  expect(examplesInProse).toHaveLength(4)
  for (const example of examplesInProse)
    expect(analyzeChartStyleSource(example.filename!, example.code)).toEqual([])
})
