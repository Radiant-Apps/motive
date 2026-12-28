import assert from "node:assert/strict"
import { cpSync } from "node:fs"
import { basename, join } from "node:path"
import { execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"

// Mutate an isolated copy. Neither an import failure nor a timeout counts
// as a detection. The named test must fail for the predicted reason.
const cases: [string, string, string, string, string, string, RegExp][] = [
  [
    "previous success",
    "Render",
    "return cases.failure(result.cause)",
    'return result.previousSuccess._tag==="Some" ? render(result.previousSuccess.value,cases) : cases.failure(result.cause)',
    "Ticket",
    "hides a previous success",
    /private.*Denied/,
  ],
  [
    "one stream per selection",
    "Client",
    "changes.set(client, atom)",
    "changes.delete(client)",
    "Graph",
    "shares nine independent selections",
    /expected 9 to be 1/,
  ],
  [
    "business key",
    "Client",
    "prior : fromClient(current))",
    "prior : Object.assign(fromClient(current),{key}))",
    "Graph",
    "keys a replaced N-001",
    /expected .*N-001.* to be/,
  ],
  [
    "history restore",
    "ChartUI",
    "restore: false,",
    "restore: undefined,",
    "Ticket",
    "mounts an in-memory ticket",
    /expected undefined to be false/,
  ],
  [
    "stale frame",
    "Remote",
    "if (frame.position.seq < min) return Effect.succeed(false)",
    "",
    "Remote",
    "keeps the greatest position",
    /REGRESSION.*CURRENT/,
  ],
  [
    "cold hydration",
    "Remote",
    'if (result._tag === "Some") remember(result.value.position)',
    "",
    "Hydration",
    "adopts the server button",
    /expected undefined to be 2/,
  ],
]
const dir = fresh("ui-falsification")
const workspace = join(root, "../..")
const copy = join(dir, "workspace")
const ui = "packages/motive-ui-effect"
cpSync(workspace, copy, {
  recursive: true,
  filter: (file) =>
    ![".git", ".jj", "node_modules", ".local", "dist", "notes", "probes", "verification"].includes(
      basename(file),
    ),
})
execute(copy, ["pnpm", "install", "--frozen-lockfile", "--offline"], join(dir, "install.log"))
const run = (stage: string, name?: string, test?: string) => {
  const file = join(dir, stage + ".json")
  const args = [
    "pnpm",
    "exec",
    "vitest",
    "run",
    ui + "/test" + (name ? "/" + name + ".test.ts" : ""),
    "--maxWorkers=4",
    "--reporter=json",
    "--outputFile=" + file,
  ]
  if (test) args.push("-t", test)
  const { status } = execute(copy, args, join(dir, stage + ".log"), { failing: Boolean(test) })
  const report: import("../../motive/scripts/compiler.ts").TestReport = JSON.parse(read(file))
  if (!test) {
    assert.equal(status, 0)
    assert(report.numPassedTests > 0)
    assert.equal(report.numFailedTests, 0)
    return report.numPassedTests
  }
  assert.equal(status, 1)
  const failed = report.testResults.flatMap((suite) =>
    suite.assertionResults.filter((item) => item.status === "failed"),
  )
  assert.equal(failed.length, 1)
  const [hit] = failed
  assert(hit)
  assert(hit.fullName.includes(test))
  return hit.failureMessages.join("\n")
}
const before = run("before")
const results = []
for (const [name, module, needle, change, file, test, reason] of cases) {
  const path = join(copy, ui, "src", module + ".ts")
  const source = read(path)
  const original = hash(path)
  assert.equal(source.split(needle).length, 2, "Mutation must be unique: " + name)
  try {
    write(path, source.replace(needle, change))
    assert.notEqual(hash(path), original)
    const failure = run("mutant-" + results.length, file, test)
    assert(typeof failure === "string")
    assert.match(failure, reason)
    console.log("Detected", name, "in", test)
    results.push({ name, test, original, mutant: hash(path), failure: failure.split("\n")[0] })
  } finally {
    write(path, source)
    assert.equal(hash(path), original)
    assert.equal(hash(join(workspace, ui, "src", module + ".ts")), original)
  }
}
const after = run("after")
assert.equal(before, after)
console.log(before, "clean tests before and after", results.length, "detected mutations")
json(join(process.env.ARTIFACTS ?? dir, "mutations.json"), { before, results, after })
