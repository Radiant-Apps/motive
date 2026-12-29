import { cpSync } from "node:fs"
import { checkDiagnostics } from "./diagnostics.ts"
import { basename, join } from "node:path"
import assert from "node:assert/strict"
import { directory, execute, fresh, hash, json, read, root, write } from "./compiler.ts"

// Keep each planted defect in a fresh, independently installed workspace.
// Require the named assertion to fail. A startup failure does not count.
// Run the same check on the unchanged copy first. If that fails, the check is
// broken and says nothing about the defect.
const cases = {
  "a-types": {
    file: "Statechart.ts",
    edit: (source: string) => source.replace("Work.Coverage<R>", "unknown"),
    compiler: true,
  },
  "a-assembly": {
    file: "Check.ts",
    edit: (source: string) => source.replace("options.unsourcedListeners ?", "false ?"),
    test: "check",
    failure: "expected [] to deeply equal",
    title: "reports unsourced listeners only on request and never grants ingress",
  },
  b: {
    file: "Delivery.ts",
    edit: (source: string) => source.replace(/revision,\s*microstep,\s*ordinal,?\s*\]/, "revision]"),
    test: "occurrence",
    failure: "Notice', pass: 1",
    title: "same-macrostep re-entry keeps only pass 2",
  },
  c: {
    file: "ResourceProtocol.ts",
    edit: (source: string) =>
      source.replace(
        /const request\s*=\s*Queue\.acquire\(p\.ledger,\s*c\)/,
        "const linked = (entry: Queue.Coordinate) => p.owners[entry.id]?.instanceId === this.owner.instanceId\n" +
          "const partition=Queue.acquire({...p.ledger,entries:p.ledger.entries.filter(linked)},c)\n" +
          "const request={...partition,ledger:{...partition.ledger,entries:[...p.ledger.entries.filter(e=>!linked(e)),...partition.ledger.entries]}}",
      ),
    test: "resource",
    // The expected value also names the parent's grant. Only a wrong result grants the child.
    failure: "[ 'child', 'Granted' ]",
    title: "sole-permit parent and child contention",
  },
  d: {
    file: "Snapshot.ts",
    edit: (source: string) =>
      'import {definition as badDefinition} from "./State.js"\n' +
      source.replace(
        /const kind\s*=\s*program\.nodes\[i\]!\.kind/,
        '$&\nif(kind==="Done" && node.children.slice(0,node.children.indexOf(i)).some(j=>program.nodes[j]!.kind==="Done" && badDefinition(program.nodes[j]!.ref).result?.ast._tag==="Void"))return Exit.succeed(undefined)',
      ),
    test: "kernel",
    failure: "expected undefined to be 7",
    title: "RootValue selects the actual final",
  },
}
// The release proof still checks every packed compiler/resolution pair. Here
// we only need the law being removed, beside its own legal repair. Compile
// both against the isolated source so unrelated diagnostics fail the proof.
function checkCoverage(workspace: string, dir: string, mutate: (check: () => number) => number) {
  const base = join(workspace, "packages/motive/diagnostics")
  const file = "missing-outcome.ts"
  const definitions: Parameters<typeof checkDiagnostics>[3] = JSON.parse(read(join(base, "expected.json")))
  const expected = definitions.filter((row) => row.file === file)
  assert.equal(expected.length, 1)
  const [bad, good]: [string, string] = JSON.parse(read(join(base, "repairs.json")))["missing-outcome"]
  const source = read(join(base, file))
  assert.equal(source.split(bad).length, 2)
  write(join(base, "repaired.ts"), source.replace(bad, good))
  json(join(workspace, "tsconfig.coverage.json"), {
    extends: "./tsconfig.json",
    include: ["packages/motive/diagnostics/" + file, "packages/motive/diagnostics/repaired.ts"],
  })
  const check = (stage: "control" | "mutant" | "restored") => {
    const planted = stage === "mutant"
    const { output, status } = execute(
      workspace,
      [
        join(workspace, "node_modules/.bin/effect-tsgo"),
        "tsc",
        "-p",
        "tsconfig.coverage.json",
        "--pretty",
        "false",
        "--noErrorTruncation",
      ],
      join(dir, stage + ".log"),
      { failing: !planted },
    )
    const result = checkDiagnostics(workspace, base, output, planted ? [] : expected, "effect")
    assert.deepEqual(result.issues, [], output)
    assert.equal(status, planted ? 0 : 1)
    return status
  }
  const controlExit = check("control")
  const mutantExit = mutate(() => check("mutant"))
  const restoredExit = check("restored")
  return { controlExit, mutantExit, restoredExit, expected }
}

const work = fresh("mutations")
const records: Record<string, unknown> = {}
const only = process.argv.slice(2)
for (const id of only.length ? only : Object.keys(cases)) {
  const probe = cases[id as keyof typeof cases]
  assert(probe, "unknown mutation")
  const dir = directory(join(work, id))
  const workspace = directory(join(dir, "workspace"))
  for (const path of [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    "tsconfig.json",
    "vitest.config.ts",
    "packages/motive",
  ])
    cpSync(join(root, "../..", path), join(workspace, path), {
      recursive: true,
      filter: (file) =>
        !["node_modules", "dist"].includes(basename(file)) && !file.endsWith(".tsbuildinfo"),
    })
  execute(workspace, ["pnpm", "install", "--prefer-offline", "--frozen-lockfile"], join(dir, "install.log"))
  const file = join(workspace, "packages/motive/src", probe.file)
  const before = hash(file)
  const text = read(file)
  const altered = probe.edit(text)
  assert.notEqual(altered, text, "could not apply mutation " + id)
  let changed: string | undefined
  function mutate<T>(check: () => T): T {
    try {
      write(file, altered)
      changed = hash(file)
      assert.notEqual(changed, before)
      return check()
    } finally {
      write(file, text)
      assert.equal(hash(file), before)
    }
  }
  function checkRuntime(probe: { test: string; title: string; failure: string }) {
    const args = [
      join(workspace, "node_modules/.bin/vitest"),
      "run",
      "packages/motive/test/" + probe.test + ".test.ts",
      "-t",
      probe.title,
    ]
    const markers = ["FAIL", probe.title, "AssertionError", probe.failure]
    const control = execute(workspace, args, join(dir, "control.log"))
    assert(control.output.includes("1 passed"))
    const result = mutate(() => execute(workspace, args, join(dir, "mutated.log"), { failing: true }))
    assert.equal(result.status, 1)
    for (const marker of markers)
      assert(result.output.includes(marker), marker + " was not observed\n" + result.output.slice(0, 1300))
    return { mutantExit: result.status, controlExit: control.status, markers, control: "1 passed" }
  }
  const evidence = "compiler" in probe ? checkCoverage(workspace, dir, mutate) : checkRuntime(probe)
  records[id] = { file: probe.file, before, changed, restored: hash(file), ...evidence }
  json(join(work, "mutations.json"), records)
  console.log(id, probe.file, "control passed, mutant rejected, hash restored")
}
