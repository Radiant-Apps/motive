import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, onTestFinished } from "vitest"
import { application, migration, recommended, type Config } from "../src/config.js"

const compare = (a: readonly unknown[], b: readonly unknown[]) => a.join().localeCompare(b.join())

const bin = fileURLToPath(new URL("../../../node_modules/.bin/oxlint", import.meta.url))
const plugin = fileURLToPath(new URL("../dist/oxlint.js", import.meta.url))
const fixture = [
  "// 🚀🔥é",
  'class OldRegion extends State.Atomic<OldRegion>()("Ready") {',
  "  static readonly rules = rules(this, () => [])",
  "}",
  'class App extends State.Compound<App>()("App") {',
  "  static readonly states = States.make(() => [OldRegion, Last])",
  "  static readonly rules = rules(this, () => [])",
  "}",
  'class Last extends State.DeepHistory()("Last") {',
  "  static readonly default = HistoryDefault.make(this, () => OldRegion)",
  "}",
  'const Late = Schema.TaggedStruct("Late", {})',
  "register()",
  "const Broken = Component.make(builder)",
  "",
].join("\n")

const lint = (text: string, options: { preset?: Config; fix?: boolean; topology?: boolean } = {}) => {
  const cwd = mkdtempSync(join(tmpdir(), "motive-oxlint-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const file = join(cwd, "chart.ts")
  writeFileSync(file, text)
  writeFileSync(
    join(cwd, ".oxlintrc.json"),
    JSON.stringify({
      jsPlugins: [plugin],
      categories: { correctness: "off" },
      rules: {
        ...(options.preset ?? application).rules,
        ...(options.topology === false ? { "motive/state-topology-order": "off" } : {}),
      },
    }),
  )
  const result = spawnSync(bin, ["--format", "json", ...(options.fix ? ["--fix"] : []), "chart.ts"], {
    cwd,
    encoding: "utf8",
  })
  expect(result.error).toBeUndefined()
  expect(result.status).toBe(options.preset === migration ? 0 : 1)
  const report: {
    diagnostics: Array<{
      code: string
      severity: string
      message: string
      labels: Array<{ span: { line: number } }>
    }>
  } = JSON.parse(result.stdout)
  return {
    text: readFileSync(file, "utf8"),
    diagnostics: report.diagnostics,
    codes: report.diagnostics.map((d) => [d.code, d.labels[0]?.span.line]).sort(compare),
  }
}

it("accepts every chart fixture of the core package under the recommended rules", () => {
  const cwd = mkdtempSync(join(tmpdir(), "motive-oxlint-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const config = join(cwd, ".oxlintrc.json")
  writeFileSync(
    config,
    JSON.stringify({ jsPlugins: [plugin], categories: { correctness: "off" }, rules: recommended.rules }),
  )
  const fixtures = fileURLToPath(new URL("../../motive/fixtures", import.meta.url))
  const result = spawnSync(bin, ["-c", config, "--format", "json", fixtures], { encoding: "utf8" })
  const report: { diagnostics: unknown[]; number_of_files: number } = JSON.parse(result.stdout)
  expect(report.diagnostics).toEqual([])
  expect(report.number_of_files).toBeGreaterThan(10)
})

const expected = [
  ["motive(chart-group-order)", 12],
  ["motive(state-topology-order)", 2],
  ["motive(component-definition-form)", 14],
  ["motive(state-class-tag-identity)", 2],
  ["motive(no-root-region-suffix)", 2],
]

it("loads the built plugin in Oxlint and reports every rule at the intended declarations", () => {
  const result = lint(fixture)
  expect(result.codes).toEqual(
    [...expected, ...[3, 6, 7, 10].map((line) => ["motive(no-redundant-readonly-statics)", line])].sort(
      compare,
    ),
  )
  expect(result.text).toBe(fixture)
})

it("reports the late event independently with topology disabled", () => {
  const result = lint(fixture, { topology: false })
  expect(result.diagnostics.some((d) => d.code === "motive(state-topology-order)")).toBe(false)
  expect(result.diagnostics.find((d) => d.code === "motive(chart-group-order)")?.message).toContain(
    "Declaration 'Late'",
  )
})

it("reports opted-in advisories at their calls without autofixing behavior", () => {
  const source = `// 📦
const Pay = Schema.TaggedStruct("Pay", {})
const rules = Rules.of<typeof Invoice>()
class Invoice extends State.Atomic<Invoice>()("Invoice") {
  static rules = rules(this, ({ on, always }) => [
    on(Pay),
    on(Pay),
    always(Invoice),
  ])
}
const chart = Statechart.make(Invoice)
`
  const result = lint(source, {
    preset: {
      jsPlugins: application.jsPlugins,
      rules: {
        "motive/no-unsourced-listeners": "error",
        "motive/no-shadowed-handlers": "error",
        "motive/no-unconditional-self-loops": "error",
      },
    },
    fix: true,
  })
  expect(result.codes).toEqual([
    ["motive(no-shadowed-handlers)", 7],
    ["motive(no-unconditional-self-loops)", 8],
    ["motive(no-unsourced-listeners)", 6],
  ])
  expect(result.text).toBe(source)
})

it("autofixes only CS6 on all four statics and leaves CS1 through CS5 active", () => {
  const result = lint(fixture, { fix: true })
  expect(result.text).toBe(fixture.replaceAll("static readonly ", "static "))
  expect(result.codes).toEqual([...expected].sort(compare))
})

it("reports three recommended rules as errors and all six migration rules as warnings", () => {
  const defaults = lint(fixture, { preset: recommended })
  expect(new Set(defaults.diagnostics.map((d) => d.code))).toEqual(
    new Set([
      "motive(component-definition-form)",
      "motive(state-class-tag-identity)",
      "motive(no-redundant-readonly-statics)",
    ]),
  )
  expect(defaults.diagnostics.every((d) => d.severity === "error")).toBe(true)
  const warnings = lint(fixture, { preset: migration })
  expect(warnings.codes).toEqual(lint(fixture).codes)
  expect(warnings.diagnostics.every((d) => d.severity === "warning")).toBe(true)
})
