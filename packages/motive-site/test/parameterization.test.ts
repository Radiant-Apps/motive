import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Option, Schema } from "effect"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { Migration } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { expect, it } from "vitest"
import ts from "typescript-ts6"
import { assemble, faults } from "../src/demos/identity/collisions.js"
import { baselineTree, compare } from "../src/demos/identity/model.js"
import { rollout } from "../src/demos/identity/rollout.js"
import { assembleDeployment } from "../src/demos/identity/deployment.js"
import * as collision from "../src/lessons/wave2d/charts/identity04.js"
import * as versions from "../src/lessons/wave2d/charts/identity03.js"
import { parameterization } from "../src/lessons/wave2d/parameterization.js"
import { rolloutSource } from "../src/lessons/wave2d/identitySources.js"
import { createSandboxSession, executeTranspiledModule } from "../src/playground/sandboxWorker.js"

it("prints the modules used by both labs verbatim", async () => {
  const modules = ["deployment", "rollout"].map((name) => {
    const code = readFileSync(
      join(import.meta.dirname, "../src/demos/identity", name + ".ts"),
      "utf8",
    ).trimEnd()
    return (
      "export const " +
      name +
      "Source = `" +
      code.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${") +
      "`\n"
    )
  })
  await expect(
    "// Generated from the live gate examples by parameterization.test.ts --update.\n" + modules.join(""),
  ).toMatchFileSnapshot("../src/lessons/wave2d/identitySources.ts")
})

it("keeps each copied module independent of its neighbors", () => {
  for (const { blocks } of parameterization.lesson.proseSections) {
    for (const block of blocks) {
      if (block._tag !== "Code" || block.language !== "ts") continue
      expect(block.code).toMatch(/^import /u)
      expect(block.code).not.toMatch(/from ["']\./u)
      expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
    }
  }
})

it("separates root identity, structural compatibility and rule numbering", () => {
  expect(compare("fresh")).toMatchObject({
    sameRoot: false,
    sameManifest: true,
    sameDigest: true,
    forward: true,
    reverse: true,
  })
  const { baseline, candidate, sameManifest } = compare("counter")
  expect(sameManifest).toBe(false)
  expect(candidate.manifest.mounts[0]!.id).not.toBe(baseline.manifest.mounts[0]!.id)
  expect(compare("reorder")).toMatchObject({ sameManifest: true, sameDigest: false })
  const bump = compare("release")
  expect(bump).toMatchObject({ sameManifest: false, sameDigest: false, forward: true, reverse: false })
  expect(bump.candidate.manifest.accepts).toContain("Confirm")
  expect(bump.candidate.manifest.states.map((s) => s.path)).toContain("ReleaseApproval.Escalated")
})

it("rejects malformed modes, lineage and unknown providers before comparison", () => {
  expect(() => assembleDeployment("urgent")).toThrow(Schema.SchemaError)
  const stamp = { release: "1", build: "gate-1" }
  expect(() => Migration.versioned(baselineTree, { ...stamp, readsMessagesFrom: [stamp] })).toThrow(
    /InvalidReleaseLineage/u,
  )
  expect(() => Migration.versioned(baselineTree, { ...stamp, providers: { missing: "1" } })).toThrow(
    /UnknownProvider/u,
  )
})

it("binds the shared activity once and repairs every placement to the same baseline", () => {
  expect(rollout.toLayer({ activities: { RecordSignoff: () => Effect.void } })).toBeDefined()
  expect(baselineTree.accepts).toEqual(["Platform/Approve", "Reset", "Security/Approve"])
  function fromExample(source: string) {
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    return compile(executeTranspiledModule(outputText)).manifest
  }
  for (const [choice, tag, detail] of [
    ["sibling", "SiblingTagsMustBeDistinct", "Security"],
    ["mount", "StateMountsAtMostOnce", "Security.Pending & Pending"],
    ["event", "EventAddressConflict", "Platform/Approve"],
    ["activity", "ConflictingDefinition", "Activity.RecordSignoff"],
    ["shadow", "HostArmMustNotShadowDefinitionArm", "Platform"],
  ] as const) {
    expect(assemble(choice, false)).toMatchObject({ issue: tag, detail: expect.stringContaining(detail) })
    const edit = faults[choice]
    expect(rolloutSource.split(edit.fixed)).toHaveLength(2)
    const broken = rolloutSource.replace(edit.fixed, edit.broken)
    expect(() => fromExample(broken)).toThrow(expect.objectContaining({ _tag: tag }))
    const fixed = assemble(choice, true).manifest!
    expect(fromExample(broken.replace(edit.broken, edit.fixed))).toEqual(fixed)
    expect(new Set(fixed.mounts.map((m) => m.id)).size).toBe(2)
    expect(fixed).toEqual(baselineTree)
  }
})

it("preserves the original Order upgrade and Reviews probes", () => {
  const fresh = versions.assemble("standard")
  expect(fresh.root).not.toBe(versions.chart.root)
  expect(Migration.canonical(compile(fresh).manifest)).toBe(versions.representation)
  expect(Migration.canonical(versions.next)).not.toBe(versions.representation)
  expect(versions.next.states.map((s) => s.path)).toContain("OrderApproval.Escalated")
  expect(versions.next.lineage).toMatchObject({ release: "2", build: "review" })
  expect(Migration.readsMessages(versions.next, { release: "1", build: "standard" })).toBe(false)
  for (const kind of ["reuse", "fresh"] as const)
    expect([...collision.pair(kind).paths.values()]).toEqual(
      expect.arrayContaining(["Left.Pending", "Right.Pending"]),
    )
  expect(() => collision.pair("event")).toThrow(/EventAddressConflict/u)
  expect(() => collision.pair("activity")).toThrow(/ConflictingDefinition/u)
  expect(() => collision.pair("shadow")).toThrow(/HostArmMustNotShadowDefinitionArm/u)
  expect(() => collision.hierarchy("sibling")).toThrow(/SiblingTagsMustBeDistinct/u)
  expect(() => collision.hierarchy("mount")).toThrow(/StateMountsAtMostOnce/u)
  expect(collision.hierarchy("fixed")).toContain("Right.Secondary.Pending")
})

it("boots all four published Playground URLs with their intended state machines", async () => {
  expect(parameterization.examples).toHaveLength(4)
  for (const [i, example] of parameterization.examples.entries()) {
    expect(example.id).toBe("parameterization-safety-and-identity-0" + (i + 1))
    const { catalog, loader } = createBrowserCatalog()
    await loader(Option.getOrThrow(SiteRoute.parse("/playground?example=" + example.id)))!()
    const loaded = catalog.getPlaygroundExample(example.id)!
    expect(loaded.sourceCode).toBe(
      readFileSync(
        join(import.meta.dirname, "../src/lessons/wave2d/charts/identity0" + (i + 1) + ".ts"),
        "utf8",
      ),
    )
    const { outputText } = ts.transpileModule(loaded.sourceCode, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    const run = createSandboxSession()
    const state = run({ type: "load", javascript: outputText })
    expect(state.error).toBeUndefined()
    expect(state.chartName).toBe(i === 3 ? "Reviews" : "Order")
    expect(state.status).toBe("Running")
    expect(state.activePaths).toContain(i === 3 ? "Right.Pending" : "OrderApproval.Pending")
    const approved = run({ type: "send", tag: "Approve" })
    const paths = i === 3 ? ["Left.Approved", "Right.Approved"] : ["OrderApproval.Approved"]
    expect(approved.activePaths).toEqual(expect.arrayContaining(paths))
  }
})
