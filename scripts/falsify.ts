import assert from "node:assert/strict"
import { cpSync, realpathSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import {
  type TestReport,
  directory,
  execute,
  fresh,
  hash,
  json,
  read,
  root,
  write,
} from "../packages/motive/scripts/compiler.ts"

const original = realpathSync(join(root, "../.."))

interface Fault {
  file: string
  needle: string | RegExp
  replacement: string
  suite: string
  test: string
  expected: string | RegExp
  assertion?: string
  rebuild?: boolean
}
type Workspace = ReturnType<typeof workspace>

/** One clean installation per package or shard. No test process survives an edit. */
export function workspace(pkg: string, { expandAssertions = false } = {}) {
  const dir = realpathSync(fresh(pkg + "-falsify"))
  assert(!dir.startsWith(original + sep), "Plant defects outside the workspace")
  const cwd = join(dir, "workspace")
  const reports = directory(resolve(process.env.ARTIFACTS ?? dir, pkg + "-falsification"))
  cpSync(original, cwd, {
    recursive: true,
    filter: (path) =>
      ![".git", ".jj", ".local", "dist", "dist-site", "node_modules", "verification"].includes(
        basename(path),
      ),
  })
  execute(cwd, ["pnpm", "install", "--frozen-lockfile", "--offline"], join(dir, "install.log"))
  // Only the layout and browser probes need unabridged Chai diffs. Inspecting
  // a whole deployment plan can coerce an unresolved Alchemy Output.
  const config = join(expandAssertions ? dir : cwd, "vitest.config.ts")
  if (expandAssertions)
    write(
      config,
      `import config from "./workspace/vitest.config.ts"
export default { ...config, test: { ...config.test, chaiConfig: { truncateThreshold: 0 } } }
`,
    )
  return { pkg, cwd, dir, reports, config }
}

// Vitest filters nested titles with " > ", but its JSON reporter joins them
// with spaces. Check each component and the file, even for clean batches.
function run(
  { cwd, reports, config, pkg }: Workspace,
  cases: readonly (Fault & { name: string })[],
  stage: "control" | "mutant" | "restored",
  all = false,
) {
  const planted = stage === "mutant"
  const first = cases[0]
  assert(first)
  if (planted) assert.equal(cases.length, 1)
  const prefix = join(reports, planted ? first.name + "-mutant" : stage)
  const files = new Set(cases.map(({ suite }) => suite))
  const titles = new Set(cases.map(({ test }) => test))
  const pattern = "^(?:" + [...titles].map((title) => RegExp.escape(title)).join("|") + ")$"
  const { status } = execute(
    cwd,
    [
      "pnpm",
      "exec",
      "vitest",
      "run",
      ...(all ? ["packages/" + pkg + "/test"] : [...files, "-t", pattern]),
      "--maxWorkers=4",
      "--config",
      config,
      "--reporter=json",
      "--outputFile=" + prefix + ".json",
    ],
    prefix + ".log",
    { failing: planted, env: { MOTIVE_DISPOSABLE: "0", MOTIVE_DOCKER_E2E: "0" } },
  )
  const report: TestReport = JSON.parse(read(prefix + ".json"))
  assert.equal(status, Number(planted), prefix)
  assert.equal(report.numFailedTests, Number(planted))
  assert.equal(report.numFailedTestSuites, planted ? first.test.split(" > ").length : 0)
  const expected = new Set(cases.map(({ suite, test }) => join(cwd, suite) + ":" + test))
  const active = []
  let observedFailure: string | undefined
  for (const suite of report.testResults) {
    assert.equal(suite.message, "")
    for (const hit of suite.assertionResults) {
      if (hit.status !== "passed" && hit.status !== "failed") continue
      const title = [...hit.ancestorTitles, hit.title]
      const key = suite.name + ":" + title.join(" > ")
      assert.equal(hit.fullName, title.join(" "))
      assert.equal(hit.status, planted ? "failed" : "passed")
      assert.equal(hit.failureMessages.length, Number(planted))
      assert(expected.delete(key) || all, "Unexpected test " + key)
      active.push(key)
      if (planted) observedFailure = checkFailure(first, suite.name, hit.failureMessages[0]!)
    }
  }
  assert.deepEqual([...expected], [], "Missing tests in " + stage)
  assert.equal(report.numPassedTests, planted ? 0 : active.length)
  return { tests: active.sort(), observedFailure }
}

function checkFailure(probe: Fault, file: string, failure: string) {
  const observed = failure.split(/\n\s+at /, 1)[0]!.trim()
  if (typeof probe.expected === "string") {
    // Match the exact custom assertion or typed defect without Vitest's diff.
    if (probe.expected.startsWith("AssertionError: ")) {
      assert(observed === probe.expected || observed.startsWith(probe.expected + ": "), observed)
    } else {
      assert.equal(observed.split(/\r?\n/, 1)[0], probe.expected, observed)
    }
  } else {
    assert.match(observed, /^AssertionError:/)
    assert.match(observed, probe.expected)
  }
  if (probe.assertion) {
    // Some browser and layout checks have identical diagnostics in the same test.
    const line = Number.parseInt(failure.split(file + ":")[1]!, 10)
    assert(read(file).split("\n")[line - 1]?.includes(probe.assertion), failure)
  }
  return observed
}

export function falsify(
  work: Workspace,
  cases: Record<string, Fault>,
  { build, all = false }: { build?: readonly string[]; all?: boolean } = {},
) {
  const { cwd, pkg, reports } = work
  const probes = Object.entries(cases).map(([name, probe]) => ({
    ...probe,
    name,
    file: join("packages", pkg, "src", probe.file),
    suite: join("packages", pkg, "test", probe.suite + ".test.ts"),
  }))
  assert(probes.length > 0)
  if (build) execute(cwd, [...build, "--force"], join(reports, "build.log"))
  const before = run(work, probes, "control", all).tests
  const results = []
  for (const probe of probes) {
    const { name, file, test, needle, replacement, rebuild } = probe
    const path = join(cwd, file)
    assert.equal(realpathSync(path), path)
    const source = read(path)
    const control = hash(path)
    assert.equal(hash(join(original, file)), control)
    const matches =
      typeof needle === "string"
        ? source.split(needle).length - 1
        : source.match(new RegExp(needle, needle.flags + "g"))?.length
    assert.equal(matches, 1, name + " must match exactly once")
    // The CLI and fresh-process deployment tests import emitted JavaScript.
    const emitted = join(cwd, file.replace("/src/", "/dist/").replace(/\.ts$/, ".js"))
    const cleanJs = rebuild && hash(emitted)
    let mutant, observedFailure
    try {
      write(path, source.replace(needle, replacement))
      mutant = hash(path)
      assert.notEqual(mutant, control)
      if (rebuild) {
        assert(build)
        execute(cwd, build, join(reports, name + "-mutant-build.log"))
        assert.notEqual(hash(emitted), cleanJs)
      }
      observedFailure = run(work, [probe], "mutant").observedFailure
      assert(observedFailure)
      assert.equal(hash(path), mutant)
    } finally {
      write(path, source)
      assert.equal(hash(path), control)
      assert.equal(hash(join(original, file)), control)
      if (rebuild) {
        assert(build)
        execute(cwd, build, join(reports, name + "-restored-build.log"))
        assert.equal(hash(emitted), cleanJs)
      }
    }
    results.push({
      name,
      file,
      test,
      suite: probe.suite,
      expected: typeof probe.expected === "string" ? probe.expected : probe.expected.source,
      observedFailure,
      sha256: { control, mutant, restored: hash(path) },
    })
    console.log(name, "failed as intended and restored byte for byte")
  }
  assert.deepEqual(run(work, probes, "restored", all).tests, before)
  console.log(before.length, "clean tests before and after", probes.length, "mutants")
  json(join(reports, "results.json"), results)
  return results
}
