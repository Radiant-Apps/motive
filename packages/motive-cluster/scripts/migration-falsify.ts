import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const live = "motive-cluster/test/migration.test.ts"
const mutants = {
  "dropped-ancestor-fence": {
    file: "motive-storage/src/Heads.ts",
    find: /if \(self \|\| \(!expiry && !acknowledged\)\)/,
    replace: "if (self)",
    test: live,
    title: "blocks ordinary descendant commits under the root fence",
    expected: "ancestor fence admitted an ordinary child command",
  },
  "stale-epoch": {
    file: "motive-storage/src/Heads.ts",
    find: /row\.migration_epoch !== epoch \|\|\s+row\.root_chart/,
    replace: "row.root_chart",
    test: live,
    title: "aborts only matching epochs",
    expected: "stale epoch reserved a child under another migration",
  },
  "skipped-committed-publication": {
    file: "motive/src/Migration.ts",
    find: /account\(\s+from\.publications,[\s\S]*?"CommittedPublicationMustSurviveMigration",\s+\)/,
    replace: "",
    test: "motive/test/migration-obligations.test.ts",
    title: "requires all committed publication paths after cancellation",
    expected: "expected CommittedPublicationMustSurviveMigration",
  },
  "invalid-restored-topology": {
    file: "motive/src/Migration.ts",
    find: /Snapshot\.validate\(\s+shape,\s+new Snapshot\.Frame\([\s\S]*?\),\s+\)/,
    replace: "",
    test: "motive/test/migration-restore.test.ts",
    title: "restores in document order and refuses incomplete",
    expected: "expected SnapshotParallelMustSelectEveryRegion",
  },
  "missing-already-migrated-idempotency": {
    file: "motive-storage/src/StatechartMigration.ts",
    find: /if \(head\.receipt_id === migrationId && head\.receipt_epoch !== null\)/,
    replace: "if (false)",
    test: live,
    title: "replays a current migration receipt",
    expected: "current migration receipt allowed a second callback",
  },
}

function run(cwd: string, args: string[]) {
  const result = spawnSync("pnpm", args, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, NO_COLOR: "1", MOTIVE_DISPOSABLE: "0" },
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  return result
}
const selected = process.argv.slice(2)
for (const name of selected.length ? selected : Object.keys(mutants)) {
  assert(Object.hasOwn(mutants, name))
  const { file, test, title, find, replace, expected } = mutants[name as keyof typeof mutants]
  const workspace = mkdtempSync(join(tmpdir(), "motive-cluster-migration-" + name + "-"))
  const cwd = join(workspace, "copy")
  cpSync(root, cwd, {
    recursive: true,
    filter: (p) =>
      ![".git", ".jj", ".local", "node_modules", "notes", "probes", "verification", "dist"].includes(
        basename(p),
      ),
  })
  const installed = run(cwd, ["install", "--frozen-lockfile", "--offline"])
  assert.equal(installed.status, 0, installed.stdout + installed.stderr)
  const path = join(cwd, "packages", file)
  const source = join(root, "packages", file)
  const original = readFileSync(source)
  assert.equal(sha(readFileSync(path)), sha(original))
  const text = original.toString("utf8")
  assert.equal(text.match(new RegExp(find, "g"))?.length, 1, "Expected one mutation site for " + name)
  const mutant = text.replace(find, replace)
  assert.notEqual(sha(mutant), sha(original))

  function verify(stage: string) {
    const report = join(workspace, stage + ".json")
    const result = run(cwd, [
      "exec",
      "vitest",
      "run",
      "packages/" + test,
      "-t",
      title,
      "--reporter=json",
      "--outputFile=" + report,
    ])
    const output = result.stdout + result.stderr
    writeFileSync(join(workspace, stage + ".log"), output)
    const suite: import("../../motive/scripts/compiler.ts").TestReport = JSON.parse(
      readFileSync(report, "utf8"),
    )
    const hits = suite.testResults
      .flatMap((r) => r.assertionResults)
      .filter((r) => r.status === "passed" || r.status === "failed")
    assert.equal(hits.length, 1, output)
    const [hit] = hits
    assert(hit)
    assert(hit.title.startsWith(title), hit.title)
    if (stage === "mutated") {
      assert.equal(result.status, 1, "Mutant survived or Vitest failed to run: " + output)
      assert.equal(suite.numFailedTests, 1)
      assert.equal(hit.status, "failed")
      assert.equal(hit.failureMessages.length, 1)
      const message = hit.failureMessages[0]!.split("\n")[0]!.replace(/^Error: /, "")
      assert.equal(message, expected, hit.failureMessages[0])
    } else {
      assert.equal(result.status, 0, output + hit.failureMessages.join("\n"))
      assert.equal(hit.status, "passed")
    }
    return result.status
  }

  const baseline = verify("baseline")
  let mutated
  try {
    writeFileSync(path, mutant)
    assert.equal(sha(readFileSync(path)), sha(mutant))
    mutated = verify("mutated")
  } finally {
    writeFileSync(path, original)
    assert.equal(sha(readFileSync(path)), sha(original))
    assert.equal(sha(readFileSync(source)), sha(original))
  }
  const restored = verify("restored")
  const report = {
    name,
    file,
    test,
    title,
    expected,
    workspace,
    exit: { baseline, mutated, restored },
    sha256: { baseline: sha(original), mutated: sha(mutant), restored: sha(readFileSync(path)) },
  }
  writeFileSync(
    join(process.env.ARTIFACTS ?? workspace, "falsify-" + name + ".json"),
    JSON.stringify(report, null, 2) + "\n",
  )
  console.log("killed", name, expected, "and restored", report.sha256.restored)
}
