import assert from "node:assert/strict"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  type Lane,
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

const here = join(root, "../motive-ui-effect")
const dir = fresh("ui-consumer")
const bins = join(root, "../../node_modules/.bin")
const dependencies: Record<string, string> = { effect: "4.2.1" }
const reports = []
for (const name of ["motive", "motive-ui-effect"]) {
  const folder = join(root, "..", name)
  const destination = directory(join(dir, name))
  execute(folder, ["pnpm", "pack", "--pack-destination", destination], join(destination, "pack.log"))
  const archives = readdirSync(destination).filter((f) => f.endsWith(".tgz"))
  assert.equal(archives.length, 1)
  const archive = join(destination, archives[0]!)
  const key = "@radiantops/" + name
  dependencies[key] = "file:" + archive
  const declarations = inspectDeclarations(join(folder, "dist"))
  const publint = execute(
    folder,
    [join(bins, "publint"), "--strict", archive],
    join(destination, "publint.log"),
  )
  const attw = execute(
    folder,
    [join(bins, "attw"), "--profile", "esm-only", archive],
    join(destination, "attw.log"),
  )
  reports.push({
    key,
    bytes: statSync(archive).size,
    sha256: hash(archive),
    declarations: Object.keys(declarations).length,
    publint: publint.status,
    attw: attw.status,
  })
  console.log(key, "publint --strict and attw passed")
}

const original = read(join(root, "fixtures/Ticket.ts"))
const expanded = original
  .replace("Unassigned, Assigned, LastWorking", "Unassigned, Assigned, Checking, LastWorking")
  .replace(
    "export class LastWorking",
    'export class Checking extends State.Atomic<Checking>()("Checking") {}\nexport class LastWorking',
  )
assert(expanded.includes("Assigned, Checking, LastWorking"))
const bindings = read(join(here, "consumer/Bindings.ts")).replace(
  "@radiantops/motive-proof-cases/Ticket",
  "./Ticket.js",
)
const invalid = read(join(here, "diagnostics/invalid.ts"))
const repaired = invalid
  .replace("Expanded as T", "Ticket as T")
  .replace("T.Paused).reason", "T.Assigned).assignee")
  .replace("send.PrivateEvent()", "send.Resume()")
const covered = repaired
  .replace("Ticket as T", "Expanded as T")
  .replace(
    'case "Unassigned":',
    'case "Checking": return h.p.children("Checking")\n            case "Unassigned":',
  )
assert(covered.includes('case "Checking":'))
const application = read(join(here, "diagnostics/app.ts"))
const plugins: [{ overrides: { include: string[] }[] }] = JSON.parse(
  read(join(root, "../../tsconfig.json")),
).compilerOptions.plugins
// Each disposable consumer is a standalone UI project.
const ui = plugins[0].overrides.find((rule) => rule.include.includes("packages/motive-ui-effect/**/*.ts"))
assert(ui)
ui.include = ["*.ts"]

function build(cwd: string, lane: Lane, mode: string, files: string[], label: string, negative = false) {
  const project = config(cwd, mode, files, label, negative)
  const path = join(cwd, project)
  const settings = JSON.parse(read(path))
  if (lane === "effect") settings.compilerOptions.plugins = plugins
  assert.equal(settings.compilerOptions.skipLibCheck, false)
  assert(!settings.compilerOptions.paths)
  json(path, settings)
  const run = execute(
    cwd,
    [...compiler[lane], "-p", project, "--pretty", "false", "--noErrorTruncation"],
    join(cwd, label + ".log"),
    { failing: negative },
  )
  if (!negative) {
    assert.equal(run.output.trim(), "")
    return inspectDeclarations(join(cwd, label))
  }
  const expected: [string, number, RegExp][] = [
    ["Query.gen(", 2379, /StrictReadMustBeProvablyActive[^\n]*Paused/],
    ["PrivateEvent", 2339, /PrivateEvent/],
    ["satisfies never", 1360, /Checking/],
  ]
  const diagnostics = [
    ...run.output.matchAll(
      /^(.+?)\((\d+),(\d+)\): error TS(\d+): ([\s\S]*?)(?=^.+?\(\d+,\d+\): error TS|$(?![\s\S]))/gm,
    ),
  ]
  assert.notEqual(run.status, 0)
  if (diagnostics.length !== expected.length) console.error(run.output.slice(0, 3000))
  assert.equal(diagnostics.length, expected.length)
  return expected.map(([token, code, pattern], i) => {
    const [, file, line, column, actual, message] = diagnostics[i]!
    assert(line && column && actual && message)
    const before = invalid.slice(0, invalid.indexOf(token)).split("\n")
    assert.equal(file, "invalid.ts")
    assert.equal(+actual, code, message)
    assert.equal(+line, before.length, message)
    assert.equal(+column, before.at(-1)!.length + 1, message)
    assert.match(message, pattern)
    return { token, code, line: +line, column: +column }
  })
}

// Check the unmodified consumer first. Only the exact, independently
// reproducible Effect 4.2.1 variance diagnostic permits a deferred builder.
// --peer-control requires reproduction even after a compiler/peer upgrade.
function checkPeer(cwd: string, lane: Lane, mode: string, files: string[]) {
  if (lane !== "ts6") return false
  write(
    join(cwd, "peer.ts"),
    'import type { Component } from "effect/ui"\nexport type Button = Component.Mountable<{},never>\n',
  )
  for (const [name, inputs] of [
    ["unmodified", files],
    ["peer", ["peer.ts"]],
  ] as const) {
    const project = config(cwd, mode, inputs, name)
    const run = execute(
      cwd,
      [...compiler[lane], "-p", project, "--pretty", "false"],
      join(cwd, name + ".log"),
      { failing: true },
    )
    assert.equal(JSON.parse(read(join(cwd, project))).compilerOptions.skipLibCheck, false)
    if (name === "unmodified" && run.status === 0 && !process.argv.includes("--peer-control")) {
      assert.equal(run.output.trim(), "")
      return false
    }
    assert.notEqual(run.status, 0)
    assert.equal(
      run.output.trim(),
      "node_modules/effect/dist/ui/Component.d.ts(1037,69): error TS2589: Type instantiation is excessively deep and possibly infinite.",
    )
  }
  const peer = join(cwd, "node_modules/effect/dist/ui/View.d.ts")
  const input = read(peer)
  const recursive = 'ElementBuilder<Msg, R | this["~Add"], Handlers, HostNode, Tag>'
  assert.equal(input.split(recursive).length, 2)
  write(
    peer,
    input.replace(recursive, "DeferredBuilder<Msg, R, Handlers, HostNode, Tag, this>") +
      '\ninterface DeferredBuilder<M,R,H,N,T extends string,B extends {readonly "~Add"?:unknown}> extends ElementBuilder<M,R|B["~Add"],H,N,T> {}\n',
  )
  return true
}
const matrix = []
for (const lane of lanes) {
  const version = compilerVersion(lane, dir)
  for (const mode of ["NodeNext", "bundler"]) {
    const run = directory(join(dir, lane + "-" + mode))
    const kit = directory(join(run, "kit"))
    install(kit, {
      name: "@example/tickets",
      version: "1.0.0",
      type: "module",
      files: ["dist"],
      exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
      dependencies,
    })
    write(join(kit, "Ticket.ts"), original)
    write(join(kit, "Expanded.ts"), expanded)
    write(
      join(kit, "index.ts"),
      bindings + '\nexport * as Ticket from "./Ticket.js"\nexport * as Expanded from "./Expanded.js"\n',
    )
    const sources = ["index.ts", "Ticket.ts", "Expanded.ts"]
    const kitControl = checkPeer(kit, lane, mode, sources)
    const first = build(kit, lane, mode, sources, "dist")
    const packed = pack(kit, run, "tickets")
    const app = directory(join(run, "app"))
    install(app, {
      name: "@example/app",
      type: "module",
      dependencies: { ...dependencies, "@example/tickets": "file:" + packed.path },
    })
    write(join(app, "app.ts"), application)
    write(join(app, "repaired.ts"), repaired)
    write(join(app, "invalid.ts"), invalid)
    write(join(app, "covered.ts"), covered)
    const programs = ["app.ts", "repaired.ts", "covered.ts"]
    const appControl = checkPeer(app, lane, mode, programs)
    const second = build(app, lane, mode, programs, "dist")
    const errors = build(app, lane, mode, ["invalid.ts"], "negative", true)
    write(
      join(app, "execute.mjs"),
      `
import { createRequire } from "node:module"
import assert from "node:assert/strict"
import { Effect } from "effect"
import { app } from "./dist/app.js"
const require = createRequire(import.meta.url)
for (const [path,member] of [["@radiantops/motive-ui-effect","fromClient"],["@radiantops/motive-ui-effect/testing","scene"]]) {
  assert.equal(require(path)[member],(await import(path))[member])
}
for (const path of ["@radiantops/motive-ui-effect/dist/Dispatch.js","@radiantops/motive-ui-effect/Client"]) {
  assert.throws(()=>require(path),{code:"ERR_PACKAGE_PATH_NOT_EXPORTED"})
  await assert.rejects(import(path),{code:"ERR_PACKAGE_PATH_NOT_EXPORTED"})
}
assert.equal(await Effect.runPromise(app),"alpha")
`,
    )
    execute(app, ["node", "execute.mjs"], join(app, "runtime.log"))
    const peer =
      kitControl || appControl
        ? "TS2589 in unmodified Effect (also reproduced without Motive), declaration control"
        : "unmodified Effect"
    matrix.push({ version, mode, peer, first, second, errors, sha256: packed.sha256 })
    console.log(
      version,
      mode,
      peer,
      "both declaration emits, repaired control, negative diagnostics and runtime passed",
    )
  }
}
json(join(process.env.ARTIFACTS ?? dir, "packages.json"), { reports, matrix })
