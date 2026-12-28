import assert from "node:assert/strict"
import { cpSync } from "node:fs"
import { basename, join } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "./compiler.ts"

const probes: Record<
  string,
  {
    file: string
    edit: [string | RegExp, string]
    test: string
    title: string
    assertion: string
    build?: string[]
  }
> = {
  "otel-leak": {
    file: "motive/src/ActivityHost.ts",
    edit: [
      '"motive.activity.attempt": member.attempt,',
      '$&\n          "motive.activity.input": member.input,',
    ],
    test: "motive/test/provenance.test.ts",
    title:
      "traces activity and execute coordinates without payloads, correlation or durable span identifiers",
    assertion: "OTel activity attributes must contain structural coordinates only",
  },
  "purge-open-obligation": {
    file: "motive-storage/src/Purge.ts",
    edit: ["WHEN EXISTS (${openPublication(db)})", "WHEN FALSE AND EXISTS (${openPublication(db)})"],
    test: "motive-storage/test/purge.test.ts",
    title: "refuses an open publication obligation before deleting any tree row",
    assertion: "purge must refuse an open publication obligation",
  },
  "client-for-chart-child": {
    file: "motive/src/StatechartClient.ts",
    edit: ["chartOf.get(client) === chart", "chartOf.get(client)?.name === chart.name"],
    test: "motive/test/query-dx.test.ts",
    title: "clientForChart associates exact root and child objects and refuses same-name alternatives",
    assertion: "clientForChart must reject a same-name child chart",
  },
  "lint-bin-cs1": {
    file: "motive-lint/src/cli.ts",
    edit: [
      /return yield\* new ChartStyleFailure\(\{\s*diagnostics: result\.diagnostics,?\s*\}\)/g,
      "return",
    ],
    test: "motive-lint/test/cli.test.ts",
    title: "runs the packaged motive-lint bin and finds a nested CS1 violation without file arguments",
    assertion: "motive-lint must exit 1 on the nested CS1 violation",
    build: ["pnpm", "--filter", "@radiantops/motive-lint", "run", "build"],
  },
}

const work = fresh("motive-migration-core-falsify")
const records: Record<string, unknown> = {}
const requested = process.argv.slice(2)
for (const id of requested.length ? requested : Object.keys(probes)) {
  assert(Object.hasOwn(probes, id), "Unknown mutation " + id)
  const probe = probes[id]!
  const dir = directory(join(work, id))
  const workspace = directory(join(dir, "workspace"))
  for (const path of new Set([
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    "tsconfig.json",
    "vitest.config.ts",
    "packages/motive",
    "packages/" + probe.file.split("/")[0],
  ])) {
    cpSync(join(root, "../..", path), join(workspace, path), {
      recursive: true,
      filter: (file) =>
        !["node_modules", "dist"].includes(basename(file)) && !file.endsWith(".tsbuildinfo"),
    })
  }
  execute(workspace, ["pnpm", "install", "--prefer-offline", "--frozen-lockfile"], join(dir, "install.log"))
  const file = join(workspace, "packages", probe.file)
  const before = hash(file)
  const source = read(file)
  const [pattern, replacement] = probe.edit
  const matches =
    typeof pattern === "string" ? source.split(pattern).length - 1 : source.match(pattern)?.length
  assert.equal(matches, 1, id + " needs exactly one mutation site")
  const args = [
    join(workspace, "node_modules/.bin/vitest"),
    "run",
    "packages/" + probe.test,
    "-t",
    probe.title,
  ]
  function run(phase: string) {
    if (probe.build) execute(workspace, probe.build, join(dir, phase + "-build.log"))
    // The SQL mutation uses its own in-memory SQLite, even under a PostgreSQL suite.
    return execute(workspace, args, join(dir, phase + ".log"), {
      failing: phase === "mutated",
      env: { MOTIVE_DISPOSABLE: "0" },
    })
  }
  let changed, mutant
  try {
    write(file, source.replace(pattern, replacement))
    changed = hash(file)
    assert.notEqual(changed, before)
    mutant = run("mutated")
    assert.equal(mutant.status, 1)
    for (const marker of ["FAIL", probe.title, "AssertionError", probe.assertion]) {
      assert(mutant.output.includes(marker), "Missing " + marker + "\n" + mutant.output.slice(0, 1800))
    }
    assert.match(mutant.output, /Tests\s+1 failed\b/)
  } finally {
    write(file, source)
    assert.equal(hash(file), before)
  }
  const control = run("restored")
  assert.match(control.output, /Tests\s+1 passed\b/)
  assert.equal(hash(file), before)
  records[id] = {
    file: probe.file,
    before,
    changed,
    restored: hash(file),
    mutantExit: mutant.status,
    restoredExit: control.status,
    test: probe.test,
    title: probe.title,
    assertion: probe.assertion,
  }
  json(join(work, "mutations.json"), records)
  console.log(id, "mutant rejected, hash restored, control passed")
}
