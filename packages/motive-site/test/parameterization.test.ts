import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Option } from "effect"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { Migration } from "@radiantops/motive"
import { expect, it } from "vitest"
import ts from "typescript-ts6"
import { assemble, compare } from "../src/demos/identity/model.js"
import { parameterization } from "../src/lessons/wave2d/parameterization.js"
import { createSandboxSession } from "../src/playground/sandboxWorker.js"

it("prints the modules used by both labs verbatim", async () => {
  const modules = ["deployment", "rollout", "collisions"].map((name) => {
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
  expect(candidate!.manifest.mounts[0]!.id).not.toBe(baseline.manifest.mounts[0]!.id)
  expect(compare("reorder")).toMatchObject({ sameManifest: true, sameDigest: false })
  const bump = compare("release")
  expect(bump).toMatchObject({ sameManifest: false, sameDigest: false, forward: true, reverse: false })
  expect(bump.candidate!.manifest.accepts).toContain("Confirm")
  expect(bump.candidate!.manifest.states.map((s) => s.path)).toContain("ReleaseApproval.Escalated")
  expect(compare("urgent").issue).toBe("SchemaError")
  expect(compare("self").issue).toBe("InvalidReleaseLineage")
  expect(compare("provider").issue).toBe("UnknownProvider")
})

it("compiles both valid constructions and repairs every placement independently", () => {
  const baseline = assemble("reuse", false).manifest!
  expect(Migration.canonical(assemble("fresh", false).manifest!)).toBe(Migration.canonical(baseline))
  expect(baseline.accepts).toEqual(["Platform/Approve", "Reset", "Security/Approve"])
  for (const [choice, tag, detail] of [
    ["sibling", "SiblingTagsMustBeDistinct", "Security"],
    ["mount", "StateMountsAtMostOnce", "Left.Security & Right.Security"],
    ["event", "EventAddressConflict", "Approve"],
    ["activity", "ConflictingDefinition", "Activity.RecordSignoff"],
    ["shadow", "HostArmMustNotShadowDefinitionArm", "Platform"],
  ] as const) {
    expect(assemble(choice, false)).toMatchObject({ issue: tag, detail: expect.stringContaining(detail) })
    const fixed = assemble(choice, true).manifest!
    expect(new Set(fixed.mounts.map((m) => m.id)).size).toBe(2)
    expect(fixed.states.map((s) => s.path)).toContain(
      choice === "mount" ? "Right.Platform.Pending" : "Platform.Pending",
    )
    expect(fixed.accepts).toEqual(
      choice === "activity" || choice === "shadow" ? baseline.accepts : ["Approve"],
    )
  }
})

it("boots all four published Playground URLs with their intended state machines", async () => {
  expect(parameterization.examples).toHaveLength(4)
  for (const [i, example] of parameterization.examples.entries()) {
    expect(example.id).toBe("parameterization-safety-and-identity-0" + (i + 1))
    const { catalog, loader } = createBrowserCatalog()
    await loader(Option.getOrThrow(SiteRoute.parse("/playground?example=" + example.id)))!()
    const loaded = catalog.getPlaygroundExample(example.id)!
    expect(loaded.sourceCode).toBe(example.sourceCode)
    const { outputText } = ts.transpileModule(loaded.sourceCode, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    const run = createSandboxSession()
    const state = run({ type: "load", javascript: outputText })
    expect(state.error).toBeUndefined()
    expect(state.chartName).toBe(i === 3 ? "Rollout" : "Deployment")
    expect(state.status).toBe("Running")
    expect(state.activePaths).toContain(i === 3 ? "Platform.Pending" : "ReleaseApproval.Pending")
    const first = run({ type: "send", tag: i === 3 ? "Security/Approve" : "Approve" })
    const final =
      i === 2
        ? run({ type: "send", tag: "Confirm" })
        : i === 3
          ? run({ type: "send", tag: "Platform/Approve" })
          : first
    expect(first.activePaths).toContain(
      ["SignedOff", "SignedOff", "ReleaseApproval.Escalated", "Platform.Pending"][i],
    )
    expect(final.status).toBe("Done")
  }
})
