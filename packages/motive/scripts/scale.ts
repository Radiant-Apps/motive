import assert from "node:assert/strict"
import { join } from "node:path"
import { statSync } from "node:fs"
import {
  compiler,
  compilerVersion,
  directory,
  execute,
  fresh,
  install,
  json,
  pack,
  root,
  strict,
  write,
} from "./compiler.ts"
import { checkDiagnostics } from "./diagnostics.ts"
import { activities, cycle } from "./generate.ts"

const work = fresh("scale")
const report: Record<string, { withinBudget: boolean; [key: string]: unknown }> = {}
const lanes = process.argv.slice(2)
const metrics = {
  types: "Types",
  instantiations: "Instantiations",
  symbols: "Symbols",
  kib: "Memory used",
  check: "Check time",
  emit: "Emit time",
  total: "Total time",
}
function median(values: number[]) {
  return [...values].sort((a, b) => a - b)[2]!
}
const emitters = ["ts7", "effect"]
for (const lane of lanes.length ? lanes : emitters) {
  assert(lane === "ts7" || lane === "effect", "Scaling requires a native TypeScript 7 compiler")
  const dir = directory(join(work, lane))
  const tool = compiler[lane]
  const version = compilerVersion(lane, dir)
  execute(root, [...tool, "-b", "--force", "--pretty", "false"], join(dir, "build.log"))
  const library = pack(root, dir, "library")
  install(dir, {
    name: "@radiantops/motive-width",
    version: "0.0.1",
    private: true,
    type: "module",
    dependencies: { "@radiantops/motive": "file:" + library.path, effect: "4.2.1" },
  })
  const cmd = [...tool, "-p", ".", "--pretty", "false", "--singleThreaded", "--extendedDiagnostics"]
  json(join(dir, "tsconfig.json"), {
    compilerOptions: {
      ...strict,
      lib: [...strict.lib, "ESNext.Disposable"],
      rootDir: ".",
      incremental: false,
      composite: false,
      emitDeclarationOnly: true,
    },
    files: ["example.ts"],
  })
  write(join(dir, "example.ts"), cycle(320))
  const samples: Record<string, number>[] = []
  for (let run = 1; run <= 5; run++) {
    const out = "emit-" + run
    const { stdout } = execute(dir, [...cmd, "--outDir", out], join(dir, out + ".log"))
    const row: Record<string, number> = {}
    for (const [k, name] of Object.entries(metrics)) {
      const match = stdout.match(new RegExp("^" + name + ":\\s+([\\d.]+)(?:K|s)?\\s*$", "m"))
      assert(match, "Missing " + name + "\n" + stdout.slice(-1650))
      row[k] = Number(match[1])
    }
    row.bytes = statSync(join(dir, out, "example.d.ts")).size
    samples.push(row)
  }
  const summary = Object.fromEntries(
    Object.keys(samples[0]!).map((k) => [k, median(samples.map((r) => r[k]!))]),
  )
  const negative = directory(join(dir, "negative"))
  write(join(negative, "example.ts"), cycle(320, true))
  const checked = {
    compilerOptions: {
      ...strict,
      lib: [...strict.lib, "ESNext.Disposable"],
      rootDir: ".",
      composite: false,
      incremental: false,
      noEmit: true,
    },
    files: ["example.ts"],
  }
  json(join(negative, "tsconfig.json"), checked)
  const result = execute(
    negative,
    [...tool, "-p", ".", "--pretty", "false", "--singleThreaded", "--noErrorTruncation"],
    join(negative, "invalid.log"),
    { failing: true },
  )
  assert.equal(result.status, 1)
  const invalid = checkDiagnostics(
    negative,
    negative,
    result.output,
    [
      {
        file: "example.ts",
        code: 2379,
        line: 13,
        col: 35,
        token: "Query.gen",
        tag: "StrictReadMustBeProvablyActive",
        contains: ['StrictReadMustBeProvablyActive<"Lane1", "rule">'],
      },
    ],
    lane,
  )
  assert.deepEqual(invalid.issues, [])
  assert.equal(invalid.count, 1)
  // Checking that every activity's outcomes are handled must not exhaust the compiler.
  const wide = directory(join(dir, "wide"))
  write(join(wide, "example.ts"), activities(500))
  json(join(wide, "tsconfig.json"), checked)
  execute(wide, [...tool, "-p", ".", "--pretty", "false", "--singleThreaded"], join(wide, "wide.log"))
  report[lane] = {
    version,
    flags: cmd.slice(tool.length),
    library: library.sha256,
    samples,
    median: summary,
    negative: invalid.matched[0],
    withinBudget: summary.check! <= 1.2 && summary.total! <= 1.2 && summary.bytes! <= 100_000,
  }
  console.log(version, JSON.stringify(summary), report[lane].withinBudget)
  json(join(work, "scale.json"), report)
}
if (process.env.ARTIFACTS && !lanes.length) json(join(process.env.ARTIFACTS, "compiler.json"), report)
if (Object.values(report).some((r) => !r.withinBudget)) process.exitCode = 1
