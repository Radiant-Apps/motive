import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { isBuiltin } from "node:module"
import { tmpdir } from "node:os"
import { basename, join, relative, resolve } from "node:path"
import ts from "typescript-ts6"

const root = resolve(import.meta.dirname, "..")
const repo = root
const starters = ["ticket-alchemy", "browser-workbench"]
const browserPackages = [
  "motive",
  "motive-browser",
  "motive-ui",
  "motive-ui-effect",
  "motive-layout-elkjs",
  "motive-workbench",
]
// Effect allows breaking changes to unstable APIs in minor releases, and to experimental APIs in patches.
type Check = (label: string, work: () => void) => void
interface Result {
  gate: string
  passed: number
  failed: number
  files?: number
  findings?: number
}
interface Manifest {
  name: string
  version: string
  private?: boolean
  license: string
  publishConfig: unknown
  engines: unknown
  repository: unknown
  homepage: string
  bugs: { url: string }
  exports: Record<string, unknown>
  peerDependencies: Record<string, string>
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}
type Packed = Map<string, ReturnType<typeof pack>>
const effectRanges: Record<string, string> = {
  motive: "^4.2.1",
  "motive-browser": "^4.2.1",
  "motive-ui": "^4.2.1",
  "motive-layout-elkjs": "^4.2.1",
  "motive-storage": "~4.2.1",
  "motive-cluster": "~4.2.1",
  "motive-rpc": "~4.2.1",
  "motive-lint": "~4.2.1",
  "motive-alchemy": "~4.2.1",
  "motive-ui-effect": "4.2.1",
  "motive-workbench": "4.2.1",
}
const read = (file: string) => readFileSync(file, "utf8")
const manifest = (dir: string): Manifest => JSON.parse(read(join(dir, "package.json")))
const bin = (name: string) => join(root, "node_modules/.bin", name)
const results: Result[] = []

function run(cwd: string, command: string, ...args: string[]) {
  const task = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 180_000,
  })
  if (task.error) throw task.error
  if (task.status !== 0)
    throw new Error(
      [command, ...args].join(" ") +
        " exited " +
        (task.signal ?? task.status) +
        "\n" +
        task.stdout +
        task.stderr,
    )
  return task.stdout
}

// Each unit is independent. A broken package must not hide failures in other packages or gates.
function gate(name: string, visit: (check: Check, result: Result) => void) {
  const result = { gate: name, passed: 0, failed: 0 }
  const check = (label: string, work: () => void) => {
    try {
      work()
      result.passed++
    } catch (error) {
      result.failed++
      console.error("FAIL", name, label, error instanceof Error ? error.message : String(error))
    }
  }
  try {
    visit(check, result)
    assert(result.passed + result.failed > 0, "Nothing checked")
  } catch (error) {
    result.failed++
    console.error("FAIL", name, error instanceof Error ? error.message : String(error))
  }
  results.push(result)
  console.log(JSON.stringify(result))
}

function hasRequire(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    (Object.hasOwn(value, "require") || Object.values(value).some(hasRequire))
  )
}

function brokenReadmeLinks(markdown: string, files: string[]) {
  const withoutFences = markdown.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "")
  const targets = []
  // Match inline links/images (including backtick labels and empty alt text) while skipping standalone code spans.
  const token =
    /!?\[(?:[^\]\\`]|\\.|`[^`\n]*`)*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|`[^`\n]*`/g
  for (const match of withoutFences.matchAll(token)) {
    const target = match[1] ?? match[2]
    if (target) targets.push(target)
  }
  for (const match of withoutFences.matchAll(/^[ \t]{0,3}\[[^\]]+\]:[ \t]*(?:<([^>\n]+)>|(\S+))/gm)) {
    const target = match[1] ?? match[2]
    if (target) targets.push(target)
  }
  const broken = []
  for (const target of targets) {
    if (/^(?:https?:|mailto:|#)/i.test(target)) continue
    const normalized = target.split("#", 1)[0]!.split("?", 1)[0]!.replace(/^\.\//, "")
    if (normalized.length === 0 || normalized.startsWith("..") || !files.includes("package/" + normalized))
      broken.push(target)
  }
  return broken
}

function readmeLinkControl() {
  const sample = [
    "[`Kernel`](./missing.md)",
    "![](../img.png)",
    "[ref]: ../ARCHITECTURE.md#section",
    "[ok](https://motive.radiantops.com)",
    "[anchor](#top)",
    "[packed](./LICENSE)",
    "`[ignored](../code-span.md)`",
    "```md",
    "[ignored-fence](../fence.md)",
    "```",
  ].join("\n")
  assert.deepEqual(brokenReadmeLinks(sample, ["package/README.md", "package/LICENSE"]), [
    "./missing.md",
    "../img.png",
    "../ARCHITECTURE.md#section",
  ])
}

function pack(dir: string, destination: string) {
  mkdirSync(destination)
  run(dir, "pnpm", "pack", "--pack-destination", destination)
  const archives = readdirSync(destination).filter((file) => file.endsWith(".tgz"))
  assert.equal(archives.length, 1, "Expected one tarball")
  const archive = join(destination, archives[0]!)
  run(destination, "tar", "-xzf", archive)
  const unpacked = join(destination, "package")
  const pkg = manifest(unpacked)
  assert.equal(pkg.name, manifest(dir).name)
  assert.equal(pkg.name, "@radiantops/" + basename(dir))
  assert.equal(pkg.license, "MIT")
  assert.deepEqual(pkg.publishConfig, { access: "public", provenance: true })
  // CI runs the suite on exactly this version.
  assert.deepEqual(pkg.engines, { node: ">=24.12.0" })
  assert.equal(pkg.peerDependencies.effect, effectRanges[basename(dir)], "Unexpected Effect range")
  assert.deepEqual(pkg.repository, {
    type: "git",
    url: "https://github.com/Radiant-Apps/motive.git",
    directory: "packages/" + basename(dir),
  })
  assert.equal(pkg.homepage, "https://motive.radiantops.com")
  assert.equal(pkg.bugs.url, "https://github.com/Radiant-Apps/motive/issues")
  assert(!JSON.stringify(pkg).includes("workspace:"), "Unresolved workspace: dependency")
  const files = run(destination, "tar", "-tzf", archive).trim().split("\n")
  assert(files.includes("package/README.md"), "The npm page would be blank")
  const readmeBytes = statSync(join(unpacked, "README.md")).size
  assert(
    readmeBytes < 60_000,
    `${pkg.name} README.md is ${readmeBytes} bytes. Keep it under 60,000 UTF-8 bytes to avoid npm truncation.`,
  )
  const broken = brokenReadmeLinks(read(join(unpacked, "README.md")), files)
  assert.deepEqual(
    broken,
    [],
    `${pkg.name} README.md contains relative links that break on npm: ${broken.join(", ")}`,
  )
  assert(files.includes("package/LICENSE"))
  assert.equal(
    read(join(unpacked, "LICENSE")),
    read(join(root, "LICENSE")),
    pkg.name + " LICENSE must match root LICENSE",
  )
  for (const file of files) {
    if (/^package\/(?:package\.json|README\.md|LICENSE|dist\/.+\.(?:c?js|d\.c?ts))$/.test(file)) continue
    if (
      file === "package/OPERATIONS.md" &&
      (pkg.name === "@radiantops/motive-browser" || pkg.name === "@radiantops/motive-cluster")
    )
      continue
    assert.equal(pkg.name, "@radiantops/motive-layout-elkjs", file)
    assert.match(
      file,
      /^package\/(?:THIRD_PARTY_NOTICES\.txt|licenses\/(?:EPL-2\.0|elkjs-0\.12\.2-source)\.txt)$/,
    )
  }
  console.log(pkg.name, files.length, "files,", statSync(archive).size, "bytes")
  return { archive, unpacked, pkg }
}

function prohibitedBrowserImport(name: string) {
  return (
    name.startsWith("node:") ||
    isBuiltin(name) ||
    name === "alchemy" ||
    name.startsWith("alchemy/") ||
    name.startsWith("@alchemy.run/")
  )
}

function browserViolations(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest)
  assert.equal(
    "parseDiagnostics" in tree && Array.isArray(tree.parseDiagnostics)
      ? tree.parseDiagnostics.length
      : undefined,
    0,
    "Cannot parse " + file,
  )
  const violations: { file: string; line: number; column: number; specifier: string }[] = []
  function report(position: number, specifier: string) {
    const { line, character } = tree.getLineAndCharacterOfPosition(position)
    violations.push({ file, line: line + 1, column: character + 1, specifier })
  }
  for (const ref of tree.typeReferenceDirectives)
    if (ref.fileName === "node" || prohibitedBrowserImport(ref.fileName))
      report(ref.pos, 'reference types="' + ref.fileName + '"')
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
    if (specifier && ts.isStringLiteralLike(specifier) && prohibitedBrowserImport(specifier.text))
      report(specifier.getStart(tree), specifier.text)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return violations
}

function auditControl() {
  const source = [
    '/// <reference types="node" />',
    '// import "os"',
    'const example = `require("net")`',
    'import /* split */ "fs"',
    'export { default } from "node:crypto"',
    'type Reader = import("stream").Readable',
    'import path = require("path")',
    'require(/* split */ "worker_threads")',
    'import("fs/promises")',
    'module.require("node:test")',
    'import type { Provider } from "alchemy"',
    'export type { Output } from "alchemy/Output"',
    'type Target = import("@alchemy.run/aws").Providers',
    'import { connect } from "@radiantops/motive-alchemy/client"',
  ].join("\n")
  assert.deepEqual(
    browserViolations("control.cts", source).map((v) => v.specifier),
    [
      'reference types="node"',
      "fs",
      "node:crypto",
      "stream",
      "path",
      "worker_threads",
      "fs/promises",
      "node:test",
      "alchemy",
      "alchemy/Output",
      "@alchemy.run/aws",
    ],
  )
}

function sources(dir: string, pattern: RegExp) {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => pattern.test(file))
    .sort((a, b) => a.localeCompare(b))
  assert(files.length > 0, "No matching files in " + dir)
  return files.map((file) => join(dir, file))
}

function audit(files: string[], result: Result) {
  result.files = (result.files ?? 0) + files.length
  const violations = files.flatMap((file) => browserViolations(file, read(file)))
  assert(!violations.length, JSON.stringify(violations))
}

function lint(files: string[]) {
  const output = run(root, process.execPath, "packages/motive-lint/dist/cli.js", ...files)
  assert(output.includes("chart style: " + files.length + " source files checked"), output)
  console.log(output.trim())
}

// Run beside the packed install in a fresh process, with no workspace aliases.
const ticketProof = `
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { resolve } from "node:path"
import * as Node from "@radiantops/motive-alchemy/node"
import { connect } from "@radiantops/motive-alchemy/client"
import { AccessDenied } from "@radiantops/motive-rpc"
import * as Alchemy from "alchemy"
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts"
import * as Output from "alchemy/Output"
import { PlatformServices } from "alchemy/Util/PlatformServices"
import { ConfigProvider, Effect, Layer, Option, Redacted, Stream } from "effect"
import { RpcClient } from "effect/rpc"
import { targets } from "./alchemy.run.ts"
import { inspectHead } from "./src/client.ts"
import app, { MemberToken, InspectToken } from "./src/server.ts"
import { TicketChart, TicketSurface, ticketId } from "./src/ticket.ts"

const memberToken = randomBytes(32).toString("hex")
const inspectToken = randomBytes(32).toString("hex")
const tokens = Layer.merge(
  Layer.succeed(MemberToken, Redacted.make(memberToken)),
  Layer.succeed(InspectToken, Redacted.make(inspectToken)),
)
const member = RpcClient.withHeaders({ authorization: "Bearer " + memberToken })
const inspector = RpcClient.withHeaders({ authorization: "Bearer " + inspectToken })
await Effect.runPromise(Effect.gen(function* () {
  const host = yield* Node.serve(app, {
    host: "127.0.0.1", port: 0, storage: { kind: "sqlite", sqlitePath: "./proof.sqlite" },
  })
  for (const path of ["/healthz", "/readyz"]) {
    const response = yield* Effect.promise(() => fetch(host.url + path))
    assert.equal(response.status, 200)
    yield* Effect.promise(() => response.text())
  }
  const client = yield* connect([TicketSurface], host.rpcUrl)
  const ticket = client.Ticket(ticketId)
  for (const request of [
    ticket.read("status"),
    ticket.send.Assign({ assignee: "forged" }),
    member(client.Ticket("43").read("status")),
    inspector(ticket.read("status")),
    inspectHead(host.rpcUrl),
    inspectHead(host.rpcUrl, memberToken),
  ]) assert((yield* Effect.flip(request)) instanceof AccessDenied)

  const sharedToken = app.inspect.authorize(
    { operation: "headCheckpoint", payload: { chartName: TicketChart.name, instanceId: ticketId } },
    { authorization: "Bearer " + memberToken },
  ).pipe(Effect.provideService(InspectToken, Redacted.make(memberToken)))
  assert((yield* Effect.flip(sharedToken)) instanceof AccessDenied)

  assert.equal(Option.getOrThrow(yield* member(ticket.read("status"))), "Working")
  assert.equal((yield* inspectHead(host.rpcUrl, inspectToken)).seq, 1)
  const receipt = yield* member(ticket.send.Assign({ assignee: "Sam" }))
  assert.deepEqual(receipt.position, { chart: TicketChart.name, instance: ticketId, seq: 2 })
  // A different handle has no implicit write floor.
  const reader = client.Ticket(ticketId)
  const banner = yield* member(reader.read("banner", { after: receipt.position }))
  assert.deepEqual(Option.getOrThrow(banner), { id: ticketId, who: "Sam" })
  const observed = yield* member(Stream.runHead(reader.observe("banner")))
  assert.deepEqual(Option.getOrThrow(observed), banner)
  assert.equal((yield* inspectHead(host.rpcUrl, inspectToken)).seq, 2)
}).pipe(
  Effect.provide(tokens),
  Effect.scoped,
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({})),
  Effect.timeout("20 seconds"),
))
console.log("ticket ready, policies checked, assignment committed, host closed")

// Construct the local stack without applying it or reading deployment credentials.
const credentials = { TICKET_TOKEN: memberToken, INSPECT_TOKEN: inspectToken }
await Effect.runPromise(Effect.gen(function* () {
  const stack = yield* targets.local()
  const { env } = stack.resources.DeskApp.Props
  for (const name of Object.keys(credentials)) {
    const revision = yield* Output.evaluate(env[name], {}).pipe(Effect.provideContext(stack.services))
    assert(typeof revision === "string" && revision.startsWith("motive:secret:v1:"), name + " was not sealed")
  }
}).pipe(
  Effect.provideService(Alchemy.Stage, "proof"),
  Effect.provideService(Alchemy.AlchemyContext, { dev: false, adopt: false, dotAlchemy: resolve(".proof-alchemy") }),
  Effect.provideService(ArtifactStore, createArtifactStore()),
  Effect.provide(PlatformServices),
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(credentials)),
  Effect.scoped,
))
console.log("deployment built, tokens sealed")
`

// Run the programs in the motive-alchemy README beside the starter's ticket and policy.
function writeReadme(dir: string) {
  const readme = read(join(dir, "node_modules/@radiantops/motive-alchemy/README.md"))
  const blocks = [...readme.matchAll(/```ts\n(import [\s\S]*?)```/g)].map((match) => match[1])
  const names = ["readme-server.ts", "readme-client.ts", "readme-upgrade.ts"]
  assert.equal(blocks.length, names.length, "Expected a server, a client and an upgrade in the README")
  // The upgrade is only compiled. The starter has no older chart.
  writeFileSync(
    join(dir, "src/old-ticket.ts"),
    'export { TicketChart as OldTicketChart } from "./ticket.ts"\n',
  )
  for (const [i, name] of names.entries()) writeFileSync(join(dir, "src", name), blocks[i]!)
}
const readmeProof = `
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
const probe = createServer().listen(0, "127.0.0.1")
await once(probe, "listening")
const { port } = probe.address()
await new Promise((resolve) => probe.close(resolve))
for (const name of ["server", "client"]) {
  const file = "src/readme-" + name + ".ts"
  const source = readFileSync(file, "utf8")
  assert(source.includes("3000"), file + " has no port")
  writeFileSync(file, source.replace("3000", String(port)))
}
process.env.TICKET_TOKEN = randomBytes(32).toString("hex")
await import("./src/readme-server.ts")
const ready = () => fetch("http://127.0.0.1:" + port + "/readyz").then((response) => response.ok, () => false)
const deadline = Date.now() + 20_000
while (!(await ready())) {
  assert(Date.now() < deadline, "The README server did not become ready")
  await delay(100)
}
await import("./src/readme-client.ts")
const { connect } = await import("@radiantops/motive-alchemy/client")
const { AccessDenied } = await import("@radiantops/motive-rpc")
const { Effect } = await import("effect")
const { RpcClient } = await import("effect/rpc")
const { TicketSurface } = await import("./src/ticket.ts")
const other = Effect.gen(function* () {
  const client = yield* connect([TicketSurface], "ws://127.0.0.1:" + port + "/rpc")
  const read = client.Ticket("43").read("status")
  return yield* Effect.flip(RpcClient.withHeaders({ authorization: "Bearer " + process.env.TICKET_TOKEN })(read))
}).pipe(Effect.scoped)
assert((await Effect.runPromise(other)) instanceof AccessDenied, "The token opened another ticket")
console.log("README status read, other ticket refused")
process.exit(0)
`

// The generated Node image contains the bundle alone. An unresolved static
// provider import can pass a plan and still prevent the process from starting.
function checkServerBundle(dir: string) {
  const files = sources(join(dir, ".proof-alchemy", "motive"), /(?:^|\/)server\.mjs$/)
  assert.equal(files.length, 1)
  const tree = ts.createSourceFile(files[0]!, read(files[0]!), ts.ScriptTarget.Latest)
  assert.equal(
    "parseDiagnostics" in tree && Array.isArray(tree.parseDiagnostics)
      ? tree.parseDiagnostics.length
      : undefined,
    0,
    "Cannot parse generated server",
  )
  for (const node of tree.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue
    const name =
      node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) && node.moduleSpecifier.text
    if (name) assert(isBuiltin(name), "Unbundled server dependency: " + name)
  }
}

// Reuse exact third-party versions from the frozen install. A fresh CI store
// need not contain registry metadata. Every Motive edge, including transitive
// dependencies and peers, must instead resolve to a newly packed archive.
function installedCopy(key: string) {
  const modules = join(root, "node_modules")
  const direct = join(modules, key)
  return realpathSync(existsSync(direct) ? direct : join(modules, ".pnpm/node_modules", key))
}

function resolver(packed: Packed) {
  const archives = new Map([...packed.values()].map((item) => [item.pkg.name, item]))
  const overrides: Record<string, string> = {}
  function dependency(key: string, version: string) {
    if (key.startsWith("@radiantops/")) {
      const target = archives.get(key)
      assert(target, "No tarball for " + key)
      assert.equal(version, target.pkg.version, "Wrong version of " + key)
      return "file:" + target.archive
    }
    const folder = installedCopy(key)
    assert.equal(manifest(folder).version, version, "Unexpected installed version of " + key)
    return "link:" + folder
  }
  for (const { pkg } of archives.values()) {
    overrides[pkg.name] = dependency(pkg.name, pkg.version)
    for (const [key, version] of Object.entries(pkg.dependencies ?? {}))
      overrides[key] = dependency(key, version)
  }
  return { archives, overrides, dependency }
}

// Alchemy's own provider declarations do not compile without skipLibCheck. Errors in any other file count.
const providerError = /\/node_modules\/(?:@alchemy\.run|@distilled\.cloud|alchemy)\/[^(]*\(\d/

function sample(file: string, heading: string) {
  const section = read(file)
    .split("## " + heading + "\n")[1]
    ?.split("\n## ")[0]
  const block = section?.match(/^```ts\n([\s\S]*?)^```$/m)
  assert(block, "Missing TypeScript sample under " + heading + " in " + file)
  return block[1]!
}

// The UI example borrows a running ticket. Supply only its documented prerequisites.
const panelSetup = `
import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, ManagedRuntime } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { HtmlServer } from "effect/ui/html"
import { TicketChart, banner } from "./Ticket.ts"

const runtime = ManagedRuntime.make(TicketChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory)))
const client = await runtime.runPromise(Effect.gen(function* () {
  const ticket = (yield* TicketChart.client)(Statechart.id("42"))
  yield* ticket.start({ ticketId: "42" })
  yield* ticket.send.Assign({ assignee: "Sam" })
  return ticket
}))
`
const panelCheck = `
const page = await runtime.runPromise(HtmlServer.renderToHtml(Panel, {}).pipe(Effect.provide(AtomRegistry.layer)))
await runtime.dispose()
if (page.failures.length || !page.html.includes("42 Sam")) throw new Error("Unexpected Ticket panel: " + page.html)
`

// Compile the published declarations the way a strict pnpm project sees them. Each package gets
// its own project that installs the package and its peers. Nothing is hoisted, so a declaration
// that names a package missing from its own manifest cannot be resolved.
function checkIsolatedTypes(work: string, packed: Packed, check: Check) {
  const dir = join(work, "isolated-types")
  const { overrides, dependency } = resolver(packed)
  const projects = new Map<string, string>()
  for (const [name, { pkg }] of packed) {
    const project = join(dir, name)
    mkdirSync(project, { recursive: true })
    const dependencies: Record<string, string> = { [pkg.name]: dependency(pkg.name, pkg.version) }
    const keys = Object.keys(pkg.peerDependencies ?? {})
    const node = !browserPackages.includes(name)
    if (node) keys.push("@types/node")
    for (const key of keys) {
      const version = packed.get(basename(key))?.pkg.version ?? manifest(installedCopy(key)).version
      dependencies[key] = overrides[key] = dependency(key, version)
    }
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ name, private: true, type: "module", dependencies }),
    )
    const entries = Object.entries(pkg.exports).filter(([, target]) => target !== null)
    writeFileSync(
      join(project, "index.ts"),
      entries.map(([key], i) => `import type * as M${i} from "${pkg.name}${key.slice(1)}"\n`).join("") +
        `export type All = [${entries.map((_, i) => "typeof M" + i).join(", ")}]\n`,
    )
    const compilerOptions: Record<string, unknown> = {
      target: "ES2023",
      module: "NodeNext",
      types: node ? ["node"] : [],
      strict: true,
      skipLibCheck: false,
      noEmit: true,
    }
    const files = ["index.ts"]
    if (name === "motive") {
      writeFileSync(join(project, "readme.ts"), sample(join(root, "README.md"), "Assign a ticket"))
      files.push("readme.ts")
    }
    if (name === "motive-ui-effect") {
      const snippet = sample(join(root, "packages", name, "README.md"), "Borrow a running chart")
      cpSync(join(root, "packages/motive/fixtures/Ticket.ts"), join(project, "Ticket.ts"))
      writeFileSync(join(project, "readme.ts"), panelSetup + snippet + panelCheck)
      compilerOptions.allowImportingTsExtensions = true
      files.push("readme.ts")
    }
    writeFileSync(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions, files }))
    projects.set(name, project)
  }
  writeFileSync(
    join(dir, "pnpm-workspace.yaml"),
    JSON.stringify({ packages: ["*"], hoist: false, autoInstallPeers: false, overrides }),
  )
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "isolated-types", private: true }))
  run(dir, "pnpm", "install", "--offline", "--ignore-scripts", "--no-frozen-lockfile")
  assert(!existsSync(join(dir, "node_modules/.pnpm/node_modules")), "Dependencies were hoisted")
  for (const [name, project] of projects)
    check(name, () => {
      const tsc = join(root, "node_modules/typescript/bin/tsc")
      const task = spawnSync(process.execPath, [tsc, "--listFiles", "--pretty", "false"], {
        cwd: project,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      })
      assert(task.status !== null, "The compiler did not finish")
      const output = task.stdout
      const errors = output
        .split("\n")
        .filter((line) => /error TS\d+/.test(line) && !providerError.test(line))
      assert.deepEqual(errors, [])
      const dist = join(realpathSync(join(project, "node_modules/@radiantops", name)), "dist")
      assert(output.includes(join(dist, "index.d.ts")), "The packed declarations were not compiled")
      if (name === "motive" || name === "motive-ui-effect") {
        assert(output.includes(join(project, "readme.ts")), "README sample was not compiled")
        const stdout = run(project, process.execPath, "readme.ts")
        if (name === "motive") assert.equal(stdout.trim(), "Sam")
        console.log(name, "README sample compiled and ran")
      }
    })
}

function checkStarter(name: string, work: string, packed: Packed) {
  const dir = join(work, name)
  cpSync(join(root, "starters", name), dir, {
    recursive: true,
    filter: (file) =>
      !/(?:^|\/)(?:node_modules|dist|\.local|\.alchemy|\.proof-alchemy|\.env(?:\..*)?|[^/]+\.sqlite(?:-\w+)?)$/.test(
        file,
      ),
  })
  // A copy must not offer its database, its deployment state or its secrets to Git. The ignore file
  // of whoever runs this must not hide a missing rule, and a rule must not hide the project.
  run(dir, "git", "init", "--quiet", "--template=")
  const git = (...args: string[]) => run(dir, "git", "-c", "core.excludesFile=/dev/null", ...args)
  const keep = [
    ".gitignore",
    "README.md",
    "package.json",
    "tsconfig.json",
    "src/ticket.ts",
    name === "ticket-alchemy" ? "alchemy.run.ts" : "index.html",
  ]
  const secret = ["node_modules/x", "dist/x", ".env", ".env.local", "app.tsbuildinfo"]
  if (name === "ticket-alchemy")
    secret.push(
      ".alchemy/state/x.json",
      "ticket.sqlite",
      "ticket.sqlite-wal",
      "ticket.sqlite-shm",
      "ticket.sqlite-journal",
    )
  assert.deepEqual(
    git("check-ignore", "--no-index", ...secret, ...keep)
      .trim()
      .split("\n"),
    secret,
  )
  const pkg = manifest(dir)
  const { archives, overrides, dependency } = resolver(packed)
  for (const group of [pkg.dependencies, pkg.devDependencies]) {
    for (const [key, version] of Object.entries(group)) {
      overrides[key] = dependency(key, version)
      if (key.startsWith("@radiantops/")) group[key] = overrides[key]
    }
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2))
  writeFileSync(join(dir, "pnpm-workspace.yaml"), JSON.stringify({ packages: ["."], overrides }))
  run(dir, "pnpm", "install", "--offline", "--ignore-scripts", "--no-frozen-lockfile")
  for (const key of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (!key.startsWith("@radiantops/")) continue
    const installed = realpathSync(join(dir, "node_modules", key))
    assert.equal(
      manifest(installed).version,
      archives.get(key)!.pkg.version,
      "Unexpected release of " + key,
    )
    assert(
      !relative(dir, installed).startsWith("..") && !existsSync(join(installed, "src")),
      key + " resolved outside the packed install",
    )
    assert(existsSync(join(installed, "dist/index.d.ts")), "Missing declarations for " + key)
  }
  if (name === "ticket-alchemy") writeReadme(dir)
  const tsc = join(dir, "node_modules/typescript/bin/tsc")
  assert.equal(run(dir, process.execPath, tsc, "--version").trim(), "Version 7.0.2")
  const files = new Set(run(dir, process.execPath, tsc, "--noEmit", "--listFiles").split(/\r?\n/))
  for (const file of sources(join(dir, "src"), /\.ts$/)) assert(files.has(file), "Not compiled: " + file)
  if (name === "ticket-alchemy") {
    for (const file of ["alchemy.run.ts", "alchemy-beta.d.ts", "src/desk.ts", "src/desk.live.ts"])
      assert(files.has(join(dir, file)), "Not compiled: " + file)
    const adapter = realpathSync(join(dir, "node_modules/@radiantops/motive-alchemy"))
    for (const target of ["platform", "database", "client", "local", "docker", "aws", "fly"])
      assert(files.has(join(adapter, "dist", target + ".d.ts")), "Missing packed target " + target)
    // The deployment providers pull in incompatible optional declarations.
    // Check the standalone application and its dependencies in full.
    run(dir, process.execPath, tsc, "-p", "tsconfig.app.json", "--skipLibCheck", "false")
    const output = run(dir, process.execPath, "--input-type=module", "--eval", ticketProof)
    assert(output.includes("ticket ready, policies checked, assignment committed, host closed"))
    assert(output.includes("deployment built, tokens sealed"))
    checkServerBundle(dir)
    const example = run(dir, process.execPath, "--input-type=module", "--eval", readmeProof)
    assert.match(example, /^Working$/m)
    assert(example.includes("README status read, other ticket refused"))
    console.log(
      "ticket-alchemy ready, policies checked, assignment committed, bundle, secret capture and README checked",
    )
  } else {
    const installed = readdirSync(join(dir, "node_modules/.pnpm"))
    assert.deepEqual(
      installed.filter((name) => /^@(?:effect\+sql|radiantops\+motive-(?:storage|cluster))/.test(name)),
      [],
      "A browser application installed the SQL storage packages",
    )
    assert(installed.some((name) => name.startsWith("@radiantops+motive-ui@")))
    run(dir, process.execPath, "node_modules/vite/bin/vite.js", "build")
    const dist = join(dir, "dist")
    const page = read(join(dist, "index.html"))
    const assets = readdirSync(join(dist, "assets"))
    const entry = assets.find((file) => file.endsWith(".js") && page.includes(file))
    const worker = assets.find((file) => /^worker-.*\.js$/.test(file))
    assert(entry && worker, "Expected both a browser entry and a bundled SharedWorker")
    assert(read(join(dist, "assets", entry)).includes(worker), "Browser bundle lost its SharedWorker")
    for (const file of assets.filter((file) => file.endsWith(".js"))) {
      const code = read(join(dist, "assets", file))
      assert(!code.includes("__vite-browser-external"), "Browser external in " + file)
      assert(!/\b(?:from|import)\s*(?:\(\s*)?["']node:/.test(code), "Node import in " + file)
    }
    console.log("browser-workbench built", entry, worker)
  }
}

const privatePatterns = {
  "local home path": /(?:^|[\s"'`(])\/(?:home|Users)\/[A-Za-z0-9._-]+/,
  "tailnet hostname": /\b[a-z0-9-]+\.ts\.net\b/i,
  "local state directory": /(?:^|[\s"'`(~])\.local\/state\//i,
  "private address": /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/,
}

function* walk(dir = "."): Generator<string> {
  const base = dir === "." ? repo : join(repo, dir)
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const file = dir === "." ? entry.name : join(dir, entry.name)
    if (entry.isFile()) yield file
    else if (
      entry.isDirectory() &&
      ![".git", ".jj", "node_modules", "dist", ".local", "dist-site"].includes(entry.name)
    )
      yield* walk(file)
  }
}

function hygiene(check: Check, result: Result) {
  const files = existsSync(join(repo, ".git"))
    ? run(repo, "git", "ls-files", "-z").split("\0").filter(Boolean)
    : [...walk()]
  result.findings = 0
  for (const file of files)
    check(file, () => {
      const findings = []
      for (const [index, line] of read(join(repo, file)).split(/\r?\n/).entries()) {
        const kinds = Object.entries(privatePatterns)
          .filter(([, pattern]) => pattern.test(line))
          .map(([kind]) => kind)
        if (kinds.length) findings.push(file + ":" + (index + 1) + " " + kinds.join(", "))
      }
      result.findings = (result.findings ?? 0) + findings.length
      if (findings.length) throw new Error("\n" + findings.join("\n"))
    })
}

function release(work: string) {
  const workspace = readdirSync(join(root, "packages"))
    .filter((name) => existsSync(join(root, "packages", name, "package.json")))
    .sort((a, b) => a.localeCompare(b))
  const packages: string[] = []
  const packed: Packed = new Map()
  gate("publint", (check) => {
    check("readme link controls", readmeLinkControl)
    for (const name of workspace) {
      const dir = join(root, "packages", name)
      if (manifest(dir).private === true) continue
      packages.push(name)
      check(name, () => {
        const item = pack(dir, join(work, name))
        packed.set(name, item)
        run(root, bin("publint"), "--strict", item.archive)
      })
    }
  })
  gate("attw", (check) => {
    for (const name of packages)
      check(name, () => {
        const item = packed.get(name)
        assert(item, "Packing failed")
        const profile = hasRequire(item.pkg.exports) ? [] : ["--profile", "esm-only"]
        run(root, bin("attw"), ...profile, item.archive)
        console.log(item.pkg.name, profile[1] ?? "full")
      })
  })
  gate("browser", (check, result) => {
    result.files = 0
    check("audit controls", auditControl)
    const auditTree = (dir: string) => audit(sources(dir, /\.[cm]?[jt]sx?$/), result)
    for (const name of browserPackages) {
      check(name + "/src", () => auditTree(join(root, "packages", name, "src")))
      check(name + "/dist", () => auditTree(join(packed.get(name)!.unpacked, "dist")))
    }
    // These packages also ship Node tooling. Audit their browser entry points separately.
    for (const [pkg, entries] of Object.entries({
      "motive-alchemy": ["index", "App", "contracts", "client"],
      "motive-lint": ["graph"],
    })) {
      check(pkg + "/src", () =>
        audit(
          entries.map((name) => join(root, "packages", pkg, "src", name + ".ts")),
          result,
        ),
      )
      check(pkg + "/dist", () => {
        const dist = join(packed.get(pkg)!.unpacked, "dist")
        audit(
          entries.flatMap((name) => [join(dist, name + ".js"), join(dist, name + ".d.ts")]),
          result,
        )
      })
    }
    check("browser-workbench", () => auditTree(join(root, "starters/browser-workbench/src")))
    check("ticket-alchemy/client", () =>
      audit(
        ["client.ts", "ticket.ts"].map((file) => join(root, "starters/ticket-alchemy/src", file)),
        result,
      ),
    )
  })
  gate("motive-lint", (check) => {
    // Default CLI discovery also includes negative test fixtures. Check every
    // package's source tree, including private applications, and both starters.
    for (const name of workspace)
      check(name, () => lint(sources(join(root, "packages", name, "src"), /\.[cm]?tsx?$/)))
    for (const name of starters)
      check(name, () => {
        const dir = join(root, "starters", name)
        const files = sources(join(dir, "src"), /\.[cm]?tsx?$/)
        if (name === "ticket-alchemy") files.push(join(dir, "alchemy.run.ts"))
        lint(files)
      })
  })
  gate("isolated types", (check) => checkIsolatedTypes(work, packed, check))
  gate("starters", (check) => {
    for (const name of starters) check(name, () => checkStarter(name, work, packed))
  })
}

const args = process.argv.slice(2)
if (args.length === 0) {
  const base = resolve(process.env.ARTIFACTS ?? tmpdir())
  mkdirSync(base, { recursive: true })
  const work = mkdtempSync(join(base, "motive-release-"))
  try {
    release(work)
  } finally {
    if (process.env.ARTIFACTS) console.log("Release artifacts", work)
    else rmSync(work, { recursive: true, force: true })
  }
} else assert.deepEqual(args, ["--only", "hygiene"], "Usage: verify-release.ts [--only hygiene]")
gate("hygiene", hygiene)
const failed = results.filter((result) => result.failed > 0).length
console.log(JSON.stringify({ passed: results.length - failed, failed, results }))
process.exitCode = failed ? 1 : 0
