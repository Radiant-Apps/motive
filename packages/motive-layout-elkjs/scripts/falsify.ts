import assert from "node:assert/strict"
import { cpSync, realpathSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"

const cases = {
  "missing-reentry-loop": {
    file: "internal/translate.ts",
    needle: 'addEdge(containers.get(owner)?.parentId, "reentry", first, first.sourcePortId, reentry, true)',
    replacement: "",
    suite: "ElkIntegration",
    test: "routes nested and root reentry through one outside loop and a connected continuation",
    assertion: "route.sections.map((section) => section.terminal)",
    expected: /expected \[ true \] to deeply equal \[ false, true \]/,
  },
  "right-on-tie": {
    file: "internal/selection.ts",
    needle: 'left.result.candidate === "down"',
    replacement: 'left.result.candidate === "right"',
    suite: "Selection",
    test: "direction tournament > favors down on a tie regardless of input order or sub-tolerance fit noise",
    assertion: "chooseCandidate(base, pair).decision",
    expected:
      /direction: 'right', tier: 'downTieBreak'.*deeply equal.*direction: 'down', tier: 'downTieBreak'/,
  },
  "unchecked-request": {
    file: "LayoutElkjs.ts",
    needle: "Schema.decodeUnknownEffect(Layout.LayoutRequest)",
    replacement: "(request: Layout.LayoutRequest) => Effect.succeed(request)",
    suite: "FailureMapping",
    test: "validates class fields recursively and retains the request generation on schema rejection",
    assertion: 'expect(error._tag).toBe("InvalidLayoutInput")',
    expected: /expected 'LayoutFailed' to be 'InvalidLayoutInput'/,
  },
  "admit-after-disposal": {
    file: "LayoutElkjs.ts",
    needle: "disposed = true",
    replacement: "",
    suite: "FailureMapping",
    test: "shares explicit disposal across concurrent callers and refuses later work",
    assertion: 'expect(failure._tag).toBe("LayoutUnavailable")',
    expected: /expected 'LayoutFailed' to be 'LayoutUnavailable'/,
  },
  "admit-escaped-child": {
    file: "internal/selection.ts",
    needle: " || containmentFailures > 0",
    replacement: "",
    suite: "Selection",
    test: "admission boundaries > rejects escaped or missing children and permits contact with the parent boundary",
    assertion: "decision({ nodes: nodes(80, 80)",
    expected: /direction: 'down', tier: 'materialFit'.*deeply equal.*direction: 'right', tier: 'admission'/,
  },
  "admit-colliding-labels": {
    file: "internal/selection.ts",
    needle: " || labelCollisions > 0",
    replacement: "",
    suite: "Selection",
    test: "admission boundaries > counts overlapping labels but allows touching and sub-epsilon overlap",
    assertion: "decision({ labels: labels(10)",
    expected: /direction: 'right', tier: 'materialFit'.*deeply equal.*direction: 'down', tier: 'admission'/,
  },
  "no-worker-deadline": {
    file: "LayoutElkjs.ts",
    needle: /\.pipe\(\s*Effect\.timeoutOrElse\(\{.*?\}\),\s*\)/s,
    replacement: "",
    suite: "FailureMapping",
    test: "times out at exactly 30,000ms by default or at the configured deadline on TestClock",
    assertion: "layout must settle at the deadline",
    expected: /layout must settle at the deadline: expected undefined to be defined/,
  },
}

const original = join(root, "../..")
const repository = original
const dir = realpathSync(fresh("layout-elkjs-falsify"))
assert(!dir.startsWith(realpathSync(repository) + sep), "Keep the copy outside the repository")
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

// Show both the direction and the tier in the JSON assertion message.
const config = join(dir, "vitest.config.mjs")
write(
  config,
  `import config from "./workspace/vitest.config.ts"
export default { ...config, test: { ...config.test, chaiConfig: { truncateThreshold: 0 } } }
`,
)

const results = []
for (const [name, fault] of Object.entries(cases)) {
  const { needle, replacement, suite, test, assertion, expected } = fault
  const file = join("motive-layout-elkjs/src", fault.file)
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
    const suitePath = "packages/motive-layout-elkjs/test/" + suite + ".test.ts"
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
    assert.equal([...hit.ancestorTitles, hit.title].join(" > "), test)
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
    // A second assertion in the same test can have an identical diagnostic.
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
    assertion,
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
console.log(results.length, "mutants rejected at the intended assertions and restored byte for byte")
