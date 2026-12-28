import assert from "node:assert/strict"
import { cpSync } from "node:fs"
import { basename, join } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"

const cases = {
  snapshot: {
    file: "motive-rpc/src/Events.ts",
    pattern: /return \{ _tag: "Handled" as const, position: ack.position \}/,
    replacement: 'return { ...ack, _tag: "Handled" as const, position: ack.position }',
    suite: "views",
    test: "memory / memory / multiplexes two live charts",
    expected: "send disclosed more than the position",
  },
  replay: {
    file: "motive-rpc/src/ViewRpc.ts",
    pattern: /if \(!observed \|\| position.seq > observed.seq\)\s*observed =/,
    replacement: "observed =",
    suite: "views",
    test: "sqlite / websocket / binds replay",
    expected: "a replay lowered the observed write floor",
  },
  address: {
    file: "motive-rpc/src/Events.ts",
    pattern: /JSON.stringify\(\[address, key\]\)/,
    replacement: 'JSON.stringify([address.split("/").at(-1), key])',
    suite: "views",
    test: "memory / http / binds replay",
    expected: "distinct event addresses shared a header",
  },
  revocation: {
    file: "motive/src/View.ts",
    pattern: /const authorize = entry.spec.authorize/,
    replacement: "const authorize = frame.seq === 1 ? entry.spec.authorize : undefined",
    suite: "authority",
    test: "sqlite / websocket / keeps the middleware principal",
    expected: "the revoked principal received another frame",
  },
  rows: {
    file: "motive-rpc/src/OpsRpc.ts",
    pattern: /for \(const rowId of rowIds\)/,
    replacement: "for (const rowId of rowIds.slice(0, 1))",
    suite: "operators",
    test: "websocket / only wakes the authorized target",
    expected: "a named outbox row bypassed authorization",
  },
}

// Only the copy is ever edited. A fresh test process and a byte-for-byte
// restoration bracket each fault. Keep the assertion message as evidence.
const dir = fresh("motive-rpc-falsify")
const reports = directory(join(process.env.ARTIFACTS ?? dir, "falsification"))
const original = join(root, "../..")
const cwd = join(dir, "workspace")
cpSync(original, cwd, {
  recursive: true,
  filter: (path) =>
    ![".git", ".jj", ".local", "dist", "node_modules", "notes", "probes", "verification"].includes(
      basename(path),
    ),
})
execute(cwd, ["pnpm", "install", "--frozen-lockfile", "--offline"], join(dir, "install.log"))
const results = []
for (const [name, { file, pattern, replacement, suite, test, expected }] of Object.entries(cases)) {
  const path = join(cwd, "packages", file)
  const source = read(path)
  const control = hash(path)
  assert.equal(source.match(new RegExp(pattern, "g"))?.length, 1, name + " must match exactly once")
  function run(stage: string) {
    const prefix = join(reports, name + "-" + stage)
    const result = execute(
      cwd,
      [
        "pnpm",
        "exec",
        "vitest",
        "run",
        "packages/motive-rpc/test/" + suite + ".test.ts",
        "-t",
        "^" + test,
        "--reporter=json",
        "--outputFile=" + prefix + ".json",
      ],
      prefix + ".log",
      { failing: stage === "mutant" },
    )
    const report: import("../../motive/scripts/compiler.ts").TestReport = JSON.parse(read(prefix + ".json"))
    const active = report.testResults
      .flatMap((r) => r.assertionResults)
      .filter((r) => r.status === "passed" || r.status === "failed")
    assert.equal(active.length, 1, name + " must run one test")
    assert(active[0]!.fullName.startsWith(test))
    if (stage === "mutant") {
      assert.notEqual(result.status, 0, name + " survived")
      assert.equal(report.numFailedTests, 1)
      assert(
        active[0]!.failureMessages.join("\n").includes(expected),
        active[0]!.failureMessages.join("\n"),
      )
    } else {
      assert.equal(report.numPassedTests, 1)
      assert.equal(report.numFailedTests, 0)
    }
    return result.status
  }
  const before = run("control")
  let planted, mutant
  try {
    write(
      path,
      source.replace(pattern, () => replacement),
    )
    mutant = hash(path)
    assert.notEqual(control, mutant)
    planted = run("mutant")
  } finally {
    write(path, source)
    assert.equal(hash(path), control)
    assert.equal(hash(join(original, "packages", file)), control)
  }
  const after = run("restored")
  results.push({
    name,
    test,
    expected,
    exit: { before, planted, after },
    sha256: { control, mutant, restored: hash(path) },
  })
  console.log(name, "failed as intended and passed after restoration")
}
json(join(reports, "results.json"), results)
