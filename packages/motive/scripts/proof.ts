import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"
import {
  type Lane,
  compiler,
  lanes,
  compilerVersion,
  config,
  copyFiles,
  directory,
  execute,
  fresh,
  inspectDeclarations,
  install,
  json,
  pack,
  read,
  root,
  write,
} from "./compiler.ts"
import { controls, diagnostics } from "./diagnostics.ts"
assert.equal(false, JSON.parse(read(join(root, "../../tsconfig.base.json"))).compilerOptions.skipLibCheck)

const work = fresh("authoring")
function buildLibrary(emitter: Lane) {
  const dir = directory(join(work, emitter))
  const version = compilerVersion(emitter, dir)
  execute(root, [...compiler[emitter], "-b", "--force", "--pretty", "false"], join(dir, "library.log"))
  const library = pack(root, dir, "library")
  const libraryDeclarations = inspectDeclarations(join(root, "dist"))
  const publint = execute(
    root,
    [join(root, "../../node_modules/.bin/publint"), "--strict", library.path],
    join(dir, "publint.log"),
  )
  const attw = execute(
    root,
    [join(root, "../../node_modules/.bin/attw"), "--profile", "esm-only", library.path],
    join(dir, "attw.log"),
  )
  return { version, library, libraryDeclarations, publint: publint.status, attw: attw.status }
}

function checkConsumer(lane: Lane, mode: string, dir: string, library: ReturnType<typeof pack>) {
  const a = directory(join(dir, "A"))
  const base = {
    version: JSON.parse(read(join(root, "package.json"))).version,
    type: "module",
    private: true,
  }
  const deps = { "@radiantops/motive": "file:" + library.path, effect: "4.2.1" }
  install(a, {
    ...base,
    name: "@radiantops/motive-proof-cases",
    files: ["dist"],
    exports: {
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      "./*": { types: "./dist/*.d.ts", default: "./dist/*.js" },
    },
    dependencies: deps,
  })
  copyFiles(join(root, "fixtures"), a, /\.ts$/)
  const exporter = config(a, mode, ["*.ts"], "dist")
  execute(a, [...compiler[lane], "-p", exporter, "--pretty", "false"], join(a, "build.log"))
  const size = inspectDeclarations(join(a, "dist"))
  const desk = read(join(a, "dist/Desk.d.ts"))
  assert(desk.includes("static default:") && desk.includes("HistoryDefault.Declaration"))
  assert(/static default\s*=\s*HistoryDefault.make/.test(read(join(a, "Desk.ts"))))
  // The packed exporter can move to a different machine. Only its test install uses an absolute path.
  const { dependencies: _dependencies, ...examplePackage } = JSON.parse(read(join(a, "package.json")))
  json(join(a, "package.json"), {
    ...examplePackage,
    peerDependencies: { "@radiantops/motive": base.version, effect: deps.effect },
  })
  const cases = pack(a, dir, "examples")
  const b = directory(join(dir, "B"))
  install(b, {
    ...base,
    name: "@radiantops/motive-consumer",
    dependencies: {
      ...deps,
      "@radiantops/motive-proof-cases": "file:" + cases.path,
      "expect-type": "1.4.0",
    },
  })
  const installedCases = join(b, "node_modules/@radiantops/motive-proof-cases")
  assert(!read(join(installedCases, "package.json")).includes("file:"))
  assert(!existsSync(join(installedCases, "node_modules/@radiantops/motive")))
  copyFiles(join(root, "consumer"), b, /\.(?:ts|mjs)$/)
  const manifest = JSON.parse(read(join(b, "node_modules/@radiantops/motive/package.json")))
  assert.deepEqual(
    Object.keys(manifest.exports).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    [".", "./driver", "./experimental", "./internal"],
  )
  const exports = JSON.parse(execute(b, ["node", "exports.mjs"], join(b, "exports.log")).stdout)
  const guide = read(join(b, "node_modules/@radiantops/motive/README.md"))
  const sample = guide.match(/```ts\n([\s\S]+?)\n```/)
  assert(sample, "missing typed guide example")
  write(join(b, "guide.ts"), sample[1] + "\n")
  copyFiles(join(root, "diagnostics"), directory(join(b, "diagnostics")), /\.ts$/)
  const output = "dist-" + mode
  const project = config(b, mode, ["*.ts"], output)
  execute(
    b,
    [...compiler[lane], "-p", project, "--pretty", "false", "--listFiles"],
    join(b, mode + ".positive.log"),
  )
  const files = read(join(b, mode + ".positive.log")).split("\n")
  assert(files.some((f) => f.endsWith("node_modules/@radiantops/motive-proof-cases/dist/Desk.d.ts")))
  assert(files.some((f) => f.endsWith("node_modules/@radiantops/motive/dist/index.d.ts")))
  assert(!files.some((f) => f.includes("/fixtures/") || f.includes("/authoring-compiler/src/")))
  const bytes = inspectDeclarations(join(b, output))
  execute(b, ["node", "smoke.mjs", output], join(b, mode + ".smoke.log"))
  const result = diagnostics(b, lane, mode)
  // A law buried beyond the usual message limit is hard to use. Require both renderings.
  const ordinary = diagnostics(b, lane, mode, true)
  const valid = controls(b, lane, mode)
  console.log(
    lane,
    mode,
    "B declarations, smoke and",
    result.count,
    "diagnostics plus",
    valid,
    "valid controls passed",
  )
  return {
    cases,
    caseDeclarations: size,
    exports,
    bytes,
    diagnostics: result.count,
    ordinaryDiagnostics: ordinary.count,
    correctedFiles: valid,
    smoke: true,
  }
}

const isLane = (name: string): name is Lane => Object.hasOwn(compiler, name)
const requested = process.argv.slice(2)
type Checks = Record<string, ReturnType<typeof checkConsumer>>
const report: Record<string, ReturnType<typeof buildLibrary> & { emitter: Lane; checks: Checks }> = {}
const builds = new Map<Lane, ReturnType<typeof buildLibrary>>()
for (const lane of requested.length ? requested : lanes) {
  assert(isLane(lane), "Unknown compiler " + lane)
  const dir = directory(join(work, lane))
  // TS 6 is a downstream consumer. Even a standalone ts6 run uses the stock TS 7 release build.
  const emitter = lane === "ts6" ? "ts7" : lane
  if (!builds.has(emitter)) builds.set(emitter, buildLibrary(emitter))
  const build = builds.get(emitter)!
  const version = lane === emitter ? build.version : compilerVersion(lane, dir)
  console.log(version, "using", emitter, build.library.sha256)
  const checks: Checks = {}
  for (const mode of ["NodeNext", "bundler"]) {
    checks[mode] = checkConsumer(lane, mode, directory(join(dir, mode)), build.library)
  }
  report[lane] = { ...build, emitter, version, checks }
  json(join(work, "proof.json"), report)
}

if (process.env.ARTIFACTS && !requested.length) {
  const lanes = Object.entries(report).flatMap(([compiler, build]) =>
    Object.entries(build.checks).map(([mode, check]) => ({
      compiler,
      mode,
      version: build.version,
      emitter: build.emitter,
      librarySha256: build.library.sha256,
      publint: build.publint,
      attw: build.attw,
      diagnostics: check.diagnostics,
      ordinaryDiagnostics: check.ordinaryDiagnostics,
      correctedFiles: check.correctedFiles,
      smoke: check.smoke,
    })),
  )
  json(join(process.env.ARTIFACTS, "diagnostics.json"), { lanes })
}
