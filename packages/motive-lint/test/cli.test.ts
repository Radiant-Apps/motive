import { spawnSync } from "node:child_process"
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, onTestFinished } from "vitest"

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url))
const chart = "packages/demo/src/chart.ts"
const local = "packages/demo/src/local.ts"
const consumer = "apps/site/src/use.ts"
const other = "apps/site/test/other.ts"
const original = 'export class Foo extends State.Atomic<Foo>()("Bar") {}\n'
const unrelated = 'export class Other extends State.Atomic<Other>()("Unrelated") {}\n'

const fixture = () => {
  const cwd = mkdtempSync(join(tmpdir(), "motive-cli-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const write = (path: string, source: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), source)
  }
  const read = (path: string) => readFileSync(join(cwd, path), "utf8")
  write(
    "packages/demo/package.json",
    JSON.stringify({
      name: "@fixture/demo",
      exports: { "./chart": { import: { types: "./dist/chart.d.ts", default: "./dist/chart.js" } } },
    }),
  )
  write(chart, original)
  write(local, 'import { Foo } from "./chart.js"\nexport const use = Foo\n')
  write(consumer, 'import { Foo as Selected } from "@fixture/demo/chart"\nexport const view = Selected\n')
  write(other, unrelated)
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    return result
  }
  return { cwd, write, read, run }
}

it("runs the packaged motive-lint bin and finds a nested CS1 violation without file arguments", () => {
  const { cwd, write } = fixture()
  const root = dirname(dirname(cli))
  expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8"))).toMatchObject({
    bin: { "motive-lint": "./dist/cli.js" },
  })
  expect(readFileSync(cli, "utf8").split("\n")[0]).toBe("#!/usr/bin/env node")
  // Exercise the shebang and realpath main check without changing the shared build's permissions.
  const bin = join(cwd, "motive-lint")
  cpSync(dirname(cli), join(cwd, "dist"), { recursive: true })
  chmodSync(join(cwd, "dist/cli.js"), 0o755)
  symlinkSync("dist/cli.js", bin)
  symlinkSync(join(root, "node_modules"), join(cwd, "node_modules"), "dir")
  write("package.json", JSON.stringify({ type: "module", version: "9.8.7" }))
  const version = spawnSync(bin, ["--version"], { cwd, encoding: "utf8" })
  expect(version.status).toBe(0)
  expect(version.stdout).toContain("9.8.7")
  const help = spawnSync(bin, ["--help"], { cwd, encoding: "utf8" })
  expect(help.status).toBe(0)
  expect(help.stdout).toContain("motive-lint")
  expect(help.stdout).not.toContain("check-chart-style")
  write(chart, "")
  write(other, "")
  const nested = "packages/demo/src/nested/chart.ts"
  const state = 'class Desk extends State.Atomic<Desk>()("Desk") {}'
  const event = 'export const Ping = Schema.TaggedStruct("Ping", {})'
  write(nested, [event, state].join("\n"))
  const clean = spawnSync(bin, [], { cwd, encoding: "utf8" })
  expect(clean.error).toBeUndefined()
  expect(clean.status).toBe(0)
  expect(clean.stdout).toContain("5 source files checked")
  write(nested, [state, event].join("\n"))
  const violation = spawnSync(bin, [], { cwd, encoding: "utf8" })
  expect(violation.stderr.split("\n")[0]).toBe(
    `${nested}:2:1: [CS1] Declaration 'Ping' is out of chart house order. The required order: Ping, Desk`,
  )
  expect(violation.status, "motive-lint must exit 1 on the nested CS1 violation").toBe(1)
})

it("checks several clean sources using the built CLI", () => {
  const { run } = fixture()
  const result = run(local, consumer)
  expect(result.status).toBe(0)
  expect(result.stdout).toContain("2 source files checked")
})

it("opts into individual advisories and never rewrites the reported rules", () => {
  const { run, write, read } = fixture()
  const source = `const Pay = Schema.TaggedStruct("Pay", {})
const rules = Rules.of<typeof Invoice>()
class Invoice extends State.Atomic<Invoice>()("Invoice") {
  static rules = rules(this, ({ on, always }) => [on(Pay), on(Pay), always(Invoice)])
}
const chart = Statechart.make(Invoice)
`
  write(chart, source)
  expect(run(chart).status).toBe(0)
  const flags = {
    "--unsourced-listeners": "ListenerMustHaveSource",
    "--shadowed-handlers": "ShadowedHandler",
    "--unconditional-self-loops": "UnconditionalSelfLoop",
  }
  for (const [flag, rule] of Object.entries(flags)) {
    const result = run(flag, chart)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`[${rule}]`)
    expect(result.stderr).toContain("1 diagnostics (0 fixable")
  }
  const fixed = run("--fix", ...Object.keys(flags), chart)
  expect(fixed.status).toBe(1)
  expect(fixed.stderr).toContain("3 diagnostics (0 fixable")
  expect(read(chart)).toBe(source)
})

it("finds the sources of a project without workspace packages", () => {
  const { cwd, write, run } = fixture()
  rmSync(join(cwd, "packages"), { recursive: true })
  rmSync(join(cwd, "apps"), { recursive: true })
  write("src/chart.ts", original)
  const result = run()
  expect(result.status, "a root src directory must be checked").toBe(1)
  expect(result.stderr).toContain("src/chart.ts:1:14: [CS4]")
})

for (const args of [[], ["--fix"]]) {
  it(`fails when no source is found (${args.join(" ") || "check"})`, () => {
    const { cwd, run } = fixture()
    rmSync(join(cwd, "packages"), { recursive: true })
    rmSync(join(cwd, "apps"), { recursive: true })
    const result = run(...args)
    expect(result.status, "checking nothing must not succeed").toBe(2)
    expect(result.stdout).toBe("")
    expect(result.stderr).toContain("Pass the files to check")
    expect(result.stderr).not.toContain(cwd)
  })
}

it("fails on a file that does not parse and leaves every file alone", () => {
  const { read, write, run } = fixture()
  const broken = original + "const = 1\n"
  write(consumer, broken)
  const check = run(chart, consumer)
  expect(check.status, "an unparsed file must not pass").toBe(1)
  expect(check.stderr).toContain(consumer + ":2:7: [syntax]")
  // The broken consumer could use the export that this would rename.
  const fix = run("--fix", "--allow-api-changes", chart)
  expect(fix.status).toBe(1)
  expect(fix.stderr).toContain(consumer + ":2:7: [syntax]")
  expect(read(chart)).toBe(original)
  expect(read(consumer)).toBe(broken)
})

it("prints the exact diagnostic and returns 1 without writing during check", () => {
  const { run, read } = fixture()
  const result = run(chart)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain(chart + ":1:14: [CS4]")
  expect(read(chart)).toBe(original)
})

for (const flag of ["--allow-api-changes", "--allow-identity-changes"]) {
  it(`requires --fix for ${flag}`, () => {
    const { run, read } = fixture()
    const result = run(flag, chart)
    expect(result.status, "the flag without --fix must exit 2").toBe(2)
    expect(result.stderr.trim()).toBe(flag + " requires --fix")
    expect(read(chart)).toBe(original)
  })
}

const redundant = 'class Foo extends State.Atomic<Foo>()("Foo") { static readonly rules = [] }\n'

it("checks and fixes directory arguments recursively without duplicate or excluded files", () => {
  const { cwd, read, write, run } = fixture()
  write("src/nested/chart.ts", redundant)
  write("src/index.mjs", "export {}")
  write("src/nested/helper.js", "export const help = () => true")
  write("src/main.cjs", "module.exports = {}")
  write("src/view.jsx", "export const view = <div />")
  const excluded = [
    "dist/output.js",
    "nested/.cache/chart.ts",
    "node_modules/a/index.ts",
    "types.d.ts",
    "notes.txt",
  ]
  for (const file of excluded) write("src/" + file, "const = 1")
  symlinkSync(cwd, join(cwd, "src/loop"), "dir")
  const check = run("src", "src/nested/chart.ts", local)
  expect(check.status).toBe(1)
  expect(check.stderr).toContain("src/nested/chart.ts:1:")
  expect(check.stderr).toContain("1 diagnostics (1 fixable, 0 refusals) across 6 files")
  const fix = run("--fix", join(cwd, "src"))
  expect(fix.status).toBe(0)
  expect(read("src/nested/chart.ts")).toBe(redundant.replace("readonly ", ""))
  expect(run("src").stdout).toContain("5 source files checked")
  write("empty/readme.md", "")
  expect(run("empty").status).toBe(2)
})

it("skips explicit directories below links or excluded ancestors while fixing other sources", () => {
  const { cwd, read, write, run } = fixture()
  const excluded = ["node_modules/pkg/src", ".cache/src", "packages/demo/dist/lib/src"]
  for (const directory of excluded) write(directory + "/chart.ts", redundant)
  write("node_modules/vendor/src/chart.ts", redundant)
  symlinkSync("../node_modules/vendor", join(cwd, "packages/vendor"), "dir")
  write("src/app.ts", redundant)
  const result = run("--fix", "packages/vendor/src", ...excluded, join(cwd, "src"))
  expect(result.status).toBe(0)
  expect(read("src/app.ts")).toBe(redundant.replace("readonly ", ""))
  for (const directory of [...excluded, "packages/vendor/src"])
    expect(read(directory + "/chart.ts")).toBe(redundant)
  expect(run("--fix", join(cwd, "packages/vendor/src"), ...excluded).status).toBe(2)
})

it("accepts an alias for the workspace but still checks every directory below it", () => {
  const { cwd, write, read, run } = fixture()
  const alias = cwd + "-alias"
  symlinkSync(cwd, alias, "dir")
  onTestFinished(() => unlinkSync(alias))
  write("src/app.ts", redundant)
  write("node_modules/pkg/src/chart.ts", redundant)
  write("external/src/chart.ts", redundant)
  symlinkSync("../external", join(cwd, "packages/vendor"), "dir")
  const result = run(
    "--fix",
    join(alias, "src"),
    join(alias, "node_modules/pkg/src"),
    join(alias, "packages/vendor/src"),
  )
  expect(result.status).toBe(0)
  expect(read("src/app.ts")).toBe(redundant.replace("readonly ", ""))
  expect(read("node_modules/pkg/src/chart.ts")).toBe(redundant)
  expect(read("external/src/chart.ts")).toBe(redundant)
  expect(run(join(alias, "src"), "src").stdout).toContain("1 source files checked")
})

it("updates extensionless JavaScript imports and JSX references when fixing a directory", () => {
  const { read, write, run } = fixture()
  const definition = 'export class Foo extends State.Atomic()("Bar") {}\n'
  const view = 'import { Foo } from "./chart"\nexport const view = <Foo />\n'
  write("src/chart.js", definition)
  write("src/view.jsx", view)
  const result = run("--fix", "--allow-api-changes", "src")
  expect(result.status).toBe(0)
  expect(read("src/chart.js")).toBe(definition.replace("Foo", "Bar"))
  expect(read("src/view.jsx")).toBe(view.replaceAll("Foo", "Bar"))
})

it("never reads or rewrites installed dependencies when it finds files by itself", () => {
  const { cwd, read, write, run } = fixture()
  write(chart, "")
  write(other, "")
  const vendored = [
    "src/node_modules/a/index.ts",
    "examples/blog/node_modules/b/src/vendor.ts",
    "packages/node_modules/c/src/vendor.ts",
    "packages/demo/test/app/node_modules/d/index.ts",
    "scripts/node_modules/e/index.ts",
  ]
  for (const path of vendored) write(path, redundant)
  write("examples/blog/node_modules/b/src/broken.ts", "const = 1\n")
  write("examples/blog/src/app.ts", redundant)
  // Package managers link installed packages, and a link can also point back at the project.
  symlinkSync(join(cwd, "examples/blog/node_modules/b"), join(cwd, "examples/linked"), "dir")
  symlinkSync(cwd, join(cwd, "examples/loop"), "dir")
  const check = run()
  expect(check.stderr).toContain("examples/blog/src/app.ts:1:")
  expect(check.stderr).toContain("1 diagnostics (1 fixable, 0 refusals) across 5 files")
  const fix = run("--fix", "--allow-api-changes")
  expect(fix.stderr).toBe("")
  expect(fix.status).toBe(0)
  expect(read("examples/blog/src/app.ts")).toBe(redundant.replace("readonly ", ""))
  for (const path of vendored) expect(read(path)).toBe(redundant)
  // Files named by the caller keep their meaning.
  expect(run(vendored[0] ?? "").status).toBe(1)
})

it("removes redundant readonly and renames private symbols in source mode", () => {
  const { run, read, write } = fixture()
  write(chart, 'class Old extends State.Atomic<Old>()("New") { static readonly rules = run() }\n')
  const result = run("--fix", chart)
  expect(result.status).toBe(0)
  expect(read(chart)).toBe('class New extends State.Atomic<New>()("New") { static rules = run() }\n')
  expect(result.stdout).toContain("2 fixes applied, 1 files rewritten")
  expect(read(other)).toBe(unrelated)
})

it("reports a refusal and leaves the exported class in place in source mode", () => {
  const { run, read } = fixture()
  const result = run("--fix", chart)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain("public API change authority")
  expect(read(chart)).toBe(original)
})

for (const mode of ["selected", "directory", "discovery"]) {
  it(`reports all consumer updates in ${mode} mode`, () => {
    const { run, read } = fixture()
    const targets = mode === "discovery" ? [] : [mode === "directory" ? dirname(chart) : chart]
    const result = run("--fix", "--allow-api-changes", ...targets)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(
      `api change: ${chart}: 'Foo' -> 'Bar'; update set: ${consumer}, ${chart}, ${local}`,
    )
    expect(read(chart)).toBe(original.replaceAll("Foo", "Bar"))
    expect(read(consumer)).toContain("import { Bar as Selected }")
    expect(read(local)).toContain("export const use = Bar")
    expect(read(other)).toBe(mode === "discovery" ? unrelated.replaceAll("Other", "Unrelated") : unrelated)
  })
}

it("updates a consumer in the tests directory when it renames an export", () => {
  const { read, write, run } = fixture()
  write(
    "tests/consumer.ts",
    'import { Foo } from "../packages/demo/src/chart.js"\nexport const use = Foo\n',
  )
  expect(run("--fix", "--allow-api-changes", chart).status).toBe(0)
  expect(read("tests/consumer.ts")).toContain("import { Bar }")
})

it("imports without executing even when argv names a nonexistent entry point", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'process.argv[1]="nonexistent-entry"; await import(process.argv[2]); console.log("imported")',
      "entry",
      cli,
    ],
    { encoding: "utf8" },
  )
  expect(result.status).toBe(0)
  expect(result.stdout).toBe("imported\n")
})

it("does not follow links to installed files, source roots or workspace packages", () => {
  const { cwd, read, write, run } = fixture()
  write(chart, "")
  write(other, "")
  write("src/app.ts", redundant)
  for (const name of ["file", "root", "workspace"])
    write("node_modules/" + name + "/src/vendor.ts", redundant)
  symlinkSync("../node_modules/file/src/vendor.ts", join(cwd, "src/link.ts"))
  symlinkSync("node_modules/root/src", join(cwd, "examples"), "dir")
  symlinkSync("../node_modules/workspace", join(cwd, "packages/dependency"), "dir")
  const fix = run("--fix")
  expect(fix.status).toBe(0)
  expect(read("src/app.ts")).toBe(redundant.replace("readonly ", ""))
  for (const name of ["file", "root", "workspace"])
    expect(read("node_modules/" + name + "/src/vendor.ts")).toBe(redundant)
  write("node_modules/workspace/package.json", "invalid")
  expect(run("--fix", "--allow-api-changes").status).toBe(0)
})

it("emits a durable state tag migration separately from API changes", () => {
  const { run, read, write } = fixture()
  write(chart, 'class DeskRoot extends State.Atomic<DeskRoot>()("DeskRoot") {}\n')
  const result = run("--fix", "--allow-identity-changes", chart)
  expect(result.status).toBe(0)
  expect(result.stdout).toContain(`identity migration: ${chart}: StateTag 'DeskRoot' -> 'Desk' (DeskRoot)`)
  expect(result.stdout).not.toContain("api change:")
  expect(read(chart)).toBe('class Desk extends State.Atomic<Desk>()("Desk") {}\n')
})

it("requires both permissions to rename an exported state and migrate its tag with consumers", () => {
  const { run, read, write } = fixture()
  const source = 'export class FooRoot extends State.Atomic<FooRoot>()("FooRoot") {}\n'
  write(chart, source)
  write(local, 'import { FooRoot } from "./chart.js"\nexport const use = FooRoot\n')
  write(consumer, 'import { FooRoot as Selected } from "@fixture/demo/chart"\n')
  for (const flags of [[], ["--allow-api-changes"], ["--allow-identity-changes"]]) {
    const denied = run("--fix", ...flags, chart)
    expect(denied.status).toBe(1)
    expect(denied.stdout).not.toContain("identity migration:")
    expect(denied.stdout).not.toContain("api change:")
    expect(read(chart)).toBe(source)
    expect(read(local)).toContain("use = FooRoot")
  }
  const result = run("--fix", "--allow-api-changes", "--allow-identity-changes", chart)
  expect(result.status).toBe(0)
  expect(result.stdout).toContain(`identity migration: ${chart}: StateTag 'FooRoot' -> 'Foo' (FooRoot)`)
  expect(result.stdout).toContain(`api change: ${chart}: 'FooRoot' -> 'Foo'`)
  expect(read(chart)).toBe(source.replaceAll("FooRoot", "Foo"))
  expect(read(local)).toContain("use = Foo\n")
  expect(read(consumer)).toContain("Foo as Selected")
  expect(read(other)).toBe(unrelated)
})
