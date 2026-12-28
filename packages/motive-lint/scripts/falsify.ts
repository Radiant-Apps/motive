import assert from "node:assert/strict"
import { cpSync } from "node:fs"
import { basename, join } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"

const cases = {
  "cs6-rules": {
    file: "style.ts",
    pattern: /const declarationStatics = new Set\(\["states", "rules", "default"\]\)/,
    replacement: 'const declarationStatics = new Set(["states", "default"])',
    test: "removes static readonly rules with exact Unicode offsets",
    expected: "CS6 missed static readonly rules",
  },
  "cs1-late-event": {
    file: "style.ts",
    pattern: /for \(const entry of misplaced\) explain\("CS1", entry\)/,
    replacement: 'for (const entry of misplaced) explain(entry.kind === "alphabet" ? "CS2" : "CS1", entry)',
    test: "pins a late event to CS1 and keeps its documentation through the reorder",
    expected: "late event lost CS1",
  },
  "cs4-expect-error": {
    file: "style.ts",
    pattern: /witnesses\.has\(line\)/,
    replacement: "false",
    test: "honors an immediate @ts-expect-error witness during a rename",
    expected: "witness was renamed",
  },
  "forward-contract": {
    file: "style.ts",
    pattern: /  "Statechart\.contract",\n/,
    replacement: "",
    test: "moves Statechart.contract ahead of the root and closes it only after the children",
    expected: "contract or closure misplaced",
  },
  "api-authority": {
    file: "fix.ts",
    pattern: /if \(api && authority\.publicApi !== "change"\)/,
    replacement: 'if (api && kind !== "state" && authority.publicApi !== "change")',
    test: "refuses an exported state without API authority",
    expected: "exported class changed without API authority",
  },
  "identity-authority": {
    file: "fix.ts",
    pattern: /if \(tag && authority\.durableIdentity !== "change"\)/,
    replacement: "if (false)",
    test: "preserves literal quotes and reports tag-only migrations without renaming an exported class",
    expected: "tag changed without identity authority",
  },
  "cli-usage-exit": {
    file: "cli.ts",
    pattern: /if \(!fix && \(allowApiChanges \|\| allowIdentityChanges\)\)/,
    replacement: "if (false)",
    test: "requires --fix for --allow-api-changes",
    expected: "the flag without --fix must exit 2",
  },
}

const dir = fresh("motive-lint-falsify")
const reports = directory(join(process.env.ARTIFACTS ?? dir, "motive-lint-falsification"))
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
for (const [name, { file, pattern, replacement, test, expected }] of Object.entries(cases)) {
  const relative = join("packages/motive-lint/src", file)
  const path = join(cwd, relative)
  const source = read(path)
  const control = hash(path)
  assert.equal(hash(join(original, relative)), control)
  assert.equal(source.match(new RegExp(pattern, "g"))?.length, 1, name + " must match exactly once")

  function run(stage: string) {
    const prefix = join(reports, name + "-" + stage)
    const cli = file === "cli.ts"
    // The CLI suite executes dist. Rebuild all three variants so stale JS cannot satisfy a control.
    if (cli)
      execute(cwd, ["pnpm", "--filter", "@radiantops/motive-lint", "run", "build"], prefix + "-build.log")
    const result = execute(
      cwd,
      [
        "pnpm",
        "exec",
        "vitest",
        "run",
        "packages/motive-lint/test/" + (cli ? "cli" : "fix") + ".test.ts",
        "-t",
        "^" + test.replaceAll(".", "\\.") + "$",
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
    assert.equal(active[0]!.fullName, test)
    if (stage === "mutant") {
      assert.notEqual(result.status, 0, name + " survived")
      assert.equal(report.numFailedTests, 1)
      const messages = active[0]!.failureMessages.join("\n")
      assert(messages.includes(expected), messages)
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
    assert.equal(hash(path), mutant)
  } finally {
    write(path, source)
    assert.equal(hash(path), control)
    assert.equal(hash(join(original, relative)), control)
  }
  const after = run("restored")
  assert.equal(hash(path), control)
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
