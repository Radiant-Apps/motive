import assert from "node:assert/strict"
import { cpSync, readdirSync, realpathSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import { dirname, join, resolve, sep } from "node:path"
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

const dir = realpathSync(fresh("ui-consumer"))
assert(!dir.startsWith(realpathSync(join(root, "../..")) + sep), "Run outside the repository")
const modules = [
  "Command",
  "DiagramIdentity",
  "DiagramModel",
  "Layout",
  "ReadModel",
  "ReadModelTraversal",
  "TransitionLabel",
  "WorkbenchChart",
  "WorkbenchFact",
]
const internal = ["dist/WorkbenchChart.js", "src/ReadModel", "internal"]
const artifacts = directory(resolve(process.env.ARTIFACTS ?? join(dir, "artifacts")))
const ui = join(root, "../motive-ui")
const bins = join(root, "../../node_modules/.bin")
const fixture = (file: string) => read(join(ui, "consumer", file + ".ts"))
const source = fixture("exporter")
const app = fixture("consumer").replace('from "./exporter.js"', 'from "@proof/workbench-app"')
assert(app.includes('from "@proof/workbench-app"') && !app.includes("./exporter.js"))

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
  for (const directive of tree.typeReferenceDirectives) {
    if (directive.fileName === "node") report('reference types="node"', directive.pos)
  }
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
        (ts.isPropertyAccessExpression(callee) &&
          (callee.name.text === "require" ||
            (ts.isIdentifier(callee.expression) &&
              callee.expression.text === "require" &&
              callee.name.text === "resolve")))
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
  'module.require("node:util")',
  'require.resolve("os")',
].join("\n")
assert.deepEqual(
  nodeImports("control.cts", auditControl).map((v) => v.specifier),
  [
    'reference types="node"',
    "fs",
    "node:crypto",
    "stream",
    "path",
    "worker_threads",
    "fs/promises",
    "node:util",
    "os",
  ],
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
  const sourceFiles = filesUnder(ui, "src", /\.[cm]?[jt]sx?$/)
  const packedFiles = filesUnder(inspection, "package/dist", /\.[cm]?[jt]sx?$/)
  const scan = (base: string, files: string[]) =>
    files.flatMap((file) => nodeImports(file, read(join(base, file))))
  const violations = [...scan(ui, sourceFiles), ...scan(inspection, packedFiles)]
  const report = {
    sourceFiles,
    sourceCount: sourceFiles.length,
    packedFiles,
    packedCount: packedFiles.length,
    violations,
  }
  json(join(artifacts, "node-imports.json"), report)
  assert.deepEqual(violations, [], "Node dependency in UI code: " + JSON.stringify(violations))
  return report
}

function declarations(cwd: string, label: string) {
  const dist = join(cwd, "dist")
  const bytes = inspectDeclarations(dist)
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
const inspection = directory(join(dir, "inspection"))
for (const name of ["motive", "motive-ui"]) {
  const cwd = join(root, "..", name)
  const dest = directory(join(dir, name))
  execute(cwd, ["pnpm", "pack", "--pack-destination", dest], join(artifacts, name + ".pack.log"))
  const files = readdirSync(dest).filter((file) => file.endsWith(".tgz"))
  assert.equal(files.length, 1)
  const archive = join(dest, files[0]!)
  const key = "@radiantops/" + name
  dependencies[key] = "file:" + archive
  const bytes = declarations(cwd, name)
  if (name === "motive-ui") {
    execute(cwd, ["tar", "-xzf", archive, "-C", inspection], join(artifacts, "extract.log"))
    const packed = join(inspection, "package")
    assert.deepEqual(inspectDeclarations(join(packed, "dist")), bytes)
    const manifest = JSON.parse(read(join(packed, "package.json")))
    assert.deepEqual(Object.keys(manifest.exports).sort(), [".", ...modules.map((name) => "./" + name)])
    assert(!JSON.stringify(manifest).includes("workspace:"))
  }
  packages.push({
    name: key,
    sha256: hash(archive),
    bytes: statSync(archive).size,
    declarations: Object.keys(bytes).length,
    ...validate(cwd, archive, name, ["--profile", "esm-only"]),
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
  'import { type Effect } from "effect"',
  'import { Query } from "@radiantops/motive"',
  'import { WorkbenchChart as W } from "@radiantops/motive-ui"',
  'import { bind, chart, handlers } from "@proof/workbench-app"',
  "declare const client: Effect.Success<ReturnType<typeof bind>>",
  "const { ResolveScrubWindow, ...withoutScrub } = handlers.activities",
]
type Rejection = [string, string, number, RegExp]
const invalid: Rejection[] = [
  [
    'const badSeq = client.send.SelectMacrostep({ seq: "12" })',
    "seq",
    2322,
    /^Type 'string' is not assignable to type 'number'\.$/,
  ],
  [
    'const badMode = client.send.SelectMode({ mode: "Scrub" })',
    "mode",
    2322,
    /^Type '"Scrub"' is not assignable to type '(?:"Diff" \| "JSON" \| "State"|"State" \| "JSON" \| "Diff")'\.$/,
  ],
  [
    'const badFocus = client.send.Focus({ id: { value: "state:" } })',
    "id",
    2322,
    /^Type '\{ value: string; \}' is not assignable to type 'SemanticId'\.\s+Property 'brand' is missing in type '\{ value: string; \}' but required in type '\{ readonly brand: unique symbol; \}'\.$/,
  ],
  [
    "client.send.ResolveWindow()",
    "ResolveWindow",
    2339,
    /Property 'ResolveWindow' does not exist on type 'Send</,
  ],
  [
    "client.send.CatchUpFailed()",
    "CatchUpFailed",
    2339,
    /Property 'CatchUpFailed' does not exist on type 'Send</,
  ],
  [
    "chart.toLayer({ activities: withoutScrub, timers: handlers.timers })",
    "activities",
    2322,
    /\n\s+Property 'ResolveScrubWindow' is missing in type .* but required in type /,
  ],
  [
    "chart.toLayer({ activities: handlers.activities, timers: {} })",
    "timers",
    2322,
    /^Type '\{\}' is not assignable to type '\{ readonly PlaybackCadence: Handler<Definition<"PlaybackCadence", \{\}, "relative">, unknown>;/,
  ],
  [
    "chart.at(W.Unfocused).select(Query.gen(function* () { return yield* W.Focused }))",
    "Query.gen(",
    2379,
    /but required in type 'StrictReadMustBeProvablyActive<"Focused", "perspective">'\.$/,
  ],
  ...internal.map<Rejection>((module) => {
    const path = "@radiantops/motive-ui/" + module
    return [
      'import("' + path + '")',
      '"' + path + '"',
      2307,
      new RegExp(
        "^Cannot find module '" +
          path.replaceAll(".", "\\.") +
          "' or its corresponding type declarations\\.$",
      ),
    ]
  }),
]
const negative = [...setup, ...invalid.map(([call]) => call)].join("\n") + "\n"
write(join(artifacts, "invalid.ts"), negative)
function diagnostics(result: ReturnType<typeof execute>, lane: Lane) {
  assert.notEqual(result.status, 0)
  const messages = result.output.trim().split(/\r?\n(?=\S+\(\d+,\d+\): error TS)/)
  const expected = invalid.flatMap(([call, token, code, pattern], i) => {
    assert(call.includes(token))
    const line = setup.length + i + 1
    const primary = { line, column: call.indexOf(token) + 1, code, pattern }
    // An incomplete handler map also leaves the layer requirements unknown.
    // Effect reports this at the call, before TypeScript identifies the field.
    if (lane !== "effect" || !call.startsWith("chart.toLayer(")) return [primary]
    return [
      {
        line,
        column: 1,
        code: 377030,
        pattern:
          /^This has unknown in the requirements channel which is not recommended\.\r?\nOnly service identifiers should appear in the requirements channel\. effect\(anyUnknownInErrorContext\)$/,
      },
      primary,
    ]
  })
  assert.equal(messages.length, expected.length, result.output)
  return expected.map(({ line, column, code, pattern }, i) => {
    const prefix = "invalid.ts(" + line + "," + column + "): error TS" + code + ": "
    assert(messages[i]!.startsWith(prefix), messages[i]!)
    const message = messages[i]!.slice(prefix.length)
    assert.match(message, pattern)
    return { line, column, code, message }
  })
}

// Resolve the require conditions during compilation as well as execution.
const commonJs = [
  'import UI = require("@radiantops/motive-ui")',
  'import app = require("@proof/workbench-app")',
  ...modules.map((key) => "import " + key + ' = require("@radiantops/motive-ui/' + key + '")'),
  "const api: typeof UI = { " + modules.join(", ") + " }",
  "const chart: typeof WorkbenchChart.chart = app.chart",
  'if (chart !== UI.WorkbenchChart.chart) throw Error("Different Workbench clients")',
  ...modules.map((key) => "if (api." + key + " !== UI." + key + ') throw Error("' + key + '")'),
].join("\n")

const exportsCheck = `
  import assert from "node:assert/strict"
  import { createRequire } from "node:module"
  const require = createRequire(import.meta.url)
  const name = "@radiantops/motive-ui"
  const esm = await import(name)
  const cjs = require(name)
  const modules = ${JSON.stringify(modules)}
  assert.deepEqual(Object.keys(esm).sort(), modules)
  assert.equal(esm, cjs)
  for (const key of modules) {
    const path = name + "/" + key
    const direct = await import(path)
    assert(Object.keys(direct).length > 0)
    assert.equal(direct, esm[key], path)
    assert.equal(require(path), cjs[key], path)
    console.log(key, "shares its ESM and CJS identity at the root and subpath")
  }
  for (const file of ${JSON.stringify(internal)}) {
    const path = name + "/" + file
    const error = { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" }
    await assert.rejects(import(path), error)
    assert.throws(() => require(path), error)
    console.log(path, "rejected by import and require")
  }
`
const manifest = {
  name: "@proof/workbench-app",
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
// Compile the UI sources against the installed core and storage tarballs as
// well. This catches declaration-emit regressions even on the compatibility compiler.
const library = directory(join(dir, "library"))
const { ["@radiantops/motive-ui"]: packedUI, ...peers } = dependencies
assert(packedUI)
install(library, {
  name: "library-proof",
  private: true,
  version: "1.0.0",
  type: "module",
  dependencies: peers,
})
const results = []
for (const lane of lanes) {
  const version = compilerVersion(lane, artifacts)
  for (const mode of ["NodeNext", "bundler"]) {
    const scope = lane + "-" + mode
    const destination = directory(join(dir, scope))
    const log = (file: string) => join(artifacts, scope + "-" + file)
    function build(cwd: string, label: string) {
      const failing = label === "negative"
      const inputs = label === "library" ? ["src"] : failing ? ["invalid.ts"] : ["index.ts", "index.cts"]
      const project = config(cwd, mode, inputs, failing ? "invalid" : "dist", failing)
      const path = join(cwd, project)
      const settings = JSON.parse(read(path))
      const options = settings.compilerOptions
      if (label === "library") options.rootDir = "src"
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
    const copy = directory(join(library, scope))
    cpSync(join(ui, "src"), join(copy, "src"), { recursive: true })
    const emitted = build(copy, "library")
    assert(Object.hasOwn(emitted, "WorkbenchChart.d.ts"))
    const exporter = directory(join(destination, "exporter"))
    install(exporter, { ...manifest, dependencies })
    const installed = join(exporter, "node_modules/@radiantops/motive-ui")
    const pkg = JSON.parse(read(join(installed, "package.json")))
    assert(!JSON.stringify(pkg).includes("workspace:"))
    assert.deepEqual(Object.keys(pkg.exports).sort(), [".", ...modules.map((name) => "./" + name)])
    write(join(exporter, "index.ts"), source)
    write(join(exporter, "index.cts"), 'import app = require("./index.js")\nexport = app\n')
    const exported = build(exporter, "exporter")
    json(join(exporter, "package.json"), {
      ...manifest,
      peerDependencies: {
        effect: dependencies.effect,
        "@radiantops/motive": pkg.peerDependencies["@radiantops/motive"],
        "@radiantops/motive-ui": pkg.version,
      },
    })
    const archive = pack(exporter, destination, "workbench-app")
    const checks = validate(exporter, archive.path, scope + "-workbench-app")
    const consumer = directory(join(destination, "consumer"))
    install(consumer, {
      name: "workbench-page",
      private: true,
      type: "module",
      version: "1.0.0",
      dependencies: { ...dependencies, "@proof/workbench-app": "file:" + archive.path },
    })
    write(join(consumer, "index.ts"), app)
    write(join(consumer, "index.cts"), commonJs)
    const consumed = build(consumer, "consumer")
    execute(consumer, ["node", "dist/index.js"], log("runtime.log"))
    execute(consumer, ["node", "dist/index.cjs"], log("commonjs.log"))
    execute(consumer, ["node", "--input-type=module", "-e", exportsCheck], log("exports.log"))
    write(join(consumer, "invalid.ts"), negative)
    const rejected = build(consumer, "negative")
    results.push({
      lane,
      version,
      mode,
      emitted,
      exported,
      consumed,
      sha256: archive.sha256,
      ...checks,
      rejected,
      runtime: true,
      exports: [".", ...modules],
      blocked: internal,
    })
    console.log(
      scope,
      "library, exporter, consumer, runtime, exports and",
      rejected.length,
      "diagnostics passed",
    )
  }
}
json(join(artifacts, "results.json"), { packages, nodeImportAudit, results })
