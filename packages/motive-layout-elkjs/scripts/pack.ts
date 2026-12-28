import assert from "node:assert/strict"
import { readdirSync, realpathSync, statSync } from "node:fs"
import { isBuiltin } from "node:module"
import { dirname, join, resolve, sep } from "node:path"
import ts from "typescript-ts6"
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

const workspace = join(root, "../..")
const repository = workspace
const dir = realpathSync(fresh("layout-elkjs-consumer"))
assert(!dir.startsWith(realpathSync(repository) + sep), "Keep consumers outside the repository")
const artifacts = directory(resolve(process.env.ARTIFACTS ?? join(dir, "artifacts")))
const provider = join(root, "../motive-layout-elkjs")
const bins = join(root, "../../node_modules/.bin")
const fixture = (file: string) => read(join(provider, "consumer", file + ".ts"))
const source = fixture("exporter")
const app = fixture("consumer").replace('from "./exporter.js"', 'from "@proof/elk-app"')
assert(app.includes('from "@proof/elk-app"') && !app.includes("./exporter.js"))

// Parse syntax so comments between tokens cannot hide an import and examples
// in comments or strings cannot trigger one. Keep triple-slash directives.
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
      (specifier.text.startsWith("node:") || isBuiltin(specifier.text))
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
  'module.require("node:os")',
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
    "node:os",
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
  const sourceFiles = filesUnder(provider, "src", /\.[cm]?[jt]sx?$/)
  const packedFiles = filesUnder(inspection, "package/dist", /\.(?:[cm]?js|d\.[cm]?ts)$/)
  const scan = (base: string, files: string[]) =>
    files.flatMap((file) => nodeImports(file, read(join(base, file))))
  const violations = [...scan(provider, sourceFiles), ...scan(inspection, packedFiles)]
  const report = {
    sourceFiles,
    sourceCount: sourceFiles.length,
    packedFiles,
    packedCount: packedFiles.length,
    violations,
  }
  json(join(artifacts, "node-imports.json"), report)
  assert.deepEqual(violations, [], "Node dependency in layout provider: " + JSON.stringify(violations))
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
for (const name of ["motive", "motive-ui", "motive-layout-elkjs"]) {
  const cwd = join(root, "..", name)
  const dest = directory(join(dir, name))
  execute(cwd, ["pnpm", "pack", "--pack-destination", dest], join(artifacts, name + ".pack.log"))
  const files = readdirSync(dest).filter((file) => file.endsWith(".tgz"))
  assert.equal(files.length, 1)
  const archive = join(dest, files[0]!)
  const key = "@radiantops/" + name
  dependencies[key] = "file:" + archive
  const item: { name: string; bytes: number; sha256: string; legal?: Record<string, string> } = {
    name: key,
    sha256: hash(archive),
    bytes: statSync(archive).size,
  }
  packages.push(item)
  console.log(key, item.bytes, "bytes", item.sha256)
  if (name !== "motive-layout-elkjs") continue

  execute(cwd, ["tar", "-xzf", archive, "-C", inspection], join(artifacts, "extract.log"))
  const packed = join(inspection, "package")
  const pkg = JSON.parse(read(join(packed, "package.json")))
  assert.equal(pkg.dependencies.elkjs, "0.12.2")
  assert.deepEqual(pkg.sideEffects, ["./dist/internal/elk-worker.js"])
  assert.deepEqual(inspectDeclarations(join(packed, "dist")), declarations(cwd, name))
  const legal = [
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "licenses/EPL-2.0.txt",
    "licenses/elkjs-0.12.2-source.txt",
  ]
  item.legal = Object.fromEntries(legal.map((file) => [file, hash(join(packed, file))]))
  for (const file of legal) assert.equal(item.legal[file], hash(join(cwd, file)), file)
  assert.equal(
    item.legal["licenses/EPL-2.0.txt"],
    "637e81f4a1b6b4079535c499fca05e238cf7605c1ff5b76d60d7da7ce96700c9",
  )
  assert.match(
    read(join(packed, "licenses/elkjs-0.12.2-source.txt")),
    /github\.com\/kieler\/elkjs\/tree\/0\.12\.2/,
  )
  assert.match(read(join(packed, "THIRD_PARTY_NOTICES.txt")), /elkjs 0\.12\.2/)
  assert.match(read(join(packed, "LICENSE")), /MIT License/)
  assert.match(
    read(join(packed, "dist/internal/elk-worker.js")),
    /import "elkjs\/lib\/elk-worker\.min\.js"/,
  )
  Object.assign(item, validate(cwd, archive, name, ["--profile", "esm-only"]))
  console.log("Four legal files verified, publint --strict and attw passed")
}
const nodeImportAudit = audit(inspection)
console.log(
  "No Node imports in",
  nodeImportAudit.sourceCount,
  "source and",
  nodeImportAudit.packedCount,
  "packed files",
)

// Each mistake must land on the offending argument or property in hop two.
const setup = [
  'import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"',
  'import type { Service } from "@radiantops/motive-ui/Layout"',
  'import { configure, layout, request } from "@proof/elk-app"',
  "declare const service: Service",
]
type Rejection = [string, string, number, RegExp]
const invalid: Rejection[] = [
  [
    'LayoutElkjs.layerWith({ algorithm: "layered" })',
    "algorithm",
    2353,
    /'algorithm' does not exist in type 'Options'/,
  ],
  [
    'configure({ requestTimeoutMs: "slow" })',
    "requestTimeoutMs",
    2322,
    /'string' is not assignable to type 'number'/,
  ],
  [
    "export const wrongInput = service.layout(42)",
    "42",
    2345,
    /not assignable to parameter of type 'LayoutRequest'/,
  ],
  [
    "export const wrongGeneration = layout(request.generation)",
    "request.generation",
    2345,
    /'LayoutGeneration' is not assignable to parameter of type 'LayoutRequest'/,
  ],
  [
    'import("@radiantops/motive-layout-elkjs/internal/translate.js")',
    '"@radiantops/motive-layout-elkjs/internal/translate.js"',
    2307,
    /Cannot find module '@radiantops\/motive-layout-elkjs\/internal\/translate\.js'/,
  ],
]
const negative = [...setup, ...invalid.map(([call]) => call)].join("\n") + "\n"
write(join(artifacts, "invalid.ts"), negative)
function diagnostics(result: ReturnType<typeof execute>) {
  const expected = invalid.map(([call, token, code], i) => {
    assert(call.includes(token))
    return [setup.length + i + 1, call.indexOf(token) + 1, code]
  })
  assert.notEqual(result.status, 0)
  const messages = result.output.trim().split(/\r?\n(?=\S)/)
  const actual = messages.map((message) => {
    const match = /^invalid\.ts\((\d+),(\d+)\): error TS(\d+):/.exec(message)
    assert(match, message)
    return match.slice(1).map(Number)
  })
  assert.deepEqual(actual, expected, result.output)
  messages.forEach((message, i) => assert.match(message, invalid[i]![3]))
  return actual
}

const manifest = {
  name: "@proof/elk-app",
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
      if (failing) return diagnostics(result)
      assert.equal(result.output.trim(), "")
      return declarations(cwd, scope + "-" + label)
    }
    const exporter = directory(join(destination, "exporter"))
    install(exporter, { ...manifest, dependencies })
    const installed = join(exporter, "node_modules/@radiantops/motive-layout-elkjs")
    const pkg = JSON.parse(read(join(installed, "package.json")))
    assert(!JSON.stringify(pkg).includes("workspace:"))
    assert.deepEqual(Object.keys(pkg.exports), [".", "./LayoutElkjs", "./internal/*"])
    assert.equal(pkg.exports["./internal/*"], null)
    write(join(exporter, "index.ts"), source)
    write(join(exporter, "index.cts"), 'import app = require("./index.js")\nexport = app\n')
    const exported = build(exporter, "exporter")
    json(join(exporter, "package.json"), {
      ...manifest,
      peerDependencies: {
        effect: dependencies.effect,
        "@radiantops/motive-ui": pkg.peerDependencies["@radiantops/motive-ui"],
        "@radiantops/motive-layout-elkjs": pkg.version,
      },
    })
    const archive = pack(exporter, destination, "elk-app")
    const checks = validate(exporter, archive.path, scope + "-elk-app")
    const consumer = directory(join(destination, "consumer"))
    const nodeOnly = scope === "ts7-NodeNext"
    install(consumer, {
      name: "diagram-page",
      private: true,
      type: "module",
      version: "1.0.0",
      dependencies: { ...dependencies, "@proof/elk-app": "file:" + archive.path },
      ...(nodeOnly
        ? {
            devDependencies: {
              "@types/node": JSON.parse(read(join(workspace, "package.json"))).devDependencies[
                "@types/node"
              ],
            },
          }
        : {}),
    })
    write(join(consumer, "index.ts"), app)
    const consumed = build(consumer, "consumer")
    execute(consumer, ["node", "dist/index.js"], log("runtime.log"))
    write(join(consumer, "exports.mjs"), read(join(provider, "consumer/exports.mjs")))
    execute(consumer, ["node", "exports.mjs"], log("exports.log"))
    // This additional check is separate from the six types: [] lanes. Node's
    // MessageEvent differs from the DOM's generic type of the same name.
    if (nodeOnly) {
      write(
        join(consumer, "node.ts"),
        'import { layout, request } from "@proof/elk-app"\nexport const diagram = layout(request)\n',
      )
      const project = config(consumer, mode, ["node.ts"], "node-only")
      const path = join(consumer, project)
      const settings = JSON.parse(read(path))
      Object.assign(settings.compilerOptions, { types: ["node"], lib: ["ES2023"] })
      json(path, settings)
      json(log("node-only.tsconfig.json"), settings)
      execute(consumer, [...compiler[lane], "-p", project, "--pretty", "false"], log("node-only.log"))
      console.log("TS7 Node-only consumer passed without DOM libraries")
    }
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
      nodeOnly,
      runtime: true,
      exports: true,
    })
    console.log(scope, "both declarations, runtime, exports and", rejected.length, "diagnostics passed")
  }
}
json(join(artifacts, "results.json"), { packages, nodeImportAudit, results })
