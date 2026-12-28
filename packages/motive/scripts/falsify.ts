import { cpSync } from "node:fs"
import { basename, join } from "node:path"
import assert from "node:assert/strict"
import { directory, execute, fresh, hash, json, read, root, write } from "./compiler.ts"

// Keep each planted defect in a fresh, independently installed workspace.
// Require the named assertion to fail. A startup failure does not count.
// Run the same check on the unchanged copy first. If that fails, the check is
// broken and says nothing about the defect.
const expectedCount = JSON.parse(read(join(root, "diagnostics/expected.json"))).length
const cases = {
  "a-types": {
    file: "Statechart.ts",
    edit: (source: string) => source.replace("Work.Coverage<R>", "unknown"),
    args: ["node", "packages/motive/scripts/proof.ts", "effect"],
    markers: ["missing missing-outcome.ts:8:17 TS2345 WorkOutcomeNeedsHandler"],
    pass: "bundler B declarations, smoke and " + expectedCount + " diagnostics",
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
  const args =
    "args" in probe
      ? probe.args
      : [
          join(workspace, "node_modules/.bin/vitest"),
          "run",
          "packages/motive/test/" + probe.test + ".test.ts",
          "-t",
          probe.title,
        ]
  const markers =
    "markers" in probe ? probe.markers : ["FAIL", probe.title, "AssertionError", probe.failure]
  const control = execute(workspace, args, join(dir, "control.log"))
  assert(control.output.includes("pass" in probe ? probe.pass : "1 passed"))
  let changed, result
  try {
    write(file, altered)
    changed = hash(file)
    assert.notEqual(changed, before)
    result = execute(workspace, args, join(dir, "mutated.log"), { failing: true })
    assert.equal(result.status, 1)
    for (const marker of markers)
      assert(result.output.includes(marker), marker + " was not observed\n" + result.output.slice(0, 1300))
  } finally {
    write(file, text)
    assert.equal(hash(file), before)
  }
  records[id] = {
    file: probe.file,
    before,
    changed,
    restored: hash(file),
    mutantExit: result.status,
    controlExit: control.status,
    markers,
    control: "pass" in probe ? probe.pass : "1 passed",
  }
  json(join(work, "mutations.json"), records)
  console.log(id, probe.file, "control passed, mutant rejected, hash restored")
}
