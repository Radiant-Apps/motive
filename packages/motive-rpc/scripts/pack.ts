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

const dir = fresh("motive-rpc-consumer")
const artifacts = directory(join(process.env.ARTIFACTS ?? dir, "packages"))
const bins = join(root, "../../node_modules/.bin")
const fixture = (file: string) => read(join(import.meta.dirname, "../consumer", file + ".ts"))
const source = fixture("exporter")
// Typecheck the examples in the workspace too. The external consumer gets only
// the bare package import and the exporter's packed declarations.
const app = fixture("consumer").replace('from "./exporter.js"', 'from "@proof/tickets"')
assert(app.includes('from "@proof/tickets"') && !app.includes("./exporter.js"))
const dependencies: Record<string, string> = { effect: "4.2.1" }
const packages = []
for (const name of ["motive", "motive-rpc"]) {
  const cwd = join(root, "..", name)
  const dest = directory(join(dir, name))
  execute(cwd, ["pnpm", "pack", "--pack-destination", dest], join(dest, "pack.log"))
  const files = readdirSync(dest).filter((f) => f.endsWith(".tgz"))
  assert.equal(files.length, 1)
  const archive = join(dest, files[0]!)
  const key = "@radiantops/" + name
  dependencies[key] = "file:" + archive
  const declarations = inspectDeclarations(join(cwd, "dist"))
  const publint = execute(
    cwd,
    [join(bins, "publint"), "--strict", archive],
    join(artifacts, name + ".publint.log"),
  )
  const attw = execute(
    cwd,
    [join(bins, "attw"), "--profile", "esm-only", archive],
    join(artifacts, name + ".attw.log"),
  )
  packages.push({
    name: key,
    sha256: hash(archive),
    bytes: statSync(archive).size,
    declarations: Object.keys(declarations).length,
    publint: publint.status,
    attw: attw.status,
  })
  console.log(key, "publint --strict and attw passed")
}

// Check the exact diagnostic location in a second project. An arbitrary
// compiler failure or an unused suppression cannot satisfy this control.
type Rejection = [string, string, number]
const invalid: Rejection[] = [
  ["ticket.send.Audit()", "Audit", 2339],
  ["ticket.send.Assign({ assignee: 1 })", "assignee", 2322],
  ['ticket.read("private")', '"private"', 2345],
  ["ticket.snapshot", "snapshot", 2339],
  ["reply.snapshot", "snapshot", 2339],
  ['reviewer.send.Approve({ id: "same" })', "Approve", 2339],
  ["reviewer.send.Legal.Approve({ id: 42 })", "id", 2322],
  ['ticket.read("assignee", { after: foreign })', "after", 2769],
  ['import("@radiantops/motive-rpc/dist/Protocol.js")', '"@radiantops/motive-rpc/dist/Protocol.js"', 2307],
]
const setup = [
  'import type { Effect } from "effect"',
  'import { Workspace } from "@proof/tickets"',
  'import type { View } from "@radiantops/motive"',
  'declare const ticket: Workspace["ticket"]',
  'declare const reviewer: Workspace["reviewer"]',
  'declare const reply: Effect.Success<ReturnType<Workspace["ticket"]["send"]["Assign"]>>',
  'declare const foreign: View.Coordinate<"Ticket", "77">',
]
const expected = invalid.map(([call, token, code], index) => [
  setup.length + index + 1,
  call.indexOf(token) + 1,
  code,
])

const results = []
for (const lane of lanes) {
  const version = compilerVersion(lane, dir)
  for (const mode of ["NodeNext", "bundler"]) {
    const scope = lane + "-" + mode
    const destination = directory(join(dir, scope))
    const log = (file: string) => join(artifacts, scope + "-" + file)
    function build(cwd: string, label: string, negative = false) {
      const input = negative ? "invalid.ts" : "index.ts"
      const project = config(cwd, mode, [input], negative ? "invalid" : "dist", negative)
      const options = JSON.parse(read(join(cwd, project))).compilerOptions
      assert.equal(options.skipLibCheck, false)
      assert(options.composite && options.declaration && !options.paths && !options.types.length)
      const result = execute(
        cwd,
        [...compiler[lane], "-p", project, "--pretty", "false"],
        log(label + ".log"),
        { failing: negative },
      )
      if (negative) {
        assert.notEqual(result.status, 0)
        const lines = result.output.split("\n").filter((line) => line.includes("error TS"))
        const actual = lines.map((line) => {
          const match = /^invalid\.ts\((\d+),(\d+)\): error TS(\d+):/.exec(line)
          assert(match, line)
          return match.slice(1).map(Number)
        })
        assert.deepEqual(actual, expected, result.output)
        return actual
      }
      const bytes = inspectDeclarations(join(cwd, "dist"))
      write(log(label + ".d.ts"), read(join(cwd, "dist/index.d.ts")))
      return bytes
    }

    const exporter = directory(join(destination, "exporter"))
    const manifest = {
      name: "@proof/tickets",
      type: "module",
      version: "1.0.0",
      files: ["dist"],
      types: "./dist/index.d.ts",
      exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    }
    install(exporter, { ...manifest, dependencies })
    const installed = join(exporter, "node_modules/@radiantops/motive-rpc")
    const rpc = JSON.parse(read(join(installed, "package.json")))
    assert(!JSON.stringify(rpc).includes("workspace:"))
    assert.deepEqual(Object.keys(rpc.exports), [".", "./http"])
    const example = read(join(installed, "README.md")).split("```ts\n")[1]?.split("```")[0]
    assert(example && source.startsWith(example), "Packed README differs from the checked example")
    write(join(exporter, "index.ts"), source)
    const exported = build(exporter, "exporter")
    json(join(exporter, "package.json"), {
      ...manifest,
      peerDependencies: {
        effect: dependencies.effect,
        "@radiantops/motive": rpc.peerDependencies["@radiantops/motive"],
        "@radiantops/motive-rpc": rpc.version,
      },
    })
    const archive = pack(exporter, destination, "tickets")
    const consumer = directory(join(destination, "consumer"))
    install(consumer, {
      name: "review-app",
      private: true,
      type: "module",
      version: "1.0.0",
      dependencies: { ...dependencies, "@proof/tickets": "file:" + archive.path },
    })
    write(join(consumer, "index.ts"), app)
    const consumed = build(consumer, "consumer")
    execute(consumer, ["node", "dist/index.js"], log("runtime.log"))
    execute(
      consumer,
      [
        "node",
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict"
      import { createRequire } from "node:module"
      const require = createRequire(import.meta.url)
      const name = "@radiantops/motive-rpc"
      const esm = await import(name)
      assert.equal(esm.ViewRpc, require(name).ViewRpc)
      assert.equal((await import(name + "/http")).make, require(name + "/http").make)
      await assert.rejects(import(name + "/dist/Protocol.js"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" })
      assert.throws(() => require(name + "/dist/Protocol.js"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" })
    `,
      ],
      log("exports.log"),
    )
    write(join(consumer, "invalid.ts"), [...setup, ...invalid.map(([call]) => call)].join("\n") + "\n")
    const rejected = build(consumer, "negative", true)
    results.push({ version, mode, exported, consumed, sha256: archive.sha256, rejected, runtime: true })
    console.log(
      version,
      mode,
      "exporter, repacked consumer, runtime and",
      rejected.length,
      "diagnostics passed",
    )
  }
}
json(join(artifacts, "results.json"), { packages, results })
