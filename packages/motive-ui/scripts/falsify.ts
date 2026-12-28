import assert from "node:assert/strict"
import { cpSync, realpathSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"

const cases = {
  "public-events": {
    file: "ReadModel",
    needle: " || !exposed.has(tag)",
    replacement: "",
    group: "Historical joins",
    test: "lists only public event selectors without private, defect or member channels",
    assertion: "expect(ReadModel.projectAcceptedEvents(model, selection.configuration)",
    expected: /expected .*PrivateVerified.*to deeply equal .*BeginDiary/s,
  },
  "missing-winner": {
    file: "ReadModel",
    needle: "if (!edge || !outcome || contradictsTag(edge, branch, step.event)) return false",
    replacement: "if (!outcome) continue",
    group: "Historical joins",
    test: "names no transition for a missing winner wherever a step is joined",
    assertion: "expect(ReadModel.projectSelectedMacrostep(stale, model)).toMatchObject({",
    expected: /expected .*Success.*to match object .*matchesChart: false/s,
  },
  "diagram-identity": {
    file: "DiagramModel",
    needle: "selected.identity.chartName !== index.chartName",
    replacement: "!selected.identity.chartName || !index.chartName",
    group: "DiagramModel",
    test: "fails on duplicate authority and a selected step for another chart",
    assertion: "expect(mixedResult).toMatchObject({",
    expected: /expected .*Success.*to match object .*DiagramIdentityMismatch.*OtherGeometry/s,
  },
  "empty-membership": {
    file: "ReadModel",
    needle: "  return families\n",
    replacement: "  return families.filter(({ keys }) => keys.length > 0)\n",
    group: "Witness diary",
    test: "shows the original command, action phases, data changes and mounted empty family",
    assertion: "expect(views.now.mountedFamilies).toMatchObject([",
    expected: /expected \[\] to match object .*Active\.Right\.Armed\.Extras/s,
  },
  "pending-cursor": {
    file: "WorkbenchChart",
    needle: "request(target.pendingSeq - 1)",
    replacement: "request(target.selectedSeq - 1)",
    group: "",
    test: "counts a second Previous from the pending row and interrupts the first reader",
    assertion: "expect(second.pendingSeq).toBe(10)",
    expected: /expected 11 to be 10\b/,
  },
  "empty-position": {
    file: "ReadModel",
    needle: "position &&\n    /^(0|[1-9][0-9]*)$/.test(position) &&",
    replacement: "position !== undefined &&",
    group: "Activation and head coherence",
    test: "accepts zero as a real position but never coerces a missing or non-integer position",
    assertion: "expect(ReadModel.timerOccurrenceFromKey(key)).toBeUndefined()",
    expected: /expected 'Tick' to be undefined/,
  },
  "deposed-reconnect": {
    file: "WorkbenchChart",
    needle: 'class OwnerDeposed extends State.Atomic<OwnerDeposed>()("OwnerDeposed") {}',
    replacement:
      'class OwnerDeposed extends State.Atomic<OwnerDeposed>()("OwnerDeposed") { static rules = rules(this, ({ on }) => [on(Fact.ReconnectCompleted, CatchingUp)]) }',
    group: "",
    test: "deposition cancels outstanding work and refuses every navigation command for good",
    assertion: 'expect(refused.trace.at(-1)?.outcome).toBe("Unhandled")',
    expected: /expected 'Step' to be 'Unhandled'/,
  },
  "spent-cadence": {
    file: "WorkbenchChart",
    needle: "on(CatchUp.Done, PlaybackWaiting).reenter()",
    replacement: "on(CatchUp.Done)",
    group: "",
    test: "rearms a spent offline cadence but never restarts playback paused during disconnect",
    assertion: "expect((yield* client.snapshot).timers).toHaveLength(1)",
    expected: /expected \[\] to have a length of 1 but got \+?0/,
  },
}

const original = join(root, "../..")
const dir = realpathSync(fresh("ui-falsify"))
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

// Include the leaked tag and the typed failures in the assertion evidence.
const config = join(dir, "vitest.config.mjs")
write(
  config,
  `import config from "./workspace/vitest.config.ts"
export default { ...config, test: { ...config.test, chaiConfig: { truncateThreshold: 0 } } }
`,
)

const results = []
for (const [name, fault] of Object.entries(cases)) {
  const { file: suite, needle, replacement, group, test, assertion, expected } = fault
  const file = "motive-ui/src/" + suite + ".ts"
  const fullName = group ? group + " " + test : test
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
    const suitePath = "packages/motive-ui/test/" + suite + ".test.ts"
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
        test + "$",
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
    assert.equal(hit.fullName, fullName)
    assert.equal(hit.title, test)
    assert.deepEqual(hit.ancestorTitles, group ? [group] : [])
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
    // Pin the assertion in the failing stack without hardcoding line numbers.
    const line = Number.parseInt(failure.split(result.name + ":")[1]!, 10)
    assert(read(result.name).split("\n")[line - 1]?.includes(assertion), failure)
    return { status, observedFailure, line }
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
    group,
    assertion,
    line: planted.line,
    file,
    suite,
    test,
    expected: expected.source,
    observedFailure: planted.observedFailure,
    exit: { before: before.status, planted: planted.status, after: after.status },
    sha256,
    restoredExact: true,
  })
  assert(planted.observedFailure)
  console.log(name, planted.observedFailure.slice(0, 160))
}
json(join(reports, "results.json"), results)
