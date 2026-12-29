import assert from "node:assert/strict"
import { readdirSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import { dirname, join, resolve } from "node:path"
import ts from "typescript-ts6"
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

const dir = fresh("browser-consumer")
const artifacts = directory(resolve(process.env.ARTIFACTS ?? join(dir, "artifacts")))
const browser = join(root, "../motive-browser")
const bins = join(root, "../../node_modules/.bin")
const fixture = (file: string) => read(join(browser, "consumer", file + ".ts"))
const source = fixture("exporter")
const app = fixture("consumer").replace('from "./exporter.js"', 'from "@proof/browser-app"')
assert(app.includes('from "@proof/browser-app"') && !app.includes("./exporter.js"))

// Parse syntax so comments between tokens cannot hide an import and examples
// in comments or strings cannot trigger one. Keep triple-slash directives.
const builtins = new Set(builtinModules)
function nodeImports(file: string, text: string) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  assert.equal(
    "parseDiagnostics" in tree && Array.isArray(tree.parseDiagnostics)
      ? tree.parseDiagnostics.length
      : undefined,
    0,
    "Cannot audit " + file,
  )
  const violations: { file: string; line: number; column: number; specifier: string }[] = []
  function report(specifier: string, position: number) {
    const { line, character } = tree.getLineAndCharacterOfPosition(position)
    violations.push({ file, line: line + 1, column: character + 1, specifier })
  }
  for (const match of text.matchAll(/^[ \t]*\/\/\/\s*<reference\b[^>]*\btypes\s*=\s*["']node["']/gm))
    report('reference types="node"', match.index)
  function visit(node: ts.Node) {
    let specifier
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier
    else if (ts.isExternalModuleReference(node)) specifier = node.expression
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      specifier = node.argument.literal
    else if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === "require") ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === "require")
      )
        specifier = node.arguments[0]
    }
    if (
      specifier &&
      ts.isStringLiteralLike(specifier) &&
      (specifier.text.startsWith("node:") || builtins.has(specifier.text))
    )
      report(specifier.text, specifier.getStart(tree))
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return violations
}
const auditControl = [
  '/// <reference types="node" />',
  '// import "os"',
  'const text = `require("net")`',
  'import /* split */ "fs"',
  'export { default } from "node:crypto"',
  'type Reader = import("stream").Readable',
  'import path = require("path")',
  'require(/* split */ "worker_threads")',
  'import("fs/promises")',
].join("\n")
assert.deepEqual(
  nodeImports("control.cts", auditControl).map((v) => v.specifier),
  ['reference types="node"', "fs", "node:crypto", "stream", "path", "worker_threads", "fs/promises"],
)

function filesUnder(base: string, folder: string, pattern: RegExp) {
  const files = readdirSync(join(base, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => pattern.test(file))
    .map((file) => join(folder, file))
    .sort()
  assert(files.length > 0, "Empty audit for " + folder)
  return files
}
function audit(inspection: string) {
  const sourceFiles = filesUnder(browser, "src", /\.[cm]?ts$/)
  const packedFiles = filesUnder(inspection, "package/dist", /\.(?:[cm]?js|d\.[cm]?ts)$/)
  const scan = (base: string, files: string[]) =>
    files.flatMap((file) => nodeImports(file, read(join(base, file))))
  const violations = [...scan(browser, sourceFiles), ...scan(inspection, packedFiles)]
  const report = {
    sourceFiles,
    sourceCount: sourceFiles.length,
    packedFiles,
    packedCount: packedFiles.length,
    violations,
  }
  json(join(artifacts, "node-imports.json"), report)
  assert.deepEqual(violations, [], "Node dependency in browser code: " + JSON.stringify(violations))
  return report
}

function declarations(cwd: string, label: string, options?: { own?: boolean }) {
  const dist = join(cwd, "dist")
  const bytes = inspectDeclarations(dist, options)
  for (const file of Object.keys(bytes)) {
    const target = join(artifacts, "declarations", label, file)
    directory(dirname(target))
    write(target, read(join(dist, file)))
  }
  return bytes
}
function validate(cwd: string, archive: string, label: string, profile: string[] = []) {
  const run = (name: string, args: string[]) =>
    execute(cwd, [join(bins, name), ...args, archive], join(artifacts, label + "." + name + ".log")).status
  return { publint: run("publint", ["--strict"]), attw: run("attw", profile) }
}
const dependencies: Record<string, string> = { effect: "4.2.1" }
const packages = []
const own = { own: true }
const inspection = directory(join(dir, "inspection"))
for (const name of ["motive", "motive-browser"]) {
  const cwd = join(root, "..", name)
  const dest = directory(join(dir, name))
  execute(cwd, ["pnpm", "pack", "--pack-destination", dest], join(artifacts, name + ".pack.log"))
  const files = readdirSync(dest).filter((file) => file.endsWith(".tgz"))
  assert.equal(files.length, 1)
  const archive = join(dest, files[0]!)
  const key = "@radiantops/" + name
  dependencies[key] = "file:" + archive
  const bytes = declarations(cwd, name, own)
  if (name === "motive-browser") {
    execute(cwd, ["tar", "-xzf", archive, "-C", inspection], join(artifacts, "extract.log"))
    const packed = join(inspection, "package")
    assert.equal(read(join(packed, "OPERATIONS.md")), read(join(cwd, "OPERATIONS.md")))
    assert.deepEqual(inspectDeclarations(join(packed, "dist"), own), bytes)
    // Its declarations may name what the core doesn't support, so any other version could differ.
    const { peerDependencies } = JSON.parse(read(join(packed, "package.json")))
    const core = JSON.parse(read(join(root, "package.json")))
    assert.equal(peerDependencies[core.name], core.version)
    const example = read(join(packed, "README.md")).split("```ts\n")[1]?.split("```")[0]
    assert(example && source.startsWith(example), "Packed README differs from exporter.ts")
  }
  packages.push({
    name: key,
    sha256: hash(archive),
    bytes: statSync(archive).size,
    declarations: Object.keys(bytes).length,
    ...validate(cwd, archive, name, name === "motive" ? ["--profile", "esm-only"] : []),
  })
  console.log(key, "publint --strict and attw passed")
}
const nodeImportAudit = audit(inspection)
console.log(
  "No Node imports in",
  nodeImportAudit.sourceCount,
  "source and",
  nodeImportAudit.packedCount,
  "packed files",
)

// Each bad call must fail at the indicated token, for the intended reason.
// A compiler crash, an unrelated diagnostic or an unused suppression fails the proof.
const setup = [
  'import { Effect, Layer } from "effect"',
  'import { Query, StatechartEngine as Engine } from "@radiantops/motive"',
  'import { BrowserInspect, BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"',
  'import { Assigned, Unassigned, TicketChart, bindTicket, bindDesk, resident } from "@proof/browser-app"',
  "declare const ticket: Effect.Success<ReturnType<typeof bindTicket>>",
  "declare const desk: Effect.Success<ReturnType<typeof bindDesk>>",
]
type Rejection = [string, string, number | Record<Lane, number>, RegExp, [number, RegExp]?]
const invalid: Rejection[] = [
  [
    "BrowserStatechartEngine.layer(Layer.empty, { beforeReady: Effect.void })",
    "Layer.empty",
    2379,
    /BrowserLayerMustRequireStatechartEngine/,
  ],
  [
    "BrowserStatechartEngine.layer(TicketChart.toLayer(), {})",
    "{}",
    { ts6: 2345, ts7: 2741, effect: 2741 },
    /Property 'beforeReady' is missing/,
  ],
  [
    "const infallible: Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps | BrowserInspect, never> = resident",
    "infallible",
    2375,
    /'GenerationProtocolFailure' is not assignable to type 'never'/,
  ],
  [
    "const storageOnly: Layer.Layer<Engine.StatechartEngine, Engine.StorageError> = resident",
    "storageOnly",
    2375,
    /'GenerationProtocolFailure' is missing the following properties from type 'StorageError': chartName, instanceId, operation, phase/,
    [377003, /Missing errors GenerationProtocolFailure .*effect\(missingEffectError\)/],
  ],
  [
    'IndexedDbStorage.layer({ database: "desk", namespace: "main", durability: "fast" })',
    "durability",
    2322,
    /"fast".*Durability/,
  ],
  ...["BrowserRuntime", "Protocol"].map<Rejection>((module) => {
    const path = "@radiantops/motive-browser/dist/" + module + ".js"
    return [
      'import("' + path + '")',
      '"' + path + '"',
      2307,
      new RegExp("Cannot find module '" + path.replaceAll(".", "\\.") + "'"),
    ]
  }),
  ["ticket.send.Claimed()", "Claimed", 2339, /Property 'Claimed' does not exist/],
  ["ticket.send.Assign({ assignee: 1 })", "assignee", 2322, /'number' is not assignable to type 'string'/],
  ['desk.send.Approve({ id: "same" })', "Approve", 2339, /Property 'Approve' does not exist/],
  ["desk.send.Legal.Approve({ id: 1 })", "id", 2322, /'number' is not assignable to type 'string'/],
  [
    "TicketChart.at(Unassigned).select(Query.gen(function* () { return (yield* Assigned).assignee }))",
    "Query.gen(",
    2379,
    /StrictReadMustBeProvablyActive.*Assigned/s,
  ],
]
const negative = [...setup, ...invalid.map(([call]) => call)].join("\n") + "\n"
write(join(artifacts, "invalid.ts"), negative)
function diagnostics(result: ReturnType<typeof execute>, lane: Lane) {
  const expected = invalid.flatMap(([call, token, code, text, effect], i) => {
    assert(call.includes(token))
    const at = (code: number, pattern: RegExp) => ({
      location: [setup.length + i + 1, call.indexOf(token) + 1, code],
      pattern,
    })
    const primary = at(typeof code === "number" ? code : code[lane], text)
    return lane === "effect" && effect ? [primary, at(...effect)] : [primary]
  })
  assert.notEqual(result.status, 0)
  const messages = result.output.trim().split(/\r?\n(?=\S)/)
  const actual = messages.map((message) => {
    const match = /^invalid\.ts\((\d+),(\d+)\): error TS(\d+):/.exec(message)
    assert(match, message)
    return match.slice(1).map(Number)
  })
  assert.deepEqual(
    actual,
    expected.map((entry) => entry.location),
    result.output,
  )
  messages.forEach((message, i) => assert.match(message, expected[i]!.pattern))
  return actual
}

const exportsCheck = `
  import assert from "node:assert/strict"
  import { createRequire } from "node:module"
  const require = createRequire(import.meta.url)
  const name = "@radiantops/motive-browser"
  const esm = await import(name)
  const cjs = require(name)
  assert.equal(typeof esm.BrowserStatechartEngine.layer, "function")
  assert.equal(esm.BrowserStatechartEngine, cjs.BrowserStatechartEngine)
  assert.equal(esm.BrowserStatechartClient.layerResident, cjs.BrowserStatechartClient.layerResident)
  assert.equal(esm.IndexedDbStorage.layer, cjs.IndexedDbStorage.layer)
  assert.equal(esm.BrowserInspect, cjs.BrowserInspect)
  assert.equal(esm.WorkerStartFailed, cjs.WorkerStartFailed)
  const internal = await import(name + "/internal")
  for (const key of ["Protocol", "BrowserCodec", "deriveBrowserEventPrimaryKey", "IndexedDbDatabase", "IndexedDbStorageService"]) {
    assert(!(key in esm) && !(key in cjs))
    assert(internal[key])
    assert.equal(internal[key], require(name + "/internal")[key])
  }
  for (const file of ["BrowserRuntime.js", "Protocol.js"]) {
    const path = name + "/dist/" + file
    const error = { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" }
    await assert.rejects(import(path), error)
    assert.throws(() => require(path), error)
    console.log(path, "rejected by import and require")
  }
  console.log("ESM and CJS share all five browser exports")
`
const manifest = {
  name: "@proof/browser-app",
  version: "1.0.0",
  type: "module",
  engines: { node: ">=24.12.0" },
  files: ["dist"],
  main: "./dist/index.js",
  types: "./dist/index.d.ts",
  exports: {
    ".": {
      import: { types: "./dist/index.d.ts", default: "./dist/index.js" },
      require: { types: "./dist/index.d.cts", default: "./dist/index.cjs" },
      default: "./dist/index.js",
    },
  },
}
const results = []
for (const lane of lanes) {
  const version = compilerVersion(lane, artifacts)
  for (const mode of ["NodeNext", "bundler"]) {
    const scope = lane + "-" + mode
    const destination = directory(join(dir, scope))
    const log = (file: string) => join(artifacts, scope + "-" + file)
    function build(cwd: string, label: string) {
      const failing = label === "negative"
      const inputs = failing
        ? ["invalid.ts"]
        : label === "exporter"
          ? ["index.ts", "index.cts"]
          : ["index.ts"]
      const project = config(cwd, mode, inputs, failing ? "invalid" : "dist", failing)
      const path = join(cwd, project)
      const settings = JSON.parse(read(path))
      const options = settings.compilerOptions
      // Preserve both the ESM app and its CommonJS forwarding entry in bundler mode.
      if (mode === "bundler") options.module = "Preserve"
      if (lane === "effect")
        options.plugins = JSON.parse(read(join(root, "../../tsconfig.base.json"))).compilerOptions.plugins
      assert.equal(options.moduleResolution, mode)
      assert.equal(options.skipLibCheck, false)
      assert(options.composite && options.declaration && !options.paths)
      assert.deepEqual(options.types, [])
      json(path, settings)
      json(log(label + ".tsconfig.json"), settings)
      const result = execute(
        cwd,
        [...compiler[lane], "-p", project, "--pretty", "false", "--noErrorTruncation"],
        log(label + ".log"),
        { failing },
      )
      if (failing) return diagnostics(result, lane)
      assert.equal(result.output.trim(), "")
      return declarations(cwd, scope + "-" + label)
    }
    const exporter = directory(join(destination, "exporter"))
    install(exporter, { ...manifest, dependencies })
    const installed = join(exporter, "node_modules/@radiantops/motive-browser")
    const pkg = JSON.parse(read(join(installed, "package.json")))
    assert(!JSON.stringify(pkg).includes("workspace:"))
    assert.deepEqual(Object.keys(pkg.exports), [".", "./internal"])
    write(join(exporter, "index.ts"), source)
    write(join(exporter, "index.cts"), 'import app = require("./index.js")\nexport = app\n')
    const exported = build(exporter, "exporter")
    json(join(exporter, "package.json"), {
      ...manifest,
      peerDependencies: {
        effect: dependencies.effect,
        "@radiantops/motive": pkg.peerDependencies["@radiantops/motive"],
        "@radiantops/motive-browser": pkg.version,
      },
    })
    const archive = pack(exporter, destination, "browser-app")
    const checks = validate(exporter, archive.path, scope + "-browser-app")
    const consumer = directory(join(destination, "consumer"))
    install(consumer, {
      name: "desk-page",
      private: true,
      type: "module",
      version: "1.0.0",
      dependencies: { ...dependencies, "@proof/browser-app": "file:" + archive.path },
    })
    write(join(consumer, "index.ts"), app)
    const consumed = build(consumer, "consumer")
    execute(consumer, ["node", "dist/index.js"], log("runtime.log"))
    execute(consumer, ["node", "--input-type=module", "-e", exportsCheck], log("exports.log"))
    write(join(consumer, "invalid.ts"), negative)
    const rejected = build(consumer, "negative")
    results.push({
      lane,
      version,
      mode,
      exported,
      consumed,
      sha256: archive.sha256,
      ...checks,
      rejected,
      runtime: true,
      exports: true,
    })
    console.log(scope, "both declarations, runtime, exports and", rejected.length, "diagnostics passed")
  }
}
json(join(artifacts, "results.json"), { packages, nodeImportAudit, results })
