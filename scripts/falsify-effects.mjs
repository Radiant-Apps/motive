import assert from "node:assert/strict"
import { copyFileSync, symlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { compiler, directory, execute, fresh, root, write } from "../packages/motive/scripts/compiler.mjs"

const workspace = fresh("motive-effect-falsify")
const repo = resolve(root, "../..")
for (const file of ["package.json", "tsconfig.json", "tsconfig.base.json"]) {
  copyFileSync(join(repo, file), join(workspace, file))
}
symlinkSync(join(repo, "node_modules"), join(workspace, "node_modules"), "junction")

// Put the repository-wide probes outside src so a narrower override cannot satisfy them.
const probes = {
  test: {
    globalRandom: "Math.random()",
    globalRandomInEffect: "Math.random()",
    globalTimersInEffect: "setTimeout(() => {}, 1)",
  },
  src: {
    globalConsoleInEffect: "console.log(1)",
    globalDateInEffect: "Date.now()",
    promiseAllInEffect: "Promise.all([1, 2].map(n => Promise.resolve(n)))",
    promiseRaceInEffect: "Promise.race([1, 2].map(n => Promise.resolve(n)))",
  },
}
const files = new Map()
for (const [folder, cases] of Object.entries(probes)) {
  const dir = directory(join(workspace, "packages/motive", folder))
  for (const [rule, expression] of Object.entries(cases)) {
    const file = join(dir, rule + ".ts")
    files.set(rule, file)
    write(
      file,
      rule === "globalRandom"
        ? `export const value = ${expression}\n`
        : `import { Effect } from "effect"
export const value = Effect.gen(function* () {
  yield* Effect.void
  return { result: ${expression} }
})
`,
    )
  }
}
const args = [...compiler.effect, "-p", "tsconfig.json", "--pretty", "false", "--skipLibCheck"]
const mutant = execute(workspace, args, join(workspace, "mutant.log"), { failing: true })
assert.notEqual(mutant.status, 0, "The checker accepted all planted mistakes")
const errors = mutant.output.trim().split(/\r?\n/)
for (const [rule, file] of files) {
  assert(
    errors.some(
      (line) =>
        line.includes(rule + ".ts(") && line.includes("error TS") && line.endsWith(`effect(${rule})`),
    ),
    `Missing ${rule}\n${mutant.output}`,
  )
  write(file, "export const value = 1\n")
}
assert.equal(errors.length, files.size, mutant.output)
execute(workspace, args, join(workspace, "control.log"))
console.log("Rejected each planted mistake and accepted the control", [...files.keys()])
