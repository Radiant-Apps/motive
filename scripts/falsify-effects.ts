// Plant one mistake per rule in a scratch copy of the workspace configuration,
// and check that the checker rejects each of them and accepts their clean controls.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const base = process.env.PROOF_DIR ? resolve(process.env.PROOF_DIR) : tmpdir()
mkdirSync(base, { recursive: true })
const workspace = mkdtempSync(join(base, "motive-effect-falsify-"))
assert(!realpathSync(workspace).startsWith(realpathSync(repo) + "/"), "Use a directory outside the library")
console.log("motive-effect-falsify", workspace)
for (const file of ["package.json", "tsconfig.json", "tsconfig.base.json", ".oxlintrc.json"])
  copyFileSync(join(repo, file), join(workspace, file))
symlinkSync(join(repo, "node_modules"), join(workspace, "node_modules"), "junction")

interface Run {
  readonly output: string
  readonly status: number
}
function execute(args: readonly string[], log: string, failing = false): Run {
  const [command, ...rest] = args
  assert(command)
  const task = spawnSync(command, rest, {
    cwd: workspace,
    encoding: "utf8",
    timeout: 240_000,
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: "1" },
  })
  if (task.error) throw task.error
  const output = task.stdout + task.stderr
  writeFileSync(join(workspace, log), output)
  assert(task.signal === null && task.status !== null, `${log} ended with ${task.signal}`)
  if (!failing && task.status !== 0)
    throw new Error(`${log} exited ${task.status}\n${output.slice(0, 3500)}`)
  return { output, status: task.status }
}

/** Write each probe under `packages/motive/<folder>`, outside the real sources, so
 * that a narrower override cannot satisfy a repository-wide rule. */
function plant(probes: Readonly<Record<string, readonly [folder: string, source: string]>>) {
  const files = new Map<string, string>()
  for (const [rule, [folder, source]] of Object.entries(probes)) {
    const dir = join(workspace, "packages/motive", folder)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, rule + ".ts")
    writeFileSync(file, source)
    files.set(rule, file)
  }
  return files
}
const clean = (files: ReadonlyMap<string, string>) => {
  for (const file of files.values()) writeFileSync(file, "export const value = 1\n")
}

/** Inside a generator, so the rules for Effect code apply. */
const inEffect = (body: string, imports = "Effect") => `import { ${imports} } from "effect"
export const value = Effect.gen(function* () {
  yield* Effect.void
${body}
})
`
// effect-tsgo diagnostics configured in tsconfig.json.
const language = plant({
  globalRandom: ["test", "export const value = Math.random()\n"],
  globalRandomInEffect: ["test", inEffect("  return { result: Math.random() }")],
  globalTimersInEffect: ["test", inEffect("  return { result: setTimeout(() => {}, 1) }")],
  globalConsoleInEffect: ["src", inEffect("  return { result: console.log(1) }")],
  globalDateInEffect: ["src", inEffect("  return { result: Date.now() }")],
  promiseAllInEffect: [
    "src",
    inEffect("  return { result: Promise.all([1, 2].map((n) => Promise.resolve(n))) }"),
  ],
  promiseRaceInEffect: [
    "src",
    inEffect("  return { result: Promise.race([1, 2].map((n) => Promise.resolve(n))) }"),
  ],
  effectFnOpportunity: [
    "src",
    `import { Effect } from "effect"
export const value = (n: number) =>
  Effect.gen(function* () {
    yield* Effect.void
    return n
  }).pipe(Effect.withSpan("value"))
`,
  ],
  floatingEffect: ["src", inEffect('  Effect.log("lost")\n  return { result: 1 }')],
  returnEffectInGen: ["src", inEffect("  return Effect.succeed(1)")],
  runEffectInsideEffect: ["src", inEffect('  return { result: Effect.runSync(Effect.log("nested")) }')],
  tryCatchInEffectGen: [
    "src",
    inEffect("  try {\n    return { result: Number('1') }\n  } catch {\n    return { result: 0 }\n  }"),
  ],
  unsafeEffectTypeAssertion: [
    "src",
    `import type { Effect } from "effect"
declare const failing: Effect.Effect<number, "Boom">
export const value = failing as Effect.Effect<number>
`,
  ],
})
const tsgo = [join(workspace, "node_modules/.bin/effect-tsgo"), "tsc", "-p", "tsconfig.json"]
const typecheck = [...tsgo, "--pretty", "false", "--skipLibCheck"]
const mutant = execute(typecheck, "mutant.log", true)
assert.notEqual(mutant.status, 0, "The checker accepted all planted mistakes")
const errors = mutant.output.trim().split(/\r?\n/)
for (const [rule] of language)
  assert(
    errors.some(
      (line) =>
        line.includes(rule + ".ts(") && line.includes("error TS") && line.endsWith(`effect(${rule})`),
    ),
    `Missing ${rule}\n${mutant.output}`,
  )
assert.equal(errors.length, language.size, mutant.output)
clean(language)
execute(typecheck, "control.log")
console.log("effect-tsgo rejected each planted mistake and accepted the control", [...language.keys()])

// Oxlint rules from .oxlintrc.json. Production code bounds its queues; tests may not.
const unbounded = `import { Effect, Queue } from "effect"
export const value = Effect.map(Queue.unbounded<number>(), Queue.sizeUnsafe)
`
const lint = plant({
  "no-restricted-properties": ["src", unbounded],
  "no-restricted-properties.pubsub": [
    "src",
    `import { PubSub } from "effect"
export const value = PubSub.unbounded<number>()
`,
  ],
  "no-restricted-imports": [
    "src",
    `import { unbounded } from "effect/Queue"
export const value = unbounded<number>()
`,
  ],
  "no-floating-promises": ["test", "export function value() {\n  Promise.resolve(1)\n}\n"],
})
const allowed = plant({ unboundedInTest: ["test", unbounded] })
const oxlint = [
  join(workspace, "node_modules/.bin/oxlint"),
  "--type-aware",
  "--deny-warnings",
  "--format",
  "unix",
  "packages",
]
const found = execute(oxlint, "lint-mutant.log", true)
assert.notEqual(found.status, 0, "Oxlint accepted all planted mistakes")
const reports = found.output
  .trim()
  .split(/\r?\n/)
  .filter((line) => /:\d+:\d+: /.test(line))
for (const [probe, file] of lint) {
  const [rule] = probe.split(".")
  assert(
    reports.some((line) => line.startsWith(relative(workspace, file) + ":") && line.includes(`(${rule})`)),
    `Missing ${probe}\n${found.output}`,
  )
}
assert.equal(reports.length, lint.size, found.output)
clean(lint)
clean(allowed)
execute(oxlint, "lint-control.log")
console.log("Oxlint rejected each planted mistake and accepted the control", [...lint.keys()])
