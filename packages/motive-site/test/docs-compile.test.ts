import { application } from "@radiantops/motive-lint/config"
import { execFileSync, spawnSync } from "node:child_process"
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import ts from "typescript-ts6"
import type { DraftCall } from "../src/lessons/charts/draft.js"
import { fullSource, previewRange } from "../src/lessons/authoring.js"
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest"
import { bundleBrowser } from "../scripts/build-site.ts"
import { createSiteCatalog } from "../src/data/catalog.js"
import { deployTargetIds, deployTargets, serverCode } from "../src/data/deployTargets.js"
import { quotedReplay } from "./quotedEscrow.js"
import { printedGate, quotedGate } from "./quotedGate.js"
import { quotedOrder } from "./quotedOrder.js"
import { paymentModule, quotedPayment } from "./quotedPayment.js"
import { quotedRollout } from "./quotedRollout.js"
import { quotedSession } from "./quotedSession.js"
import { quotedCall, quotedTicket, quotesTicket } from "./quotedTicket.js"

const catalog = createSiteCatalog()
// These pages quote parts of the chart that their plate runs. Compile each part in its place there.
const quotes = new Map([
  ["start/crash-course", quotedOrder],
  ["understand/concepts", quotedTicket],
  ["state-modeling/parallel-states", quotedGate],
])
// This page's excerpts import one another, so they compile in projects of their own.
const recovery = catalog.getLesson("run-and-observe/persistence-and-recovery")!
it("shows complete TypeScript declarations around every lesson focus", () => {
  for (const lesson of catalog.lessons)
    for (const beat of lesson.beats) {
      const { start, end } = previewRange(beat)
      const focus = beat.highlightLines[0]!.startLine
      expect(end - start).toBeGreaterThanOrEqual(Math.min(6, beat.sourceCode.split("\n").length))
      expect(start).toBeLessThan(focus)
      expect(end).toBeGreaterThanOrEqual(focus)
      const source = beat.sourceCode.split("\n").slice(start, end).join("\n")
      const result = ts.transpileModule(source, { reportDiagnostics: true })
      expect(result.diagnostics?.map((d) => [beat.playgroundExampleId, d.messageText])).toEqual([])
    }
})

it.each([["query-gen-02", "PackingListChart"]] as const)(
  "includes the imports and chart behind the %s excerpt",
  (id, name) => {
    const example = catalog.getPlaygroundExample(id)!
    const beat = catalog.getLesson(example.lessonId!)!.beats.find((item) => item.id === example.beatId)!
    const { sourceCode } = fullSource(beat, example)
    expect(sourceCode).not.toBe(beat.sourceCode)
    expect(sourceCode).toContain('from "@radiantops/motive"')
    expect(sourceCode).toContain('from "effect"')
    expect(sourceCode).toContain("const " + name + " = Statechart.make")
  },
)

for (const id of ["draft-01", "draft-02"]) {
  it.each(["complete", "cancel"] as const)(
    "runs the copied " + id + " program through %s",
    async (choice) => {
      const example = catalog.getPlaygroundExample(id)!
      const beat = catalog.getLesson(example.lessonId!)!.beats.find((item) => item.id === example.beatId)!
      const { sourceCode } = fullSource(beat, example)
      expect(sourceCode).toBe(example.sourceCode)

      const dir = mkdtempSync(join(tmpdir(), "copied-draft-"))
      onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
      symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
      const file = join(dir, "draft.ts")
      writeFileSync(file, sourceCode)
      const draft: typeof import("../src/lessons/charts/draft.js") = await import(file)
      const calls: DraftCall[] = []
      const decide = Effect.sync(() => {
        expect(calls).toEqual([{ _tag: "acquire" }])
        return choice
      })
      const snapshot = await Effect.runPromise(draft.makeDraftProgram(decide, (call) => calls.push(call)))
      expect(calls).toHaveLength(3)
      expect(calls).toContainEqual({ _tag: "acquire" })
      expect(calls).toContainEqual({
        _tag: "release",
        characters: 15,
        exit: choice === "complete" ? "Success" : "Interrupted",
      })
      expect(calls.find((call) => call._tag === "releaseGrant")).toMatchObject({
        disposition: choice === "complete" ? "Succeeded" : "Cancelled",
        commit: { seq: 2 },
      })
      expect(snapshot.at(choice === "complete" ? draft.Counted : draft.Closed)._tag).toBe("Some")
    },
  )
}

it("runs the printed checkout test from one Charging snapshot to both outcomes", async () => {
  const printed = catalog
    .getLesson("start/crash-course")!
    .proseSections.flatMap((section) => section.blocks)
    .find((block) => block._tag === "Code" && block.filename === "order-simulator.ts")
  if (printed?._tag !== "Code") throw new Error("Missing the checkout test")
  const dir = mkdtempSync(join(tmpdir(), "printed-checkout-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  const file = join(dir, "order.ts")
  writeFileSync(file, quotedOrder(printed.code) + "\nexport { testCheckout }\n")
  const { testCheckout }: { readonly testCheckout: Effect.Effect<unknown> } = await import(file)
  await expect(Effect.runPromise(testCheckout)).resolves.toEqual({
    blocked: "Unhandled",
    paid: "Done",
    failed: "Error",
  })
})

it("runs the printed CodeScan handlers to both outcomes, with one key for each run", async () => {
  const dir = mkdtempSync(join(tmpdir(), "printed-code-scan-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  for (const { blocks } of catalog.getLesson("side-effects/activities-and-invoke")!.proseSections)
    for (const block of blocks)
      if (block._tag === "Code") writeFileSync(join(dir, block.filename!), block.code)
  const file = join(dir, "run.ts")
  writeFileSync(
    file,
    `import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option, Stream } from "effect"
import { CodeScanChart, RateLimited } from "./code-scan.js"
import { CodeScanLive, Scanner } from "./code-scan-live.js"
import { perAttemptScan } from "./idempotent-attempt.js"
export { PullRequestWatchChart } from "./occurrences-and-observers.js"

const perAttempt = CodeScanChart.toLayer({ activities: { RunScan: perAttemptScan } }).pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)
const scan = (live, limited) =>
  Effect.gen(function* () {
    const keys = new Set()
    const scanner = Layer.succeed(Scanner, {
      listFiles: () =>
        limited ? Effect.fail(RateLimited.make({ reason: "429 quota" })) : Effect.succeed(["a.ts", "b.ts"]),
      checkFile: ({ idempotencyKey }) => Effect.sync(() => (keys.add(idempotencyKey), { findings: 1 })),
    })
    const end = yield* Effect.gen(function* () {
      const client = (yield* CodeScanChart.client)(Statechart.id("printed"))
      yield* client.start({ prId: "#418" })
      yield* client.send.Start({ sha: "a1b2c3" })
      return yield* client.changes.pipe(
        Stream.filter(({ configuration }) => ["Reviewed", "Failed"].includes(configuration.at(-1))),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      )
    }).pipe(Effect.provide(live.pipe(Layer.provide(scanner))))
    return { leaf: end.configuration.at(-1), value: end.value, keys: keys.size }
  })
export const program = Effect.all([scan(CodeScanLive, false), scan(perAttempt, false), scan(CodeScanLive, true)])
`,
  )
  const { program }: { readonly program: Effect.Effect<unknown> } = await import(file)
  const reviewed = { leaf: "Reviewed", value: { findings: 2 }, keys: 1 }
  await expect(Effect.runPromise(program)).resolves.toEqual([
    reviewed,
    reviewed,
    { leaf: "Failed", value: undefined, keys: 0 },
  ])
})

const workspace = fileURLToPath(new URL("../../../", import.meta.url))
const charts = fileURLToPath(new URL("../src/scenarios/charts/", import.meta.url))
const chart = (name: string) => readFileSync(join(charts, name), "utf8")

// The article quotes one rule inside the Sending state. Supply its real
// surrounding chart so `on`, the target and the producers all get checked.
function sendingRule(snippet: string) {
  const source = chart("sendChart.ts")
  const start = source.indexOf("on(Write.Done, Ready)")
  const end = source.indexOf(",\n    on(Write.Error,", start)
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  return source.slice(0, start) + snippet + source.slice(end)
}

// Excerpts that leave out part of the program around them.
const inPlace = new Map([
  ["acknowledge-step.ts", sendingRule],
  ["call.ts", quotedCall],
  ["drive.ts", quotedCall],
  ...quotedSession,
  ["replay-regression.ts", quotedReplay],
])

// Alchemy beta.88 publishes declarations for optional React, SQL and MongoDB
// peers. Install the same real peers as the packed Alchemy consumer, once for
// both compilers, without adding them to the website or its browser build.
let peers: string
beforeAll(() => {
  peers = mkdtempSync(join(tmpdir(), "motive-site-alchemy-peers-"))
  for (const file of ["package.json", "pnpm-lock.yaml"]) {
    copyFileSync(join(import.meta.dirname, "fixtures/alchemy-peers", file), join(peers, file))
  }
  execFileSync("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts", "--prefer-offline"], {
    cwd: peers,
    stdio: "pipe",
    timeout: 90_000,
  })
}, 100_000)
afterAll(() => {
  if (peers) rmSync(peers, { recursive: true, force: true })
})

// Use Workers' module exports for the names referenced by Alchemy. Installing
// the entire global Worker environment would redeclare DOM and Node globals.
const workerNames = `Ai AiGateway AiGatewayLog AiModels AiModelsSearchObject AiModelsSearchParams
  AiOptions AiSearchInstance AiSearchNamespace AnalyticsEngineDataset Artifacts
  ArtifactsCommitMetadata ArtifactsCreateRepoResult ArtifactsCreateTokenResult ArtifactsErrorCode
  ArtifactsRepo ArtifactsRepoInfo ArtifactsRepoListResult ArtifactsTokenListResult
  ArtifactsTreeEntry ArtifactsTreeEntryType BrowserRun CloudflareWorkersModule D1Database
  DispatchNamespace DurableObjectNamespace DynamicDispatchOptions ExecutionContext Fetcher Flagship
  Hyperdrive ImagesBinding KVNamespace KVNamespaceGetOptions KVNamespaceGetWithMetadataResult
  KVNamespaceListOptions KVNamespaceListResult KVNamespacePutOptions Queue R2Bucket RateLimit
  Rpc SendEmail Service Socket StreamBinding workerdResourceLimits WorkerLoader WorkerLoaderModule
  WorkerVersionMetadata Workflow`

function workerDeclarations(modules: string, write: (name: string, code: string) => void) {
  const aliases = workerNames.split(/\s+/u).map((name) => `export import ${name} = Workers.${name}`)
  write(
    "worker-globals.d.ts",
    `import * as Workers from "@cloudflare/workers-types"
declare global {
${aliases.join("\n")}
}`,
  )
  const declarations = readFileSync(join(modules, "@cloudflare/workers-types/index.d.ts"), "utf8")
  const bindings = declarations.match(/^declare module "cloudflare:(?:workers|pipelines)" \{[\s\S]*?^\}/gmu)
  expect(bindings).toHaveLength(2)
  write("worker-modules.d.cts", bindings!.join("\n"))
}

const validTargets = `import * as Database from "@radiantops/motive-alchemy/database"
import * as Docker from "@radiantops/motive-alchemy/docker"
import * as Local from "@radiantops/motive-alchemy/local"
import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import { Layer } from "effect"
import { vault } from "./vault.ts"

export const local = Local.host({ replicas: 1 })
export const docker = Docker.host({ replicas: 1 }).pipe(
  Layer.provide(Database.sqlite({ filename: "desk.sqlite" })),
)
export const e2b = Sandbox.e2b({
  ttl: "30 minutes",
  database: Sandbox.ephemeralSqlite(),
  vault,
})
export const modal = Sandbox.modal({
  ttl: "30 minutes",
  database: Sandbox.ephemeralSqlite(),
})`

function expectFailure(diagnostics: string, file: string, line: number, pattern: RegExp) {
  const error = diagnostics
    .split(/\n(?=\S.*\(\d+,\d+\): error TS)/u)
    .find((message) => message.startsWith(`${file}(${line},`))
  if (!error) throw new Error("Missing diagnostic in " + file + " at line " + line + "\n" + diagnostics)
  expect(error).toMatch(pattern)
  return error
}

describe.each(["typescript-ts6", "typescript"])("documentation consumed with %s", (compiler) => {
  function consumer() {
    // Compile as an ESM consumer of the built packages, including server-only
    // dependencies that the browser package deliberately does not import.
    const dir = mkdtempSync(join(workspace, ".docs-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const modules = join(dir, "node_modules")
    mkdirSync(join(modules, "@radiantops"), { recursive: true })
    const packages = join(workspace, "packages")
    for (const entry of readdirSync(packages, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const folder = join(packages, entry.name)
      const { name }: { readonly name: string } = JSON.parse(
        readFileSync(join(folder, "package.json"), "utf8"),
      )
      if (/^@radiantops\/[\w-]+$/u.test(name)) symlinkSync(folder, join(modules, name), "junction")
    }
    for (const name of ["alchemy", "@alchemy.run", "@effect"])
      symlinkSync(join(packages, "motive-alchemy", "node_modules", name), join(modules, name), "junction")
    for (const name of ["@cloudflare", "@distilled.cloud"])
      symlinkSync(join(workspace, "node_modules/.pnpm/node_modules", name), join(modules, name), "junction")
    const write = (name: string, text: string) => writeFileSync(join(dir, name), text)
    write("package.json", JSON.stringify({ type: "module", private: true }))
    copyFileSync(
      join(packages, "motive-alchemy/consumer/alchemy-beta.d.ts"),
      join(dir, "alchemy-beta.d.ts"),
    )
    workerDeclarations(modules, write)
    const stackFiles = [
      "*.alchemy.run.ts",
      "program-deployment-*.ts",
      "alchemy-beta.d.ts",
      "worker-globals.d.ts",
      "worker-modules.d.cts",
      "desk.ts",
      "desk.live.ts",
      "state.ts",
      "docker-sqlite.ts",
      "ticket-desk*.ts",
      "ticket-stack.ts",
      "api.ts",
      "private-adapter.d.ts",
      "vault.ts",
      "sandbox-daytona.ts",
      "modal.ts",
      "deploy-targets-check.ts",
    ]
    const compilerOptions = {
      strict: true,
      skipLibCheck: false,
      noEmit: true,
      allowImportingTsExtensions: true,
      types: ["node"],
    }
    write(
      "tsconfig.json",
      JSON.stringify({
        extends: "../tsconfig.base.json",
        compilerOptions,
        include: ["*.ts"],
        exclude: stackFiles,
      }),
    )
    const peer = (path: string) => [join(peers, "node_modules", path)]
    // Cloudflare's ContainerConfiguration, Distilled GraphQL and capnp-es
    // disagree with exact optional properties. Use standard strict mode for
    // these vendor declarations, checking every library in both projects.
    write(
      "tsconfig.stacks.json",
      JSON.stringify({
        extends: "../tsconfig.base.json",
        compilerOptions: {
          ...compilerOptions,
          noUnusedLocals: true,
          exactOptionalPropertyTypes: false,
          paths: {
            react: peer("@types/react/index.d.ts"),
            pg: peer("@types/pg/index.d.ts"),
            mongodb: peer("mongodb/mongodb.d.ts"),
            "mysql2/promise": peer("mysql2/promise.d.ts"),
          },
        },
        include: stackFiles,
      }),
    )
    const files = new Map<string, string>()
    for (const lesson of catalog.lessons) {
      for (const { blocks } of lesson.proseSections) {
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          const { code } = block
          const quoted = quotes.get(lesson.id)
          const filename = quoted && block.filename ? lesson.slug + "-" + block.filename : block.filename
          if (!filename || !/^[\w.-]+\.ts$/.test(filename) || files.has(filename))
            throw new Error(`Missing or duplicate example filename in ${lesson.id}: ${filename}`)
          files.set(filename, code)
          if (lesson === recovery) continue
          // Compile the deliberate counterexample only in the negative pass.
          if (filename !== "illegal-read.ts")
            write(
              filename,
              quoted
                ? quoted(code)
                : quotesTicket(lesson.id, filename)
                  ? quotedTicket(code)
                  : (inPlace.get(filename)?.(code) ?? quotedRollout(lesson, filename, code)),
            )
        }
      }
    }
    // Each displayed excerpt belongs to the full program opened by its link.
    // Distinct files keep similarly named exports in different beats isolated.
    const programs = new Set<string>()
    for (const example of catalog.playgroundExamples) {
      if (!/^[a-z0-9-]+$/u.test(example.id) || programs.has(example.id))
        throw new Error("Invalid or duplicate program " + example.id)
      programs.add(example.id)
      if (!example.beatId) write("program-" + example.id + ".ts", example.sourceCode)
    }
    const ui = new Map<string, string>()
    for (const lesson of catalog.lessons) {
      for (const beat of lesson.beats) {
        const example = catalog.getPlaygroundExample(beat.playgroundExampleId)
        expect(programs).toContain(beat.playgroundExampleId)
        const { sourceCode } = fullSource(beat, example)
        expect(sourceCode).toBe(example?.sourceCode)
        expect(sourceCode).toContain(beat.sourceCode)
        expect(sourceCode).toMatch(/^import /mu)
        if (
          compiler === "typescript-ts6" &&
          /from "(?:effect[/]ui|@radiantops[/]motive-ui-effect)/u.test(sourceCode)
        )
          ui.set(beat.playgroundExampleId, sourceCode)
        else write("program-" + beat.playgroundExampleId + ".ts", sourceCode)
      }
    }
    expect(files.get("browser-worker.ts")).toContain("locks: worker.navigator.locks")
    expect(files.get("server.ts")).toBe(serverCode)
    expect(deployTargetIds).toHaveLength(7)
    for (const id of deployTargetIds) {
      const { code } = deployTargets[id]
      write(id + ".alchemy.run.ts", code)
    }
    for (const filename of ["migrationV1.ts", "migrationV2.ts"])
      expect(files.get(filename)).toBe(chart(filename).trimEnd())
    for (const filename of ["ticketChart.ts", "sendChart.ts", "deskChart.ts"]) {
      expect(files.has(filename)).toBe(false)
      write(filename, chart(filename).trimEnd())
    }
    function compile(project = "tsconfig.json") {
      const result = spawnSync(
        process.execPath,
        [
          ...(compiler === "typescript-ts6" ? ["--max-old-space-size=4096"] : []),
          join(workspace, "node_modules", compiler, "bin/tsc"),
          "-p",
          join(dir, project),
          "--pretty",
          "false",
          "--noErrorTruncation",
        ],
        { cwd: dir, encoding: "utf8", timeout: 180_000 },
      )
      if (result.error) throw result.error
      return { status: result.status, diagnostics: result.stdout + result.stderr }
    }
    return { dir, write, files, compile, ui }
  }

  it("checks all seven stacks and rejects unsafe SQLite topologies", () => {
    const { write, compile } = consumer()
    write("deploy-targets-check.ts", validTargets)
    expect(compile("tsconfig.stacks.json")).toEqual({ status: 0, diagnostics: "" })
    const invalid = validTargets
      .replaceAll("replicas: 1", "replicas: 2")
      .replaceAll(
        "database: Sandbox.ephemeralSqlite(),",
        'database: Sandbox.ephemeralSqlite(),\n  persistentVolume: "sqlite-data",',
      )
    write("deploy-targets-check.ts", invalid)
    const { status, diagnostics } = compile("tsconfig.stacks.json")
    expect([1, 2]).toContain(status)
    expect(diagnostics.match(/error TS\d+:/gu)).toHaveLength(4)
    const lines = invalid.split("\n")
    const check = (fragment: string, diagnostic: RegExp, count = 1) => {
      const rows = lines.flatMap((line, i) => (line.includes(fragment) ? [i + 1] : []))
      expect(rows).toHaveLength(count)
      for (const row of rows) expectFailure(diagnostics, "deploy-targets-check.ts", row, diagnostic)
    }
    check("Local.host({ replicas: 2 })", /Type '2' is not assignable to type '1'/u)
    check("Layer.provide(Database.sqlite(", /MultiWriterDatabase[\s\S]*RequiresPostgres/u)
    check("persistentVolume:", /not assignable to type '(?:undefined|never)'/u, 2)
  }, 360_000)

  it("compiles the printed release gate as it stands, and the printed join in its place there", () => {
    const { dir, write, compile } = consumer()
    mkdirSync(join(dir, "printed"))
    write(
      "tsconfig.printed.json",
      JSON.stringify({ extends: "./tsconfig.json", include: ["printed/*.ts"] }),
    )
    write("printed/release-gate.ts", printedGate("release-gate.ts"))
    write("printed/parallel-join.ts", quotedGate(printedGate("parallel-join.ts")))
    expect(compile("tsconfig.printed.json")).toEqual({ status: 0, diagnostics: "" })
  }, 360_000)

  it("bundles the browser client and runs the documented Node entry points", async () => {
    const { dir, write, files } = consumer()
    const browser = await bundleBrowser({ ticket: join(dir, "browser-client.ts") })
    expect(browser.has("ticket.js")).toBe(true)
    for (const source of browser.values())
      expect(source).not.toMatch(/MOTIVE_GATEWAY_SECRET|x-motive-gateway-token|@alchemy\.run\//iu)
    // TypeScript resolves a .js import to a .ts source. The local Node host cannot.
    execFileSync(process.execPath, ["--experimental-strip-types", "server.ts"], {
      cwd: dir,
      stdio: "pipe",
      timeout: 10_000,
    })

    // Getting Started prints what its program logs, beside the command that runs it.
    const printed = execFileSync(process.execPath, ["main.ts"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 10_000,
    })
    const terminal = catalog
      .getLesson("start/getting-started")!
      .proseSections.flatMap(({ blocks }) => blocks)
      .find((block) => block._tag === "Code" && block.code.includes("node main.ts"))
    expect(terminal).toMatchObject({
      code: expect.stringContaining("node main.ts\n" + printed.trimEnd().replace(/^/gmu, "# ")),
    })

    // Its other excerpt says in comments what each call returns.
    write(
      "drive-results.ts",
      quotedCall(files.get("drive.ts")!) +
        `
const late = Effect.gen(function* () {
  const call = (yield* CallChart.client)(Statechart.id("call-1"))
  return yield* Effect.flip(call.send.Dial())
})
const { refused, inConnected, ended, error } = await Effect.runPromise(
  Effect.all({ driven: program, error: late }).pipe(
    Effect.map(({ driven, error }) => ({ ...driven, error })),
    Effect.provide(CallLayer),
  ),
)
console.log(JSON.stringify([refused, inConnected, ended._tag, ended.seq, error._tag]))`,
    )
    const results = execFileSync(process.execPath, ["drive-results.ts"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 10_000,
    })
    expect(JSON.parse(results)).toEqual([
      { _tag: "Refused", outcome: "Refused" },
      true,
      "Done",
      5,
      "InstanceEnded",
    ])

    // Assemble the shared Ticket chart, including its Activity and public
    // view. Importing either endpoint must leave the socket unopened.
    write("endpoints.ts", 'import "./browser-client.ts"\nimport "./gateway.ts"')
    execFileSync(process.execPath, ["--experimental-strip-types", "endpoints.ts"], {
      cwd: dir,
      stdio: "pipe",
      timeout: 10_000,
    })
  })

  it("compiles the Persistence & Recovery excerpts beside the payment they import", () => {
    const { dir, compile } = consumer()
    const excerpts = recovery.proseSections.flatMap(({ blocks }) =>
      blocks.flatMap((block) =>
        block._tag === "Code" && block.language === "ts" ? [[block.filename!, block.code] as const] : [],
      ),
    )
    // SharedWorkerGlobalScope comes from the WebWorker library, which cannot share a project with the DOM's.
    const worker = "browser-worker.ts"
    const project = (name: string, place: (filename: string, code: string) => string) => {
      mkdirSync(join(dir, name))
      const write = (file: string, text: string) => writeFileSync(join(dir, name, file), text)
      write("payment.ts", paymentModule)
      for (const [filename, code] of excerpts) write(filename, place(filename, code))
      const extended = { extends: "../tsconfig.json", exclude: [] }
      write("tsconfig.json", JSON.stringify({ ...extended, include: ["*.ts"], exclude: [worker] }))
      const compilerOptions = { lib: ["ESNext", "WebWorker"] }
      write("worker.json", JSON.stringify({ ...extended, compilerOptions, include: [worker] }))
      const found = [name, join(name, "worker.json")].flatMap((config) =>
        [...compile(config).diagnostics.matchAll(/^(\S+)\((\d+),\d+\): error (TS\d+): (.*)$/gmu)].map(
          ([, file = "", line, code, message]) => [file.split("/").at(-1) + ":" + line, code, message],
        ),
      )
      // The same Effect 4.2.1 limit that the other UI programs meet below.
      const limit = found.findIndex(([at, code]) => at === "Component.d.ts:1037" && code === "TS2589")
      expect(limit >= 0).toBe(compiler === "typescript-ts6")
      return found.filter((_, i) => i !== limit)
    }
    // With its host in place, everything the page prints compiles.
    expect(project("placed", quotedPayment)).toEqual([])
    // Copied as they are printed, the excerpts miss only the names that the page leaves to its reader.
    const printed = project("printed", (_, code) => code)
    expect(printed.map(([at, code]) => at + " " + code)).toEqual([
      "payment-panel.ts:4 TS2304",
      "payment-rpc.ts:25 TS2304",
      "payment-rpc.ts:32 TS2304",
      "provider-fence.ts:5 TS2304",
      "provider-fence.ts:15 TS2304",
    ])
    expect(
      printed.flatMap(([, , message]) => /Cannot find name '(\w+)'/u.exec(message!)?.[1] ?? []),
    ).toEqual([
      "PaymentViewHandle",
      "checkSessionStillActive",
      "verifyCaller",
      "providerSql",
      "ChargeError",
    ])
  }, 360_000)

  it("compiles every lesson program, Playground example and source exhibit and rejects illegal reads and missing auth", () => {
    const { dir, write, files, compile, ui } = consumer()
    const validAuth = `import * as Motive from "@radiantops/motive-alchemy"
import { DeskSurface } from "./desk-surface.ts"
import { requireMember } from "./policy.ts"

Motive.expose(DeskSurface, { authorize: requireMember })`
    write("deploy-auth-check.ts", validAuth)
    expect(compile()).toEqual({ status: 0, diagnostics: "" })
    // Effect 4.2.1's UI declarations exceed the stock TS6 instantiation limit.
    // Keep the entire TS7 graph intact and pin the sole TS6 diagnostic separately.
    function checkUiPeer() {
      expect([...ui.keys()]).toEqual(["nested-routing-01", "effect-ui-01", "effect-ui-02"])
      for (const [id, code] of ui) write("program-" + id + ".ts", code)
      const peer = compile()
      expect([1, 2]).toContain(peer.status)
      expect(peer.diagnostics.trim()).toMatch(
        /^[^\n]*effect[/]dist[/]ui[/]Component[.]d[.]ts[(]1037,69[)]: error TS2589: Type instantiation is excessively deep and possibly infinite[.]$/u,
      )
      for (const id of ui.keys()) rmSync(join(dir, "program-" + id + ".ts"))
    }
    if (compiler === "typescript-ts6") checkUiPeer()

    // The article invites readers to uncomment this selection. Ensure that
    // both compilers still reject precisely the documented strict read.
    const example = files.get("proof-error.ts") ?? ""
    const witness = example.replace(/\/\/ export const illegal[\s\S]*?^\/\/ \)$/mu, (block) =>
      block.replace(/^\/\/ /gmu, ""),
    )
    expect(witness).not.toBe(example)
    const select = witness.indexOf("Query.gen(", witness.indexOf("export const illegal"))
    const line = witness.slice(0, select).split("\n").length
    write("proof-error.ts", witness)
    const invalidAuth = validAuth.replace("{ authorize: requireMember }", "{}")
    write("deploy-auth-check.ts", invalidAuth)
    const packing = catalog.getPlaygroundExample("packing-02")!.sourceCode
    const sibling = files.get("illegal-read.ts")!
    expect(sibling).toContain("(yield* Collecting).items")
    const invalidProgram = packing + "\n" + sibling
    const invalidLine = invalidProgram.slice(0, invalidProgram.lastIndexOf("Query.gen(")).split("\n").length
    write("program-packing-02.ts", invalidProgram)
    const invalid = compile()
    expect([1, 2]).toContain(invalid.status)
    expect(invalid.diagnostics.match(/error TS\d+:/gu)).toHaveLength(3)
    expectFailure(
      invalid.diagnostics,
      "program-packing-02.ts",
      invalidLine,
      /StrictReadMustBeProvablyActive.*Collecting/su,
    )
    const badAuthLines = invalidAuth
      .split("\n")
      .flatMap((call, i) => (call.includes("Motive.expose") ? [i + 1] : []))
    expect(badAuthLines).toHaveLength(1)
    expectFailure(
      invalid.diagnostics,
      "deploy-auth-check.ts",
      badAuthLines[0]!,
      /Property 'authorize' is missing/u,
    )
    expectFailure(invalid.diagnostics, "proof-error.ts", line, /StrictReadMustBeProvablyActive/u)
  }, 360_000)
})

// "API" in llms-full.txt comes from LessonDefinition.symbols. Check namespace
// members against the public declarations, including type-only exports, and
// keep chart-specific receivers separate from library namespaces.
it("resolves the published API metadata against Motive 0.1.3 and the example receivers", () => {
  const entryPoints = [
    "motive/dist/index",
    "motive/dist/driver",
    "motive/dist/experimental",
    "motive-ui/dist/index",
    "motive-storage/dist/index",
    "motive-browser/dist/index",
    "motive-cluster/dist/index",
    "motive-rpc/dist/index",
    "motive-ui-effect/dist/index",
    "motive-lint/dist/index",
    "motive-rpc/dist/http",
    "motive-workbench/dist/Scrubber",
    "motive-alchemy/dist/index",
    "motive-alchemy/dist/sandbox",
  ].map((name) => join(workspace, "packages", name + ".d.ts"))
  const aliases = new Map(
    [
      ["motive-rpc/dist/http", "ViewHttpApi"],
      ["motive-workbench/dist/Scrubber", "Scrubber"],
      ["motive-alchemy/dist/index", "Motive"],
      ["motive-alchemy/dist/sandbox", "Sandbox"],
    ].map(([file, name]) => [join(workspace, "packages", file + ".d.ts"), name]),
  )
  const files = [
    ...entryPoints,
    ...["index", "ui/index", "ui/html/index", "workflow/index"].map((name) =>
      join(workspace, "node_modules/effect/dist", name + ".d.ts"),
    ),
  ]
  const charts = readdirSync(join(import.meta.dirname, "../dist/lessons"), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((f) => f.isFile() && f.parentPath.endsWith("/charts") && f.name.endsWith(".d.ts"))
    .map((f) => join(f.parentPath, f.name))
  const program = ts.createProgram([...files, ...charts], {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    types: [],
    noEmit: true,
  })
  const checker = program.getTypeChecker()
  const roots = new Map<string, ts.Symbol[]>()
  function add(name: string, symbol: ts.Symbol) {
    const list = roots.get(name) ?? []
    list.push(symbol)
    roots.set(name, list)
  }
  for (const file of [...files, ...charts]) {
    const source = program.getSourceFile(file)
    const mod = source && checker.getSymbolAtLocation(source)
    if (!mod) throw Error("Missing declaration " + file)
    const alias = aliases.get(file)
    if (alias) add(alias, mod)
    for (const symbol of checker.getExportsOfModule(mod)) add(symbol.name, symbol)
  }
  function member(symbol: ts.Symbol, key: string) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    if (target.flags & ts.SymbolFlags.Module)
      return checker.getExportsOfModule(target).find((s) => s.name === key)
    const type =
      target.flags & ts.SymbolFlags.Type
        ? checker.getDeclaredTypeOfSymbol(target)
        : checker.getTypeOfSymbol(target)
    return type.getProperty(key) ?? checker.getTypeOfSymbol(target).getProperty(key)
  }
  function resolves(symbol: ts.Symbol, parts: string[]): boolean {
    const [key, ...tail] = parts
    if (!key) return true
    const child = member(symbol, key)
    return !!child && resolves(child, tail)
  }
  const reference = new Set(catalog.getLesson("reference/overview")!.symbols)
  const declarations = new Set(
    program
      .getSourceFiles()
      .filter((f) => f.fileName.includes("/packages/motive") && f.isDeclarationFile)
      .flatMap((f) => f.text.match(/[\w$]+/gu) ?? []),
  )
  const conventions = new Set([
    "readiness.awaitReady",
    "child.key",
    "event.value",
    "event.error",
    "event.cause",
    "match.tag",
    "match.when",
    "snapshot.at",
    "snapshot.value",
    "client.send.UnlockDoor",
    "client.timeline",
    "client.changes",
    "client.awaitPresent",
    "ops.disposition",
    "ops.incident",
    "ops.interruptParked",
    "ops.listParked",
    "ops.redriveParked",
    "motive-lint",
  ])
  function valid(name: string, source: string) {
    if (name.startsWith("@")) return reference.has(name)
    if (conventions.has(name)) return true
    if (name.startsWith("motive/")) return Object.hasOwn(application.rules, name)
    const [root, ...parts] = name.split(".")
    if (!root || !parts.length) {
      const word = name.replace(/^\.|\(\)$/gu, "")
      return reference.has(word) || declarations.has(word) || roots.has(word) || source.includes(word)
    }
    if (root === "run" || root === "simulator")
      return roots.get("Simulator")!.some((s) => resolves(s, ["Simulator", ...parts]))
    // Non-exported aliases in a checked program (for example Renderer.Done)
    // are local bindings, even when another package exports a like-named type.
    if (source.includes("const " + root + " =") && source.includes(name)) return true
    const candidates = roots.get(root)
    return candidates?.some((s) => resolves(s, parts)) ?? false
  }
  const bad: string[] = []
  for (const lesson of catalog.lessons) {
    const source = lesson.beats
      .map((b) => catalog.getPlaygroundExample(b.playgroundExampleId)!.sourceCode)
      .join("\n")
    for (const name of lesson.symbols) if (!valid(name, source)) bad.push(lesson.id + " " + name)
  }
  expect(bad).toEqual([])
  for (const name of [
    "Timer.each",
    "Timer.Done",
    "Simulator.advance",
    "Simulator.advanceTo",
    "Simulator.fireTimer",
    "run.missing",
  ])
    expect(valid(name, "")).toBe(false)
}, 30000)
