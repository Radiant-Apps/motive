import assert from "node:assert/strict"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  compiler,
  lanes,
  compilerVersion,
  config,
  directory,
  execute,
  fresh,
  hash,
  inspectDeclarations,
  install,
  json,
  pack,
  read,
  root,
  write,
} from "../../motive/scripts/compiler.ts"

const dir = fresh("motive-lint-consumer")
const artifacts = directory(join(process.env.ARTIFACTS ?? dir, "motive-lint-pack"))
const bins = join(root, "../../node_modules/.bin")
const cwd = join(root, "../motive-lint")
const name = "@radiantops/motive-lint"
const keys = [".", "./cli", "./config", "./fix", "./graph", "./oxlint", "./style"]
execute(cwd, ["pnpm", "pack", "--pack-destination", dir], join(artifacts, "pack.log"))
const archives = readdirSync(dir).filter((file) => file.endsWith(".tgz"))
assert.equal(archives.length, 1)
const archive = join(dir, archives[0]!)
const publint = execute(cwd, [join(bins, "publint"), "--strict", archive], join(artifacts, "publint.log"))
const attw = execute(
  cwd,
  [join(bins, "attw"), "--profile", "esm-only", archive],
  join(artifacts, "attw.log"),
)
console.log(name, "publint --strict and attw passed")

// All six projects resolve the very same tarball installation outside the workspace.
const project = directory(join(dir, "external"))
const core = pack(root, dir, "motive")
install(project, {
  name: "lint-consumer",
  version: "1.0.0",
  private: true,
  type: "module",
  dependencies: { [name]: "file:" + archive, "@radiantops/motive": "file:" + core.path, effect: "4.2.1" },
})
const installed = join(project, "node_modules", name)
const manifest = JSON.parse(read(join(installed, "package.json")))
assert.equal(manifest.name, name)
assert(!JSON.stringify(manifest).includes("workspace:"))
for (const kind of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
  assert(!Object.hasOwn(manifest[kind] ?? {}, "typescript"))
}
assert.equal(manifest.dependencies["oxc-parser"], "0.162.0")
assert.deepEqual(Object.keys(manifest.exports), keys)
const declarations = inspectDeclarations(join(installed, "dist"))
assert.deepEqual(
  Object.keys(declarations).sort(),
  ["advisories", "ast", "cli", "config", "fix", "graph", "index", "oxlint", "style"].map(
    (name) => name + ".d.ts",
  ),
)

const good = `
import * as lint from "@radiantops/motive-lint"
import { Rules, State, Statechart } from "@radiantops/motive"
import { analyzeChart, type ChartFinding } from "@radiantops/motive-lint/graph"
import * as cli from "@radiantops/motive-lint/cli"
import { application, migration, recommended, type RuleName, type RuleSeverity } from "@radiantops/motive-lint/config"
import { fixChartStyle, sourceFixAuthority, migrationFixAuthority, type ChartStyleFixAuthority, type ChartStyleFixResult } from "@radiantops/motive-lint/fix"
import plugin from "@radiantops/motive-lint/oxlint"
import { analyzeChartStyleSource, analyzeChartStyleIntents } from "@radiantops/motive-lint/style"

const options: lint.ChartAdvisories = { unconditionalSelfLoops: true }
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = Rules.of<typeof Idle>()(this, ({ always }) => [always(Idle)])
}
export const findings: readonly ChartFinding[] = analyzeChart(Statechart.make(Idle), options)
const text = 'class Idle extends State.Atomic<Idle>()("Idle") { static rules = rules(this, ({ always }) => [always(Idle)]) }'
export const sourceFindings: readonly lint.ChartDiagnostic[] = lint.analyzeChartSource("idle.ts", text, options)
if (findings[0]?._tag !== "UnconditionalSelfLoop" || sourceFindings[0]?.rule !== findings[0]._tag) throw Error("missing advisory")
export const name: RuleName = "motive/state-class-tag-identity"
export const severity: RuleSeverity | undefined = application.rules[name]
export const authority: ChartStyleFixAuthority = sourceFixAuthority
const source = 'class Old extends State.Atomic<Old>()("New") {}'
export const diagnostics = analyzeChartStyleSource("chart.ts",source)
export const fixed: ChartStyleFixResult = fixChartStyle(new Map([["chart.ts",source]]),[],authority)
export const changes: readonly lint.ChartStyleApiChange[] = fixed.apiChanges
export const manifest: readonly lint.ChartStyleIdentityChange[] = fixed.identityChanges
export const renames = analyzeChartStyleIntents("chart.ts",source).intents.renames.length
if (Object.keys(cli).length !== 0 || plugin.meta.name !== "motive" || Object.keys(plugin.rules).length !== 9 ||
  lint.fixChartStyle !== fixChartStyle || lint.sourceFixAuthority !== sourceFixAuthority ||
  lint.migrationFixAuthority !== migrationFixAuthority || recommended.rules[name] !== "error" ||
  lint.migration !== migration || lint.recommended !== recommended || severity !== "error" ||
  diagnostics[0]?.rule !== "CS4" || renames !== 1 || fixed.applied !== 1 || fixed.remaining.length ||
  fixed.files.get("chart.ts") !== 'class New extends State.Atomic<New>()("New") {}') throw Error("bad packed consumer")
`

const runtime = `
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const name = "@radiantops/motive-lint"
const esm = await import(name)
const cjs = require("@radiantops/motive-lint")
assert.equal(cjs.fixChartStyle, esm.fixChartStyle)
assert.equal(require("@radiantops/motive-lint/oxlint").default, (await import(name + "/oxlint")).default)
for (const path of ${JSON.stringify(keys)}) {
  const id = name + path.slice(1)
  const imported = await import(id)
  const required = require(id)
  for (const key of Object.keys(imported)) assert.equal(required[key], imported[key])
}
const source = 'class Old extends State.Atomic<Old>()("New") {}'
assert.equal(cjs.analyzeChartStyleSource("a.ts",source)[0].rule,"CS4")
assert.equal(cjs.fixChartStyle(new Map([["a.ts",source]])).files.get("a.ts"),source.replaceAll("Old","New"))
for (const path of ["/dist/fix.js","/src/style.ts","/internal","/package.json"]) {
  await assert.rejects(import(name + path), {code:"ERR_PACKAGE_PATH_NOT_EXPORTED"})
  assert.throws(() => require(name + path), {code:"ERR_PACKAGE_PATH_NOT_EXPORTED"})
}
`

const setup = [
  'import type { RuleName, RuleSeverity } from "@radiantops/motive-lint/config"',
  'import type { ChartStyleFixAuthority } from "@radiantops/motive-lint/fix"',
]
type Rejection = [string, string, number]
const invalid: Rejection[] = [
  ['const rule: RuleName = "motive/absent"', "rule", 2322],
  ['const level: RuleSeverity = "fatal"', "level", 2322],
  [
    'const auth: ChartStyleFixAuthority = { publicApi: "allow", durableIdentity: "preserve" }',
    "publicApi",
    2322,
  ],
  ['const incomplete: ChartStyleFixAuthority = { publicApi: "change" }', "incomplete", 2741],
  ['import("@radiantops/motive-lint/dist/fix.js")', '"@radiantops/motive-lint/dist/fix.js"', 2307],
]
const expected = invalid.map(([line, token, code], i) => [
  setup.length + i + 1,
  line.indexOf(token) + 1,
  code,
])
// Resolution and the installed command belong to the installation. Each
// compiler still has to emit and execute its own consumer below.
const parity = execute(
  project,
  ["node", "--input-type=module", "-e", runtime],
  join(artifacts, "parity.log"),
)
write(join(project, "chart.ts"), 'class Ready extends State.Atomic<Ready>()("Ready") {}\n')
const cli = execute(
  project,
  [join(project, "node_modules/.bin/motive-lint"), "chart.ts"],
  join(artifacts, "cli.log"),
)
assert.match(cli.stdout, /chart style: 1 source files checked/)

const results = []
for (const lane of lanes) {
  const version = compilerVersion(lane, dir)
  for (const mode of ["NodeNext", "bundler"]) {
    const key = lane + "-" + mode
    const consumer = directory(join(project, key))
    const log = (label: string) => join(artifacts, key + "-" + label + ".log")
    const compile = (file: string, out: string, negative: boolean) => {
      const configFile = config(consumer, mode, [file], out, negative)
      const options = JSON.parse(read(join(consumer, configFile))).compilerOptions
      assert(options.strict && options.composite && options.declaration && !options.skipLibCheck)
      assert(!options.paths && !options.types.length && !options.plugins.length)
      return execute(consumer, [...compiler[lane], "-p", configFile, "--pretty", "false"], log(out), {
        failing: negative,
      })
    }
    write(join(consumer, "index.ts"), good)
    compile("index.ts", "dist", false)
    const emitted = inspectDeclarations(join(consumer, "dist"))
    write(join(artifacts, key + ".d.ts"), read(join(consumer, "dist/index.d.ts")))
    execute(consumer, ["node", "dist/index.js"], log("esm"))
    write(join(consumer, "invalid.ts"), [...setup, ...invalid.map(([line]) => line)].join("\n") + "\n")
    const result = compile("invalid.ts", "invalid", true)
    assert.notEqual(result.status, 0)
    const rejected = result.output
      .split("\n")
      .filter((line) => line.includes("error TS"))
      .map((line) => {
        const match = /^invalid\.ts\((\d+),(\d+)\): error TS(\d+):/.exec(line)
        assert(match, line)
        return match.slice(1).map(Number)
      })
    assert.deepEqual(rejected, expected, result.output)
    results.push({ lane, version, mode, emitted, runtime: true, rejected })
    console.log(
      version,
      mode,
      "declarations, ESM execution and",
      rejected.length,
      "negative diagnostics passed",
    )
  }
}
json(join(artifacts, "results.json"), {
  name,
  sha256: hash(archive),
  bytes: statSync(archive).size,
  declarations,
  publint: publint.status,
  attw: attw.status,
  parity: parity.status,
  cli: cli.status,
  results,
})
