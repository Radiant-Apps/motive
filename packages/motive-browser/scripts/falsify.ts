import assert from "node:assert/strict"
import { cpSync, realpathSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"

const cases = {
  "expected-head-fence": {
    file: "motive-browser/src/IndexedDbStorage.ts",
    needle: "head.epoch !== input.epoch ||",
    replacement: "",
    suite: "IndexedDbStorage",
    test: "rejects a stale epoch at the same sequence and a stale sequence in the current epoch",
    assertion: "staleEpoch._tag",
    expected: /expected 'Success' to be 'Failure'/,
  },
  "namespace-isolation": {
    file: "motive-browser/src/IndexedDbStore.ts",
    needle: "row.value.namespace === namespace && ",
    replacement: "",
    suite: "IndexedDbStorage",
    test: "validates only the selected namespace and leaves corrupt neighbors unchanged",
    assertion: "Effect.exit(good.validate)",
    expected: /expected 'Failure' to be 'Success'/,
  },
  "migration-head-loss": {
    file: "motive-browser/src/IndexedDbStore.ts",
    needle: "const value = tables[name].decode(row)",
    replacement:
      'if (name === "migration_receipts") this.tx.objectStore("heads").clear()\n    const value = tables[name].decode(row)',
    suite: "migration",
    test: "reopens a populated IndexedDB database and migrates a live alarm without resetting either namespace",
    assertion: "migration must preserve the other namespace head",
    expected: /migration must preserve the other namespace head: expected undefined to be 1\b/,
  },
  "header-tamper": {
    file: "motive-browser/src/BrowserRuntime.ts",
    needle: "opts?.primaryKeyHeader !== undefined && opts.primaryKeyHeader !== expected",
    replacement: "false",
    suite: "BrowserEngine",
    test: "refuses only the send that has a conflicting keyed header",
    assertion: "expect(msg.ok).toBe(false)",
    expected: /expected true to be false/,
  },
  "qualified-address-hashing": {
    file: "motive-browser/src/WireContract.ts",
    needle: "JSON.stringify([address, key])",
    replacement: 'JSON.stringify([address.split("/").at(-1), key])',
    suite: "BrowserClient",
    test: "qualified component keys stay distinct and raw event identities never invent a header",
    assertion: "new Set(headers).size",
    expected: /expected 1 to be 2\b/,
  },
  "raw-event-primary-key": {
    file: "motive-browser/src/BrowserStatechartClient.ts",
    needle: "let messageId = options?.messageId ?? key",
    replacement: "let messageId = options?.messageId",
    suite: "Integration",
    test: "connects two tabs through BrowserStatechartClient -> runResident -> BrowserStatechartEngine -> IndexedDbStorage across generation succession",
    assertion: "replayRaw.position.seq",
    expected: /expected 4 to be 3\b/,
  },
  "keyed-send-retry": {
    file: "motive-browser/src/BrowserStatechartClient.ts",
    needle: "if (op.messageId !== undefined) return",
    replacement: "",
    suite: "BrowserClient",
    test: "keyed loss recovers the frozen command and original receipt",
    assertion: "keyed sends must survive worker loss",
    expected: /keyed sends must survive worker loss: expected 'Failure' to be 'Success'/,
  },
  "changes-cursor-gap": {
    file: "motive-browser/src/BrowserStatechartClient.ts",
    needle: "cursor.seq !== after.seq + 1",
    replacement: "cursor.seq <= after.seq",
    suite: "BrowserClient",
    test: "resumes changes strictly after delivery and rejects a 7 to 9 jump",
    assertion: "non-contiguous successor cursor must fail",
    expected: /non-contiguous successor cursor must fail: expected 'Success' to be 'Failure'/,
  },
}

const original = join(root, "../..")
const dir = realpathSync(fresh("browser-falsify"))
assert(!dir.startsWith(realpathSync(original) + sep), "Keep the copy outside the repository")
const cwd = join(dir, "workspace")
const reports = directory(resolve(process.env.ARTIFACTS ?? join(dir, "falsification")))
cpSync(original, cwd, {
  recursive: true,
  filter: (path) =>
    ![".git", ".jj", ".local", "dist", "node_modules", "notes", "probes", "verification"].includes(
      basename(path),
    ),
})
execute(cwd, ["pnpm", "install", "--frozen-lockfile", "--offline"], join(dir, "install.log"))

// Keep both message kinds visible in the header assertion. Chai normally
// abbreviates the objects before the JSON reporter sees the failure.
const config = join(dir, "vitest.config.mjs")
write(
  config,
  `import config from "./workspace/vitest.config.ts"
export default { ...config, test: { ...config.test, chaiConfig: { truncateThreshold: 0 } } }
`,
)

const results = []
for (const [name, fault] of Object.entries(cases)) {
  const { file, needle, replacement, suite, test, assertion, expected } = fault
  const path = join(cwd, "packages", file)
  const workspace = join(original, "packages", file)
  assert.equal(realpathSync(path), path)
  const source = read(path)
  assert.equal(source.split(needle).length, 2, name + " must match exactly once")
  const sha256: Record<string, string> = { control: hash(path) }
  assert.equal(hash(workspace), sha256.control)

  function run(stage: string) {
    const prefix = join(reports, name + "-" + stage)
    const planted = stage === "mutant"
    const suitePath = "packages/motive-browser/test/" + suite + ".test.ts"
    const { status } = execute(
      cwd,
      [
        "pnpm",
        "exec",
        "vitest",
        "run",
        suitePath,
        "--config",
        config,
        "-t",
        "^" + test + "$",
        "--reporter=json",
        "--outputFile=" + prefix + ".json",
      ],
      prefix + ".log",
      { failing: planted },
    )
    const report: import("../../motive/scripts/compiler.ts").TestReport = JSON.parse(read(prefix + ".json"))
    assert.equal(status, planted ? 1 : 0, name + " " + stage)
    assert.equal(report.testResults.length, 1)
    const [result] = report.testResults
    assert(result)
    assert.equal(result.name, join(cwd, suitePath))
    assert.equal(result.message, "")
    const active = result.assertionResults.filter((r) => r.status === "passed" || r.status === "failed")
    assert.equal(active.length, 1, name + " must run one test")
    const [hit] = active
    assert(hit)
    assert.equal(hit.fullName, test)
    assert.equal(hit.status, planted ? "failed" : "passed")
    assert.equal(report.numPassedTests, planted ? 0 : 1)
    assert.equal(report.numFailedTests, planted ? 1 : 0)
    assert.equal(hit.failureMessages.length, planted ? 1 : 0)
    if (!planted) return { status }
    const [failure] = hit.failureMessages
    assert(failure)
    const observedFailure = failure.split(/\n\s+at /, 1)[0]!.trim()
    assert.match(observedFailure, /^AssertionError:/)
    assert.match(observedFailure, expected)
    // The integration test also checks sequence 3 later on. Verify the
    // assertion in the stack without pinning the test to a line number.
    const line = Number.parseInt(failure.split(result.name + ":")[1]!, 10)
    assert(read(result.name).split("\n")[line - 1]?.includes(assertion), failure)
    return { status, observedFailure }
  }

  const before = run("control")
  let planted, after
  try {
    write(path, source.replace(needle, replacement))
    sha256.mutant = hash(path)
    assert.notEqual(sha256.mutant, sha256.control)
    planted = run("mutant")
  } finally {
    write(path, source)
    sha256.restored = hash(path)
    sha256.workspace = hash(workspace)
    assert.equal(sha256.restored, sha256.control)
    assert.equal(sha256.workspace, sha256.control)
    after = run("restored")
  }
  results.push({
    name,
    file,
    suite,
    test,
    expected: expected.source,
    observedFailure: planted.observedFailure,
    exit: { before: before.status, planted: planted.status, after: after.status },
    sha256,
    restoredExact: true,
  })
  console.log(name, planted.observedFailure)
}
json(join(reports, "results.json"), results)
