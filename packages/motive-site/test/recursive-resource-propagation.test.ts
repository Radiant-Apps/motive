import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import {
  Descendants,
  OwnerChart,
  Pool,
  PoolSlot,
  Report,
  Self,
  WorkNode,
  WorkerChart,
  probeDirectRootStart,
  probeMissingRecursiveBind,
  runLiveMemoryDescent,
} from "../src/demos/recursiveResources/charts.js"
import { Descent } from "../src/demos/recursiveResources/engine.js"
import { probeClosure } from "../src/lessons/wave2d/recursion.js"
import { recursiveResourcePropagation } from "../src/lessons/wave2d/recursiveResourcePropagation.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { buildSearchIndex } from "../src/search/index.js"
import { generateLlmsTxt } from "../src/llms/generate.js"

it("rejects an unbound recursive spawn in rules and at assembly, even with a valid scope", () => {
  const rules = Rules.of<typeof Branch>()
  class Branch extends State.Atomic<Branch>()("Branch") {
    static rules = rules(this, ({ spawn }) => [
      // @ts-expect-error ChildResourceSlotMustBeBound for PoolSlot
      spawn(Descendants, () => ({ relay: "public/relay" })).attenuate(Self.PoolSlot, "public"),
    ])
  }
  expect(probeMissingRecursiveBind()).toMatchObject({
    tag: "ChildResourceSlotMustBeBound",
    path: "Branch",
    detail: "PoolSlot",
  })
  expect(OwnerChart.resourceRequirements).toEqual([])
})

it("checks marker direction at declaration and the exact Resource, slot and direction at closure", () => {
  expect(() =>
    // @ts-expect-error ResourceMarkerWrongDirection also fails at Activity.make in JavaScript.
    Activity.make("Wrong", {
      input: Schema.Struct({ lease: Pool.Output }),
      success: Schema.String,
    }),
  ).toThrow("ResourceMarkerWrongDirection")
  const spec = {
    name: "WorkNode",
    input: Schema.String,
    output: Schema.Never,
    error: Schema.Never,
    recursive: { maximumDepth: 2 },
  }
  const slots = [{ slot: PoolSlot, resources: [Pool.Input] }] as const
  const options = { init: ({ input }: { input: string }) => [new WorkNode({ key: input })] }
  const missing = Statechart.contract({ ...spec, resources: [Report.Output] })
  expect(probeClosure(missing, WorkNode, options)).toBe("ContractSlotsMustMatchClosure")
  expect(probeClosure(Statechart.contract({ ...spec, slots }), WorkNode, options)).toBe(
    "ContractResourcesMustMatchClosure",
  )
  expect(
    probeClosure(Statechart.contract({ ...spec, slots, resources: [Report.Input] }), WorkNode, options),
  ).toBe("ContractResourcesMustMatchClosure")
  const other = Resource.make("Report", { key: Schema.String, resource: Schema.String })
  expect(
    probeClosure(Statechart.contract({ ...spec, slots, resources: [other.Output] }), WorkNode, options),
  ).toBe("ContractResourcesMustMatchClosure")
})

it("starts under Owner with one permit, transfers it on release and confirms each publication", () => {
  const d = new Descent()
  expect(d.leaves).toEqual([])
  d.descend()
  expect(d.depths.map((row) => [row.depth, row.scope])).toEqual([
    [0, ""],
    [1, "public"],
    [2, "public/"],
  ])
  expect(d.input.id).not.toBe(d.output.id)
  expect(d.input.ledger.capacity).toBe(1)
  expect(d.leaves).toMatchObject([
    { name: "left", status: "Granted", activity: "Running" },
    { name: "right", status: "Waiting", activity: "Waiting" },
  ])
  d.finish("right")
  expect(d.reportLog).toEqual([])
  d.finish("left")
  expect(d.leaves).toMatchObject([
    { status: "Released", result: "report/public/a" },
    { status: "Granted", activity: "Running" },
  ])
  d.finish("right")
  expect(d.leaves.map((l) => l.result)).toEqual(["report/public/a", "report/public/b"])
  expect(d.input.ledger.entries).toEqual([])
  expect(d.poolLog).toEqual([
    "acquire public/a",
    "release public/a",
    "releaseGrant Succeeded",
    "acquire public/b",
    "release public/b",
    "releaseGrant Succeeded",
  ])
  expect(d.reportLog).toEqual([
    "prepare public/a",
    "settle Publish report/public/a",
    "prepare public/b",
    "settle Publish report/public/b",
  ])
})

it("confirms both paths, both providers and the failed standalone start in memory", async () => {
  const probe = probeDirectRootStart()
  expect(probe.tag).toBe("ResourceRequirementsNotClosed")
  expect(probe.requirements).toHaveLength(4)
  for (const path of ["Branch.Descendants", "Leaf.ProcessShard"]) {
    expect(probe.requirements).toContainEqual({
      path,
      resource: "Pool",
      direction: "Input",
      slot: "PoolSlot",
      reason: "Unresolved",
    })
    expect(probe.requirements).toContainEqual({
      path,
      resource: "Report",
      direction: "Output",
      slot: undefined,
      reason: "Unresolved",
    })
  }
  const { frames, owner, poolLog, reportLog, results, error } =
    await Effect.runPromise(runLiveMemoryDescent)
  expect(error).toMatchObject({ _tag: probe.tag, chartName: WorkerChart.name, instanceId: "orphan" })
  expect(
    error.requirements.map(({ resource, direction, path, slot, reason }) => ({
      resource,
      direction,
      path,
      slot,
      reason,
    })),
  ).toEqual(probe.requirements)
  const providers = Object.values(owner.facets.providers)
  const input = providers.find((p) => p.resource === Pool.source)!
  const output = providers.find((p) => p.resource === Report.source)!
  expect(input.id).not.toBe(output.id)
  expect(frames.map((f) => f.facets.depth)).toEqual([0, 1, 2, 2])
  expect(
    frames.map((f) => Object.values(f.facets.delegations).find((b) => b.provider === input.id)?.scope),
  ).toEqual(["", "public", "public/", "public/"])
  for (const frame of frames)
    expect(Object.values(frame.facets.delegations)).toContainEqual({ provider: output.id })
  const activities = frames.slice(2).map((f) => f.activities[0]!)
  expect(activities.map((a) => a.status)).toEqual(["Running", "Waiting"])
  expect(activities.map((a) => a.claims![0]!.provider)).toEqual([input.id, input.id])
  expect(results).toMatchObject([{ result: "report/public/a" }, { result: "report/public/b" }])
  expect(poolLog.filter((call) => call.startsWith("acquire"))).toEqual([
    "acquire public/a",
    "acquire public/b",
  ])
  expect(reportLog.filter((call) => call.startsWith("settle")).sort()).toEqual([
    "settle Publish report/public/a",
    "settle Publish report/public/b",
  ])
})

it("indexes the two requirements and both failure stages at the live section", () => {
  const { lesson } = recursiveResourcePropagation
  const page = { ...createSiteCatalog(), lessons: [lesson], playgroundExamples: [] }
  const { summary, full } = generateLlmsTxt(page)
  const link = "/docs/" + lesson.id + "#live-propagation"
  const entry = buildSearchIndex(page).records.find((r) => r.href === link)
  for (const term of [
    "Pool.Input",
    "Report.Output",
    "ChildResourceSlotMustBeBound",
    "ResourceRequirementsNotClosed",
  ]) {
    expect(entry?.body).toContain(term)
    expect(summary).toContain(term)
    expect(full).toContain(term)
  }
})
