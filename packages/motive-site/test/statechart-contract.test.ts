import { readFileSync } from "node:fs"
import { join } from "node:path"
import { State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Schema } from "effect"
import { expect, it } from "vitest"
import { ClosureRunner } from "../src/demos/contract/closure.js"
import { DependencyAuditChart } from "../src/demos/contract/dependencyAudit.js"
import { AuditTree } from "../src/demos/contract/tree.js"

it("reuses one handle after each failed probe and permanently seals it on success", () => {
  const run = new ClosureRunner()
  const handle = run.handle
  expect(run.sites.map((s) => [s.name, s.mode])).toEqual([
    ["DependencyAudit", "single"],
    ["DirectDep", "single"],
    ["PeerBatch", "batch"],
    ["SubAudits", "each"],
  ])
  expect("client" in handle).toBe(false)
  for (const [id, tag] of [
    ["name", "ContractRootNameMustMatch"],
    ["output", "ContractOutputMustMatchClosure"],
    ["event", "ContractMissingPublicEvent"],
  ] as const) {
    run.tryClose(id)
    expect(run.attempts.at(-1)).toMatchObject({ result: tag, sealed: false })
    expect(run.handle).toBe(handle)
    expect(run.chart).toBeUndefined()
  }
  run.tryClose("valid")
  expect(run.handle).toBe(handle)
  const sealed = run.chart
  expect(Statechart.isStatechart(sealed)).toBe(true)
  for (const id of ["valid", "output", "name", "event"] as const) {
    run.tryClose(id)
    expect(run.attempts.at(-1)).toMatchObject({ result: "ContractMayCloseOnce", sealed: true })
    expect(run.chart).toBe(sealed)
  }
  run.send()
  expect(run.report).toEqual({
    leafPackage: "api-gateway",
    lineage: [{ chartName: "DependencyAudit", instanceId: "audit-1" }],
  })
  expect(new ClosureRunner().handle).not.toBe(handle)
})

it("requires the declared output schema when the root itself is State.Done", () => {
  const spec = { name: "Complete", input: Schema.Void, error: Schema.Never } as const
  const init = () => [new Complete({ value: "ready" })] as const
  const missing = Statechart.contract({ ...spec, output: Schema.Never })
  const matching = Statechart.contract({ ...spec, output: Schema.String })
  class Complete extends State.Done<Complete>()("Complete", Schema.String) {}
  expect(() => {
    // @ts-expect-error ContractOutputMustMatchClosure
    missing.make(Complete, { init })
  }).toThrow("ContractOutputMustMatchClosure")
  expect(matching.make(Complete, { init }).output).toBe(Schema.String)
})

function descend(guard: boolean) {
  const tree = new AuditTree(guard)
  expect(tree.action).toBe("start")
  tree.advance()
  for (const pkg of ["auth-sdk", "jose-verify", "asn1-parse"]) {
    expect(tree.action).toBe("spawn")
    const parent = tree.frames.at(-1)!
    expect(parent.next).toEqual({ [pkg]: { packageName: pkg } })
    const id = Identity.child(parent.snapshot.children[0]!)
    tree.advance()
    expect(tree.frames.at(-1)).toMatchObject({
      packageName: pkg,
      depth: parent.depth + 1,
      snapshot: { instanceId: id },
    })
  }
  const leaf = tree.frames.at(-1)!
  expect(tree.chain.at(-1)!.trace[0]!.step!.plan.filter((i) => i._tag === "Start")).toEqual([])
  return { tree, leaf }
}
it("settles the refused member before starting a fifth instance", () => {
  const { tree, leaf } = descend(false)
  expect(leaf.next).toEqual({ "bytes-core": { packageName: "bytes-core" } })
  const refusal = { _tag: "RecursiveDepthExceeded", chart: "DependencyAudit", maximumDepth: 3, depth: 4 }
  expect(leaf.snapshot.children[0]).toMatchObject({
    key: "bytes-core",
    status: "Settled",
    refusal,
    exit: Exit.die(refusal),
  })
  expect(tree.action).toBeUndefined()
  tree.advance()
  expect(tree.frames).toHaveLength(4)
})
it("delivers exactly one MemberDone to its parent at a time", () => {
  const { tree, leaf } = descend(true)
  expect(leaf.next).toEqual({})
  expect(leaf.report).toEqual({
    leafPackage: "asn1-parse",
    lineage: tree.frames.map(({ snapshot }) => ({
      chartName: "DependencyAudit",
      instanceId: snapshot.instanceId,
    })),
  })
  for (const count of [1, 2, 3]) {
    expect(tree.frames.filter((f) => f.report)).toHaveLength(count)
    expect(tree.action).toBe("deliver")
    tree.advance()
  }
  expect(tree.action).toBeUndefined()
  for (const frame of tree.frames) expect(frame.report).toEqual(leaf.report)
})

it("returns the identical leaf report through all three parents on the memory engine", async () => {
  const tree = new AuditTree()
  for (let i = 0; i < 7; i++) tree.advance()
  const value = await Effect.runPromise(
    Effect.gen(function* () {
      yield* DependencyAuditChart.register()
      const root = (yield* DependencyAuditChart.client)(Statechart.id("audit-1"))
      yield* root.start({ packageName: "api-gateway" })
      yield* root.send.StartAudit()
      return (yield* root.awaitTerminal).value
    }).pipe(Effect.timeout("3 seconds"), Effect.provide(StatechartEngine.layerMemory)),
  )
  expect(value).toEqual(tree.frames[0]!.report)
})

it("publishes the executable modules verbatim and keeps both examples expanded", async () => {
  const { statechartContract } = await import("../src/lessons/wave2d/statechartContract.js")
  const blocks = statechartContract.lesson.proseSections.flatMap((section) => section.blocks)
  const examples = blocks.filter((block) => block._tag === "Code")
  expect(examples.map((block) => block.expand)).toEqual([true, true])
  expect(blocks.filter((block) => block._tag === "Explorable")).toHaveLength(2)
  expect(statechartContract.lesson.exercises).toEqual([])
  expect(statechartContract.lesson.beats).toEqual([])
  expect(statechartContract.lesson.proseSections.map((s) => s.id)).toEqual([
    "contract-boundary",
    "single-closure-verification",
    "recursive-descent-and-return",
  ])
  let generated = "// Generated by statechart-contract.test.ts --update.\n"
  for (const [i, name] of ["auditBoundary", "dependencyAudit"].entries()) {
    const source = readFileSync(
      join(import.meta.dirname, "../src/demos/contract", name + ".ts"),
      "utf8",
    ).trimEnd()
    expect(examples[i]!.code).toBe(source)
    expect(analyzeChartStyleSource(examples[i]!.filename!, examples[i]!.code)).toEqual([])
    generated +=
      "export const " + name + " = `" + source.replaceAll("`", "\\`").replaceAll("${", "\\${") + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2d/contractSources.ts")
})
