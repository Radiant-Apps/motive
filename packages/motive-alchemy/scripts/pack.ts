import assert from "node:assert/strict"
import { readdirSync, realpathSync, statSync } from "node:fs"
import { join, resolve, sep } from "node:path"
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

const args = process.argv.slice(2)
const modes = ["NodeNext", "bundler"]
const selectedMode = args.at(-2) === "--mode" ? args.splice(-2)[1] : undefined
if (selectedMode !== undefined) assert(modes.includes(selectedMode), "Unknown mode " + selectedMode)
const selected = args.map((name) => {
  const lane = lanes.find((key) => key === name)
  assert(lane, "Unknown compiler " + name)
  return lane
})

const workspace = resolve(root, "../..")
const dir = realpathSync(fresh("alchemy-consumer"))
assert(!dir.startsWith(realpathSync(workspace) + sep), "Install outside the workspace")
const artifacts = directory(resolve(process.env.ARTIFACTS ?? dir, "packages"))
const bins = join(workspace, "node_modules/.bin")
const fixture = (file: string) => read(join(import.meta.dirname, "../consumer", file + ".ts"))
const source = fixture("exporter")
const awsDeclarations = fixture("alchemy-beta.d")
const app = fixture("consumer").replace('from "./exporter.js"', 'from "@proof/alchemy-app"')
assert(app.includes('from "@proof/alchemy-app"') && !app.includes("./exporter.js"))

const dependencies: Record<string, string> = {
  alchemy: "2.0.0-beta.88",
  "@alchemy.run/aws": "2.0.0-beta.88",
  "@alchemy.run/cloudflare": "2.0.0-beta.88",
  "@alchemy.run/daytona": "2.0.0-beta.88",
  "@alchemy.run/docker": "2.0.0-beta.88",
  "@alchemy.run/e2b": "2.0.0-beta.88",
  "@alchemy.run/fly": "2.0.0-beta.88",
  "@alchemy.run/modal": "2.0.0-beta.88",
  "@alchemy.run/neon": "2.0.0-beta.88",
  // Alchemy exposes these optional peers in its public declarations.
  "@distilled.cloud/core": "1.0.0-rc.23",
  "@types/pg": "8.20.0",
  "@types/react": "19.3.0",
  mongodb: "6.10.0",
  mysql2: "3.24.2",
  pg: "8.22.0",
  effect: "4.2.1",
  "@effect/platform-node": "4.2.1",
  "@effect/sql-pg": "4.2.1",
  "@effect/sql-sqlite-node": "4.2.1",
  "@types/node": "26.6.12",
}
// Distilled rc.23 still requests Effect ~4.1.7. Alchemy and Motive both
// require 4.2.x and must share a single Effect runtime and type identity.
const overrides = { effect: "$effect" }
interface PackageReport {
  name: string
  version: string
  sha256: string
  bytes: number
  declarations?: Record<string, number>
  publint?: number | null
  attw?: number | null
}
const packages: PackageReport[] = []
const manifest = (path: string) => JSON.parse(read(join(path, "package.json")))
for (const name of [
  "motive",
  "motive-storage",
  "motive-cluster",
  "motive-rpc",
  "motive-ui",
  "motive-alchemy",
]) {
  const path = join(workspace, "packages", name)
  const { name: key, version } = manifest(path)
  const destination = directory(join(dir, name))
  execute(path, ["pnpm", "pack", "--pack-destination", destination], join(destination, "pack.log"))
  const files = readdirSync(destination).filter((file) => file.endsWith(".tgz"))
  assert.equal(files.length, 1)
  const archive = join(destination, files[0]!)
  dependencies[key] = "file:" + archive
  const report: PackageReport = { name: key, version, sha256: hash(archive), bytes: statSync(archive).size }
  if (name === "motive-alchemy") {
    report.declarations = inspectDeclarations(join(path, "dist"))
    report.publint = execute(
      path,
      [join(bins, "publint"), "--strict", archive],
      join(artifacts, "publint.log"),
    ).status
    report.attw = execute(
      path,
      [join(bins, "attw"), "--profile", "esm-only", archive],
      join(artifacts, "attw.log"),
    ).status
    console.log(key, "publint --strict and attw --profile esm-only passed")
  }
  packages.push(report)
}

const subpaths = [
  ".",
  "./contracts",
  "./client",
  "./platform",
  "./database",
  "./node",
  "./workbench",
  "./local",
  "./docker",
  "./aws",
  "./fly",
  "./neon",
  "./sandbox",
  "./cloudflare",
]
const browserEntries = ["index", "App", "contracts", "client"].flatMap((name) => [
  "dist/" + name + ".js",
  "dist/" + name + ".d.ts",
])
function checkInstalled(cwd: string) {
  const lock = JSON.parse(read(join(cwd, "package-lock.json")))
  for (const name of ["effect", "@distilled.cloud/core"]) {
    const key = "node_modules/" + name
    assert.deepEqual(
      Object.keys(lock.packages).filter((path) => path.endsWith(key)),
      [key],
    )
  }
  for (const [name, version] of Object.entries(dependencies)) {
    if (version.startsWith("file:")) continue
    assert.equal(manifest(join(cwd, "node_modules", name)).version, version, name)
  }
  for (const { name, version } of packages) {
    const path = join(cwd, "node_modules", name)
    const packed = manifest(path)
    assert.equal(packed.name, name)
    assert.equal(packed.version, version)
    assert(!JSON.stringify(packed).includes("workspace:"), name)
    if (name !== "@radiantops/motive-alchemy") continue
    assert.deepEqual(Object.keys(packed.exports).sort(), subpaths.toSorted())
    assert.deepEqual(packed.exports, manifest(join(workspace, "packages/motive-alchemy")).exports)
    for (const key of subpaths) {
      const entry = packed.exports[key].import
      assert(statSync(join(path, entry.types)).isFile(), key)
      assert(statSync(join(path, entry.default)).isFile(), key)
    }
    inspectDeclarations(join(path, "dist"))
    for (const [peer, version] of Object.entries(packed.peerDependencies)) {
      if (peer === "alchemy" || peer.startsWith("@alchemy.run/"))
        assert.equal(dependencies[peer], version, peer)
    }
    for (const file of browserEntries) {
      const text = read(join(path, file))
      assert.doesNotMatch(text, /["'`](?:node:|alchemy(?:\/|["'`])|@alchemy\.run\/)/, file)
      assert.doesNotMatch(text, /MOTIVE_GATEWAY_SECRET|x-motive-gateway-token/i, file)
    }
  }
}

const setup = [
  'import * as MotiveAlchemy from "@radiantops/motive-alchemy"',
  'import * as Local from "@radiantops/motive-alchemy/local"',
  'import * as Node from "@radiantops/motive-alchemy/node"',
  'import * as Sandbox from "@radiantops/motive-alchemy/sandbox"',
  'import { Effect } from "effect"',
  'import { Desk, app, chart, client, deskApp, deskBuild, surface } from "@proof/alchemy-app"',
  "declare const ticket: ReturnType<typeof client>",
  "declare const e2bVault: Sandbox.E2BVault",
  "declare const daytonaVault: Sandbox.ExternalSecretVault",
  'declare const deskClient: Effect.Success<ReturnType<Effect.Success<typeof Desk>["connect"]>>',
  'const deskTicket = deskClient.Ticket("42")',
  "const mismatchedApp = MotiveAlchemy.make({ ...deskApp, rpc: [] })",
  "const authorize = () => Effect.void",
]
type Rejection = [string, string, number]
const invalid: Rejection[] = [
  ["MotiveAlchemy.expose(surface)", "expose", 2554],
  ["MotiveAlchemy.inspect()", "inspect", 2554],
  ["MotiveAlchemy.inspect({ authorize: undefined })", "authorize", 2322],
  ["MotiveAlchemy.ops({ authorize })", "{ authorize }", 2345],
  ["MotiveAlchemy.ops({ authorizeRow: authorize })", "{ authorizeRow", 2345],
  ["MotiveAlchemy.workbench({ charts: [chart] })", "{ charts", 2345],
  ["ticket.send.Assign({ assignee: 1 })", "assignee", 2322],
  ['ticket.read("private")', '"private"', 2345],
  ["ticket.snapshot", "snapshot", 2339],
  ['import("@radiantops/motive-alchemy/dist/App.js")', '"@radiantops/motive-alchemy/dist/App.js"', 2307],
  ['Node.serve(app, { storage: { kind: "postgres", databaseUrl: "plain" } })', "databaseUrl", 2322],
  ['Node.layer(app, { storage: { kind: "postgres", databaseUrl: "plain" } })', "databaseUrl", 2322],
  [
    'Sandbox.e2b({ ttl: "30 minutes", database: Sandbox.ephemeralSqlite(), persistentVolume: "sqlite-data", vault: e2bVault })',
    "persistentVolume",
    2322,
  ],
  [
    'Sandbox.daytona({ ttl: "30 minutes", database: Sandbox.ephemeralSqlite(), persistentVolume: "sqlite-data", vault: daytonaVault })',
    "persistentVolume",
    2322,
  ],
  [
    'Sandbox.modal({ ttl: "30 minutes", database: Sandbox.ephemeralSqlite(), persistentVolume: "sqlite-data" })',
    "persistentVolume",
    2322,
  ],
  [
    'Sandbox.e2b({ ttl: "30 minutes", database: Sandbox.ephemeralSqlite(), replicas: 2, vault: e2bVault })',
    "replicas",
    2322,
  ],
  ["Local.host({ replicas: 2 })", "replicas", 2322],
  ["Desk.make({ main: import.meta.url, app: mismatchedApp }, deskBuild)", "app:", 2375],
  ['deskTicket.read("privateNotes")', '"privateNotes"', 2345],
  ["deskTicket.send.Resolve()", "Resolve", 2339],
  ["deskTicket.interrupt()", "interrupt", 2339],
  ["deskClient.Inspect", "Inspect", 2339],
]
const expected = invalid.map(([call, token, code], i) => {
  assert(call.includes(token))
  return [setup.length + i + 1, call.indexOf(token) + 1, code]
})
const rejectedSource = [...setup, ...invalid.map(([call]) => call)].join("\n") + "\n"
// For a missing property on an object literal TS7 points out the property
// (2741) and TS6 reports the argument (2345). Pin each, outside the common set.
const literals = [
  'import * as MotiveAlchemy from "@radiantops/motive-alchemy"',
  'import { surface } from "@proof/alchemy-app"',
  "MotiveAlchemy.expose(surface, {})",
  "MotiveAlchemy.inspect({})",
  'import * as Node from "@radiantops/motive-alchemy/node"',
  'Node.serveGateway({ originUrl: "https://desk.example.org" })',
]
function diagnostics(result: ReturnType<typeof execute>, lane: Lane) {
  assert.notEqual(result.status, 0)
  const rejected: number[][] = []
  const policies: number[][] = []
  for (const line of result.output.split("\n")) {
    if (!line.includes("error TS")) continue
    const match = /^(invalid|literals)\.ts\((\d+),(\d+)\): error TS(\d+):/.exec(line)
    assert(match, line)
    const target = match[1] === "invalid" ? rejected : policies
    target.push(match.slice(2).map(Number))
  }
  const byLine = (a: number[], b: number[]) => a[0]! - b[0]!
  const code = lane === "ts6" ? 2345 : 2741
  assert.match(result.output, /Property 'MotiveAppSurfacesMustMatch' is missing/)
  assert.match(result.output, /Property 'authenticateSession' is missing/)
  assert.deepEqual(rejected.sort(byLine), expected, result.output)
  assert.deepEqual(
    policies.sort(byLine),
    [
      [3, 31, code],
      [4, 23, code],
      [6, 19, code],
    ],
    result.output,
  )
  return { rejected, policies }
}

const proof = {
  name: "@proof/alchemy-app",
  type: "module",
  version: "1.0.0",
  files: ["dist"],
  types: "./dist/index.d.ts",
  exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
}
const results = []
for (const lane of selected.length ? selected : lanes) {
  const version = compilerVersion(lane, dir)
  for (const mode of selectedMode ? [selectedMode] : modes) {
    const scope = lane + "-" + mode
    const destination = directory(join(dir, scope))
    const log = (file: string) => join(artifacts, scope + "-" + file)
    function build(cwd: string, label: string, negative: true): ReturnType<typeof diagnostics>
    function build(cwd: string, label: string, negative?: false): Record<string, number>
    function build(cwd: string, label: string, negative = false) {
      const inputs = negative ? ["invalid.ts", "literals.ts"] : ["index.ts"]
      if (label === "consumer") inputs.push("inferred.ts")
      const project = config(
        cwd,
        mode,
        [...inputs, "alchemy-beta.d.ts"],
        negative ? "invalid" : "dist",
        negative,
      )
      const file = join(cwd, project)
      const settings = JSON.parse(read(file))
      const options = settings.compilerOptions
      assert.equal(options.skipLibCheck, false)
      assert(
        options.strict &&
          options.exactOptionalPropertyTypes &&
          options.composite &&
          options.declaration &&
          !options.paths,
      )
      // The host and the loopback listener probe use Node's ambient declarations.
      options.types = ["node"]
      json(file, settings)
      const result = execute(
        cwd,
        [...compiler[lane], "-p", project, "--pretty", "false"],
        log(label + ".log"),
        { failing: negative },
      )
      if (negative) return diagnostics(result, lane)
      const bytes = inspectDeclarations(join(cwd, "dist"))
      write(log(label + ".d.ts"), read(join(cwd, "dist/index.d.ts")))
      return bytes
    }

    const exporter = directory(join(destination, "exporter"))
    install(exporter, { ...proof, dependencies, overrides })
    checkInstalled(exporter)
    write(join(exporter, "index.ts"), source)
    write(join(exporter, "alchemy-beta.d.ts"), awsDeclarations)
    const exported = build(exporter, "exporter")
    // No local file references may survive the hop to the consuming project.
    json(join(exporter, "package.json"), {
      ...proof,
      peerDependencies: {
        effect: dependencies.effect,
        alchemy: dependencies.alchemy,
        "@alchemy.run/aws": dependencies["@alchemy.run/aws"],
        ...Object.fromEntries(packages.map(({ name, version }) => [name, version])),
      },
    })
    const archive = pack(exporter, destination, "alchemy-app")
    const consumer = directory(join(destination, "consumer"))
    install(consumer, {
      name: "ticket-host",
      private: true,
      type: "module",
      version: "1.0.0",
      dependencies: { ...dependencies, [proof.name]: "file:" + archive.path },
      overrides,
    })
    checkInstalled(consumer)
    const installedApp = join(consumer, "node_modules", proof.name)
    for (const file of ["dist/index.js", "dist/index.d.ts"])
      assert.equal(hash(join(installedApp, file)), hash(join(exporter, file)), file)
    write(join(consumer, "index.ts"), app)
    write(
      join(consumer, "inferred.ts"),
      `import * as Alchemy from "@radiantops/motive-alchemy"
import { chart, ticketSurface } from "@proof/alchemy-app"
import { Effect } from "effect"

export const app = Alchemy.make({
  name: "inferred",
  registrations: chart.toLayer(),
  rpc: [Alchemy.expose(ticketSurface(), { authorize: () => Effect.void })],
})
`,
    )
    write(join(consumer, "alchemy-beta.d.ts"), awsDeclarations)
    const consumed = build(consumer, "consumer")
    const runtime = execute(consumer, ["node", "dist/index.js"], log("runtime.log"))
    const observations = JSON.parse(runtime.stdout)
    assert.equal(observations.listenerReleased, true)
    assert.deepEqual(observations.hosts, ["aws", "fly", "docker", "local", "e2b", "daytona", "modal"])
    assert.deepEqual(observations.browser, {
      deniedAnonymous: true,
      position: observations.position,
      assignee: "Ada",
    })
    execute(
      consumer,
      [
        "node",
        "--input-type=module",
        "-e",
        `
        import assert from "node:assert/strict"
        await assert.rejects(import("@radiantops/motive-alchemy/dist/App.js"), {
          code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
        })
      `,
      ],
      log("exports.log"),
    )
    write(join(consumer, "invalid.ts"), rejectedSource)
    write(join(consumer, "literals.ts"), literals.join("\n") + "\n")
    const { rejected, policies } = build(consumer, "negative", true)
    results.push({
      lane,
      version,
      mode,
      exported,
      consumed,
      sha256: archive.sha256,
      rejected,
      policies,
      runtime: true,
      observations,
      privateSubpathRejected: true,
    })
    console.log(
      version,
      mode,
      "both hops, runtime, exports and",
      rejected.length + policies.length,
      "diagnostics passed",
    )
  }
}
json(join(artifacts, "results.json"), {
  packages,
  subpaths,
  browserEntries,
  overrides,
  awsDeclarationImports: {
    file: "alchemy-beta.d.ts",
    distilledCore: dependencies["@distilled.cloud/core"],
  },
  results,
})
