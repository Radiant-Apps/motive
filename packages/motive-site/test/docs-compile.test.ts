import { entrySnippet, entrySource } from "./entrySnippet.js"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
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
import { listenerRules } from "../src/demos/ModeledErrorExplorables.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { deployTargetIds, deployTargets, serverCode } from "../src/data/deployTargets.js"

const catalog = createSiteCatalog()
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

it.each([
  ["call-11", "CallChart"],
  ["call-12", "CallChart"],
  ["checkout-05", "CheckoutChart"],
] as const)("includes the imports and chart behind the %s excerpt", (id, name) => {
  const example = catalog.getPlaygroundExample(id)!
  const beat = catalog.getLesson(example.lessonId!)!.beats.find((item) => item.id === example.beatId)!
  const { sourceCode } = fullSource(beat, example)
  expect(sourceCode).not.toBe(beat.sourceCode)
  expect(sourceCode).toContain('from "@radiantops/motive"')
  expect(sourceCode).toContain('from "effect"')
  expect(sourceCode).toContain("const " + name + " = Statechart.make")
})

for (const id of ["draft-01", "draft-02"]) {
  it.each(["complete", "cancel"] as const)(
    "runs the copied " + id + " program through %s",
    async (choice) => {
      const example = catalog.getPlaygroundExample(id)!
      const { sourceCode } = example
      expect(example.beatId).toBeUndefined()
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

it.each([
  ["entry()", "EntryExitNeedsActions"],
  ["entry().when(() => true)", "GuardNotAllowed"],
] as const)("rejects %s at assembly on Working", async (row, law) => {
  const block = catalog
    .getLesson("actions/entry")!
    .proseSections[0]!.blocks.find((b) => b._tag === "Code" && b.filename === "entry-ticket.ts")
  if (block?._tag !== "Code") throw new Error("Missing TicketChart")
  const dir = mkdtempSync(join(tmpdir(), "invalid-entry-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  const file = join(dir, "ticket.ts")
  writeFileSync(file, block.code.replace("entry()", row + ", entry()"))
  await expect(import(file)).rejects.toMatchObject({ _tag: law, detail: "Working" })
})

const topologyPrograms = catalog
  .getLesson("understand/state-topology-and-history")!
  .proseSections.flatMap((section) => section.blocks)
  .filter((block) => block._tag === "Code")
const deskSource = topologyPrograms.find((block) => block.filename === "release-desk.ts")!.code
const draftSource = topologyPrograms.find((block) => block.filename === "draft-session.ts")!.code
function withInitial(target: string) {
  return deskSource.replace("initial: () => LegalReview,", "initial: () => " + target + ",")
}

it.each([
  ["direct child", withInitial("Reviewing"), "InitialMustBeDeepDescendant"],
  ["history", withInitial("DeepDesk"), "InitialMustBeDeepDescendant"],
  ["same region", withInitial("[LegalQueue, LegalReview]"), "TargetsMustBeOrthogonal"],
  [
    "parallel owner",
    deskSource.replace(
      "ShallowDesk, DeepDesk])",
      "ShallowDesk, DeepDesk], { initial: () => LegalReview })",
    ),
    "OnlyCompoundTakesInitial",
  ],
  [
    "shallow descent",
    draftSource
      .replace("this, () => Editing)", "this, () => Overview)")
      .replace('("Outline")', '("Outline", { label: Schema.String })'),
    "ShallowHistoryRequiresDefault",
  ],
  [
    "fallback producer",
    draftSource.replace("this, () => Editing)", "this, () => Body)"),
    "HistoryFallbackNeedsProducer",
  ],
] as const)("rejects invalid topology at assembly for %s", async (_, source, law) => {
  const dir = mkdtempSync(join(tmpdir(), "invalid-topology-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  const file = join(dir, "invalid.ts")
  writeFileSync(file, source)
  await expect(import(file)).rejects.toMatchObject({ _tag: law })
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

const targetImports = `import * as Database from "@radiantops/motive-alchemy/database"
import * as Docker from "@radiantops/motive-alchemy/docker"
import * as Local from "@radiantops/motive-alchemy/local"
import * as Fly from "@radiantops/motive-alchemy/fly"
import * as Neon from "@radiantops/motive-alchemy/neon"
import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import { Layer } from "effect"
import { vault } from "./vault.ts"

export const multi = Fly.service({
  region: "iad", replicas: 2,
}).pipe(Layer.provide(Neon.postgres({
  projectName: "desk", pgVersion: 18,
})))`

const validTargets = `${targetImports}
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
  it("compiles standalone Guards programs and checks the rejected rules in their source states", () => {
    const dir = mkdtempSync(join(import.meta.dirname, "../.guards-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const blocks = catalog
      .getLesson("events-and-transitions/guards")!
      .proseSections.flatMap((s) => s.blocks)
    const listings = blocks.filter((b) => b._tag === "Code")
    const programs = listings.filter((b) => b.filename)
    const excerpts = listings.filter((b) => !b.filename)
    const chart = programs.find((b) => b.filename === "door-access.ts")!
    expect(programs).toHaveLength(5)
    expect(excerpts).toHaveLength(3)
    const [rules, predicates, audit] = excerpts
    for (const { code } of [rules!, audit!]) expect(chart.code).toContain(code.replace(/^/gmu, "    "))
    const [callback, ...queries] = predicates!.code.split("\n")
    expect(queries).toHaveLength(7)
    expect(chart.code).toContain(queries.join("\n"))
    // Give the inline example its real Rules.of context for contextual typing.
    const rule = "on(EnterPin, Unlocked, sessionData).when(supervisorOverride)"
    expect(chart.code).toContain(rule)
    writeFileSync(join(dir, "inline.ts"), chart.code.replace(rule, callback!))
    expect(programs.find((b) => b.filename === "operational.ts")!.code).toContain("shift: Schema.String")
    for (const { filename, code } of programs) {
      expect(analyzeChartStyleSource(filename!, code)).toEqual([])
      expect(code).not.toMatch(/from ["']\.|@ts-|\bdeclare\b/u)
      writeFileSync(join(dir, filename!), code)
    }
    const compile = () =>
      spawnSync(
        process.execPath,
        [
          join(workspace, "node_modules", compiler, "bin/tsc"),
          "-p",
          ".",
          "--pretty",
          "false",
          "--noErrorTruncation",
        ],
        { cwd: dir, encoding: "utf8", timeout: 90_000 },
      )
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          types: [],
          target: "ES2023",
          module: "NodeNext",
          moduleDetection: "force",
        },
        include: ["*.ts"],
      }),
    )
    const valid = compile()
    expect([valid.status, valid.stdout, valid.stderr]).toEqual([0, "", ""])
    const file = "door-access.ts"
    const source = readFileSync(join(dir, file), "utf8")
    const rows = source.split("\n").flatMap((line, i) => (line.includes("// on(") ? [i + 1] : []))
    const expected = [
      /StrictReadMustBeProvablyActive<"Unlocked", "rule, before any later .when">/u,
      /StrictReadMustBeProvablyActive<"Unlocked", "guard">/u,
      /StrictReadMustBeProvablyActive<"Unlocked", "rule, before any later .when">/u,
      /ActiveGuardIsVacuous.*"Operational"/u,
      /InactiveGuardIsImpossible.*"Operational"/u,
      /UseActiveOrInactive/u,
      /StateCannotComplete/u,
    ]
    expect(rows).toHaveLength(expected.length)
    writeFileSync(join(dir, file), source.replaceAll("// on(", "on("))
    const invalid = compile()
    expect([1, 2]).toContain(invalid.status)
    expect(invalid.stdout.match(/error TS\d+:/gu)).toHaveLength(expected.length)
    rows.forEach((row, i) => expectFailure(invalid.stdout, file, row, expected[i]!))
  }, 120_000)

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
        include: ["*.ts", "migrations/*.ts", "settlement/*.ts"],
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
    mkdirSync(join(dir, "migrations"))
    mkdirSync(join(dir, "settlement"))
    const files = new Map<string, string>()
    const ui = new Map<string, string>()
    write("triage.ts", readFileSync(join(import.meta.dirname, "../src/demos/effectUi/model.ts"), "utf8"))
    for (const lesson of catalog.lessons) {
      for (const { blocks } of lesson.proseSections) {
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          const { filename, code } = block
          // The Guards excerpts are checked in their enclosing module above.
          if (!filename && lesson.id === "events-and-transitions/guards") continue
          if (block.excerpt) {
            // Only the surrounding indentation changes in the standalone module.
            const unindent = (source: string) => source.replace(/^ +/gmu, "")
            if (!unindent(code).includes(unindent(block.excerpt)))
              throw new Error(`Displayed rule missing from ${filename}`)
          }
          if (filename === "packing-queries.ts" && lesson.id === "data-and-queries/queries") {
            // Preserve the reading order of the four excerpts from the query module.
            files.set(filename, [files.get(filename), code].filter(Boolean).join("\n\n"))
            continue
          }
          // Compile each excerpt in the full manuscript module that contains it.
          if (
            !filename &&
            lesson.id === "resource-boundaries/durable-keys-and-resource-input" &&
            lesson.proseSections.some(({ blocks }) =>
              blocks.some(
                (module) =>
                  module._tag === "Code" &&
                  module.filename &&
                  module.code.replaceAll(/^[ \t]+/gmu, "").includes(code.replaceAll(/^[ \t]+/gmu, "")),
              ),
            )
          )
            continue
          if (!filename && lesson.id === "run-and-observe/persistence-and-recovery") {
            // Each inline fragment is checked in its actual module below.
            if (
              !lesson.proseSections.some((section) =>
                section.blocks.some((b) => b._tag === "Code" && b.filename && b.code.includes(code)),
              )
            )
              throw new Error("Missing persistence excerpt in runnable source: " + code)
            continue
          }
          // Check the wiring excerpts in context, including the host's Layer requirements.
          if (
            !filename &&
            lesson.id === "run-and-observe/engines" &&
            catalog.playgroundExamples.some((e) => e.lessonId === lesson.id && e.sourceCode.includes(code))
          )
            continue
          if (!filename || !/^[\w.-]+\.ts$/.test(filename) || files.has(filename))
            throw new Error(`Missing or duplicate example filename in ${lesson.id}: ${filename}`)
          files.set(filename, code)
          if (
            compiler === "typescript-ts6" &&
            /from "(?:effect[/]ui|@radiantops[/]motive-ui-effect)/u.test(code)
          ) {
            ui.set(filename, code)
            continue
          }
          // Keep relative imports confined to the files readers can copy from this lesson.
          if (lesson.id === "capacity-and-settlement/resource-settlement-and-retention") {
            write("settlement/" + filename, code)
            continue
          }
          if (lesson.id === "versioning-and-migrations/migrations") {
            write("migrations/" + filename, code)
            continue
          }
          write(
            filename,
            filename === "acknowledge-step.ts" ? sendingRule(code) : entrySnippet(filename, code),
          )
        }
      }
    }
    const tracing = catalog.getLesson("observability/provenance-causation-and-tracing")!
    const listings = tracing.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
    expect(listings).toHaveLength(12)
    for (const block of listings) {
      expect(block.language).toBe("ts")
      expect(readFileSync(join(dir, block.filename!), "utf8")).toBe(block.code)
      expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
    }
    expect(files.get("step-meta.ts")).toContain('import type { StepMeta } from "@radiantops/motive/driver"')
    expect(files.get("ticket-birth.ts")).toContain("const rules = Rules.of<typeof Ticket>()")
    expect(files.get("ticket-owner.ts")).toContain("after: receipt.position")
    expect(files.get("resume-ticket.ts")).toContain("after: { seq: current.seq }")
    expect(files.get("signal-timer.ts")).toContain(
      'SignalChart.toLayer({\n  timers: { ClearanceExpiry: () => "30 seconds" },\n})',
    )
    // Check inline calls in the same scope, including the type before yielding the Effect.
    const hub = files.get("packing-queries.ts")!
    write(
      "packing-queries.ts",
      hub +
        `

import { Simulator, type StatechartEngine } from "@radiantops/motive"
import { Effect } from "effect"
declare const client: Motive.Statechart.Client<typeof PackingListChart>
export const current: Effect.Effect<Option.Option<number>, StatechartEngine.SnapshotError> = client.read(count)
export const optionalChild = Query.option(Query.substate(PackingList))
const p = PackingListChart.at(Collecting)
const { snapshot } = Effect.runSync(Simulator.make(PackingListChart, {
  input: { orderId: "order-123", initialItems: [] },
}))
if (p.isPresent(snapshot)) {
  const direct: number = count(snapshot)
}
`,
    )
    for (const name of [
      "count-draft.ts",
      "draft-incident.ts",
      "payment-gateway.ts",
      "document-policy.ts",
      "document-delegation.ts",
      "document-slot.ts",
      "document-claim.ts",
      "split-order.ts",
      "live-gateway.ts",
      "emit-receipt.ts",
      "emit-or-raise.ts",
      "update-explicit.ts",
      "update-timer.ts",
      "update-order.ts",
      "update-ancestor.ts",
      "update-exit.ts",
      "update-guard.ts",
      "update-severity.ts",
      "export-mail.ts",
      "entry-newborn-send.ts",
      "family-mail.ts",
      "simulation-door.ts",
      "start-door.ts",
      "branch-door.ts",
      "trace-rules.ts",
      "fork-door.ts",
      "publish-job.ts",
      "review-join.ts",
      "audit-batch.ts",
      "child-jobs.ts",
      "mail-retry.ts",
      "render-emissions.ts",
      "separate-channels.ts",
      "family-emissions.ts",
      "ordered-retry-export.ts",
      "coordinator.ts",
      "score-workers.ts",
      "publish-revision.ts",
      "events.ts",
      "invoice-chart.ts",
      "approvals-namespace.ts",
      "approvals-client.ts",
      "approvals-simulator.ts",
      "deployment-rollout.ts",
      "state-fields.ts",
      "traffic-band.ts",
      "deployment-init.ts",
      "parallel-init.ts",
      "promote-canary.ts",
      "rollout-producers.ts",
      "single-deadline.ts",
      "deadline-aliases.ts",
      "session.ts",
      "deadline-binding.ts",
    ]) {
      const source = files.get(name)!
      expect(readFileSync(join(dir, name), "utf8")).toBe(source)
      expect(analyzeChartStyleSource(name, source)).toEqual([])
    }
    // Each displayed excerpt belongs to the full program opened by its link.
    // Distinct files keep similarly named exports in different beats isolated.
    const beatPrograms = new Set(
      catalog.lessons.flatMap((lesson) => lesson.beats.map((beat) => beat.playgroundExampleId)),
    )
    const programs = new Set<string>()
    for (const example of catalog.playgroundExamples) {
      if (!/^[a-z0-9-]+$/u.test(example.id) || programs.has(example.id))
        throw new Error("Invalid or duplicate program " + example.id)
      programs.add(example.id)
      if (!beatPrograms.has(example.id)) write("program-" + example.id + ".ts", example.sourceCode)
    }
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
    for (const name of [
      "order.ts",
      "crash-boundary.ts",
      "receiver-fence.ts",
      "storage-and-recovery.ts",
      "order-rpc.ts",
      "worker.ts",
    ]) {
      expect(readFileSync(join(dir, name), "utf8")).toBe(files.get(name))
    }
    expect(files.get("worker.ts")).toContain("locks: navigator.locks")
    // The invariant pane of the plan explorer displays this module.
    expect(files.has("server.ts")).toBe(false)
    write("server.ts", serverCode)
    // vault.ts imports the reader's private vault implementation.
    write(
      "private-adapter.d.ts",
      `import type {
  ConnectSandbox, VaultAdapter,
} from "@radiantops/motive-alchemy/sandbox"

export declare const read: VaultAdapter["read"]
export declare const write: VaultAdapter["write"]
export declare const connect: ConnectSandbox`,
    )
    for (const file of [
      "desk-surface.ts",
      "policy.ts",
      "desk.ts",
      "desk.live.ts",
      "state.ts",
      "ticket-app.ts",
      "standalone-node.ts",
      "migration-sources.ts",
      "manuscript-input.ts",
      "review-brief.ts",
      "compare-revisions.ts",
      "review-failure.ts",
      "entry-minimal.ts",
      "entry-ticket.ts",
      "entry-timing.ts",
      "entry-send.ts",
      "exit-museum.ts",
    ])
      expect(files.has(file)).toBe(true)
    expect(deployTargetIds).toHaveLength(7)
    for (const id of deployTargetIds) {
      const { code } = deployTargets[id]
      write(id + ".alchemy.run.ts", code)
    }
    write("probe.ts", entrySource("probe"))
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
    const invalid = `${targetImports}
export const local = Local.host({ replicas: 2 })
export const docker = Docker.host({ replicas: 2 }).pipe(
  Layer.provide(Database.sqlite({
    filename: "desk.sqlite",
  })),
)
export const e2b = Sandbox.e2b({
  ttl: "30 minutes", vault,
  database: Sandbox.ephemeralSqlite(),
  persistentVolume: "desk-data",
})
export const noVault = Sandbox.e2b({
  ttl: "30 minutes",
  database: Sandbox.ephemeralSqlite(),
})
export const modal = Sandbox.modal({
  ttl: "30 minutes",
  database: Sandbox.ephemeralSqlite(),
  persistentVolume: "sqlite-data",
})`
    write("deploy-targets-check.ts", invalid)
    const { status, diagnostics } = compile("tsconfig.stacks.json")
    expect([1, 2]).toContain(status)
    expect(diagnostics.match(/error TS\d+:/gu)).toHaveLength(5)
    const lines = invalid.split("\n")
    const check = (fragment: string, diagnostic: RegExp, count = 1) => {
      const rows = lines.flatMap((line, i) => (line.includes(fragment) ? [i + 1] : []))
      expect(rows).toHaveLength(count)
      for (const row of rows) expectFailure(diagnostics, "deploy-targets-check.ts", row, diagnostic)
    }
    check("Local.host({ replicas: 2 })", /Type '2' is not assignable to type '1'/u)
    check("Layer.provide(Database.sqlite(", /MultiWriterDatabase[\s\S]*RequiresPostgres/u)
    check("noVault = Sandbox.e2b", /Property 'vault' is missing/u)
    check("persistentVolume:", /not assignable to type '(?:undefined|never)'/u, 2)
  }, 360_000)

  it("bundles the browser client and runs the documented Node entry points", async () => {
    const { dir, write } = consumer()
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

    // Assemble the shared Ticket chart, including its Activity and public
    // view. Importing either endpoint must leave the socket unopened.
    write(
      "endpoints.ts",
      'import "./browser-client.ts"\nimport "./gateway.ts"\nimport "./standalone-node.ts"\nimport "./migration-sources.ts"',
    )
    execFileSync(process.execPath, ["--experimental-strip-types", "endpoints.ts"], {
      cwd: dir,
      stdio: "pipe",
      timeout: 10_000,
    })
  })

  it("compiles every lesson program, Playground example and source exhibit and rejects illegal reads and missing auth", () => {
    const { dir, write, files, compile, ui } = consumer()
    const editor = files.get("editor-workspace.ts")!
    expect(editor).toContain("on(ResetWorkspace, Profile).reenter()")
    const pairRule = "on(Reset, Profile, [[Workspace, makeWorkspace]] as const).reenter()"
    const reentry = catalog
      .getLesson("events-and-transitions/reenter")!
      .proseSections.find((section) => section.id === "restart-scope")!
    expect(
      reentry.blocks.some((block) => block._tag === "Paragraph" && block.text.includes(pairRule)),
    ).toBe(true)
    // Unlike the main exhibit, this Workspace requires fresh input on re-entry.
    write(
      "editor-required.ts",
      `import { Rules, State, States } from "@radiantops/motive"
import { Schema } from "effect"

const Reset = Schema.TaggedStruct("Reset", {})
const makeWorkspace = () => ({ draft: "" })
const rules = Rules.of<typeof Workspace>()

class Profile extends State.Atomic<Profile>()("Profile") {}
export class Workspace extends State.Compound<Workspace>()("Workspace", { draft: Schema.String }) {
  static states = States.make(() => [Profile])
  static rules = rules(this, ({ on }) => [${pairRule}])
}`,
    )
    const validAuth = `import * as Motive from "@radiantops/motive-alchemy"
import { DeskSurface } from "./desk-surface.ts"
import { requireMember } from "./policy.ts"

Motive.expose(DeskSurface, { authorize: requireMember })`
    write("deploy-auth-check.ts", validAuth)
    const review = files.get("orderReview.ts")!
    // Move the listener from Checking to OrderReview for the scope variant.
    const exact = /    on\(ReviewOrder\.Defect,[\s\S]*?^    \}\)\),\n/mu
    expect(review).toMatch(exact)
    write("review-exact.ts", review.replace(exact, "    " + listenerRules.exact + ",\n"))
    const scope = review
      .replace(exact, "")
      .replace(
        /^(  static states = .+)$/mu,
        "$1\n  static rules = rules(this, ({ on }) => [" + listenerRules.scope + "])",
      )
    expect(scope).toContain(listenerRules.scope)
    write("review-scope.ts", scope)
    write(
      "review-bindings.ts",
      `import { OrderReviewChart } from "./orderReview.js"
import { expectedFailure, unexpectedDie, mixedFailureAndDie, selfInterrupt, suspended, retries } from "./reviewHandlers.js"

for (const ReviewOrder of [expectedFailure, unexpectedDie, mixedFailureAndDie, selfInterrupt, suspended]) {
  OrderReviewChart.toLayer({ activities: { ReviewOrder }, retries })
}`,
    )
    expect(compile()).toEqual({ status: 0, diagnostics: "" })
    // Effect 4.2.1's UI declarations exceed the stock TS6 instantiation limit.
    // Keep the entire TS7 graph intact and pin the sole TS6 diagnostic separately.
    function checkUiPeer() {
      expect([...ui.keys()]).toEqual([
        "routing-routes-and-surface.ts",
        "routing-chartui-wiring.ts",
        "ticket-view-panel.ts",
        "mounted-and-children.ts",
        "projected-view-and-ssr.ts",
        "ticket-panel.test.ts",
      ])
      const filename = (id: string) => (id.endsWith(".ts") ? id : "program-" + id + ".ts")
      for (const [id, code] of ui) write(filename(id), code)
      const peer = compile()
      expect([1, 2]).toContain(peer.status)
      expect(peer.diagnostics.trim()).toMatch(
        /^[^\n]*effect[/]dist[/]ui[/]Component[.]d[.]ts[(]1037,69[)]: error TS2589: Type instantiation is excessively deep and possibly infinite[.]$/u,
      )
      for (const id of ui.keys()) rmSync(join(dir, filename(id)))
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
    const hub = files.get("packing-queries.ts")!
    const rejected =
      hub +
      `
import { Ready } from "./packing-list.js"
export const fromReady = PackingListChart.at(Ready).select(summary)
export const fromRoot = PackingListChart.at(PackingList).select(summary)
`
    const rejectedLines = rejected
      .split("\n")
      .flatMap((text, i) => (/^export const (fromReady|fromRoot) = /u.test(text) ? [i + 1] : []))
    expect(rejectedLines).toHaveLength(2)
    write("packing-queries.ts", rejected)
    const invalidAuth = validAuth.replace("{ authorize: requireMember }", "{}")
    write("deploy-auth-check.ts", invalidAuth)
    const composed = files.get("composed-query.ts")!
    const bad = composed.replace(/\/\/ const bad = Query.option[\s\S]*?^\/\/ \)$/mu, (block) =>
      block.replace(/^\/\/ /gmu, ""),
    )
    expect(bad).not.toBe(composed)
    const invalidLine = bad.slice(0, bad.indexOf("Query.gen(", bad.indexOf("const bad"))).split("\n").length
    write("composed-query.ts", bad)
    const onboarding = files.get("onboarding.ts")!
    const invalidSpawn = onboarding.replace(
      /spawn\(\s+Verification,[\s\S]+?\n    \),/u,
      "spawn(Verification),",
    )
    expect(invalidSpawn).not.toBe(onboarding)
    const spawnLine = invalidSpawn.split("\n").findIndex((row) => row.includes("spawn(Verification)")) + 1
    write("missing-input.ts", invalidSpawn)
    write(
      "reserved-name.ts",
      'import { IdentityCheckChart } from "./identityCheck.js"\nIdentityCheckChart.as("IdentityCheck")',
    )
    // Swap the payload reads inside the actual listeners. Neither event exposes the other channel.
    const swapped = review
      .replace("error: event.error", "error: event.defect")
      .replace("defect: event.defect", "defect: event.error")
    write("orderReview.ts", swapped)
    const closure = files.get("provider-relay.ts")!
    const unbound = closure
      .replace(".bind(PromptWorkerChart.WorkerCompletion, RelayCompletion)", "")
      .split("const hostRules")[0]!
    const duplicate = files
      .get("prompt-worker.ts")!
      .replace(".using(WorkerCompletion)", ".using(WorkerCompletion).using(WorkerCompletion)")
    write("unbound.ts", unbound)
    write("duplicate-slot.ts", duplicate)
    // Keep the invalid rows isolated so they cannot poison type inference for
    // the valid event listeners or their producers.
    write(
      "entry-guard.ts",
      `import { Rules, State } from "@radiantops/motive"
export class Working extends State.Atomic<Working>()("Working") {
  static rules = Rules.of<typeof Working>()(this, ({ entry }) => [
    entry().when(() => true),
    entry().reenter(),
    entry().escalate(),
  ])
}`,
    )
    write(
      "entry-event.ts",
      `import { Query, Rules, State } from "@radiantops/motive"
import { Schema } from "effect"
const Pause = Schema.TaggedStruct("Pause", {})
export class Working extends State.Atomic<Working>()("Working", { round: Schema.Int }) {
  static rules = Rules.of<typeof Working>()(this, ({ entry }) => [
    entry().update(Working, Query.map(Query.event(Pause), () => ({ round: 1 }))),
  ])
}`,
    )
    const root = files.get("signal-root.ts")!
    const leaves = files.get("signal-leaves.ts")!
    const collision = files.get("waiting-collision.ts")!
    const signal = files.get("signal-aspects.ts")!
    const atomicFailures: Array<[string, string, string, RegExp]> = [
      [
        "direct-initial.ts",
        withInitial("Reviewing"),
        "Statechart.make(LegalFirst",
        /InvalidStateTopology/u,
      ],
      [
        "history-initial.ts",
        withInitial("DeepDesk"),
        "Statechart.make(LegalFirst",
        /InvalidStateTopology/u,
      ],
      [
        "exiting-patch.ts",
        files
          .get("update-exit.ts")!
          .replace("// on(Escalate", "on(Escalate")
          .replace("//   .update(Mitigating", "  .update(Mitigating"),
        'runbook: "closed"',
        /UpdateTargetMustRemainActive/u,
      ],
      [
        "guarded-patch.ts",
        files
          .get("update-guard.ts")!
          .replace("// on(LogNote)", "on(LogNote)")
          .replace("//   .when", "  .when")
          .replace("//   .update", "  .update"),
        "runbook: event.text",
        /UpdateTargetMustBeActive/u,
      ],
      [
        "missing-self.ts",
        root.split("export const")[0]!.replace("<Signal>", ""),
        "extends State.Atomic",
        /MissingSelf<"Atomic">/u,
      ],
      [
        "inert.ts",
        `import { Rules, States } from "@radiantops/motive"
const rules = Rules.of<typeof Signal>()
class Signal extends State.Compound<Signal>()("Signal") {
  static states = States.make(() => [ManualHold, Decommissioned, SignalFault])
}
${leaves.replace(") {}\n\nexport class SignalFault", ") {\n  static rules = rules(this, ({ entry }) => [entry()])\n}\n\nexport class SignalFault")}`,
        "static rules",
        /InertStateCannotDeclareRules/u,
      ],
      [
        "siblings.ts",
        `import { States } from "@radiantops/motive"
${collision}
States.make(() => [NorthboundWaiting, SouthboundWaiting])`,
        "States.make",
        /SiblingTagsMustBeDistinct/u,
      ],
      [
        "cousins.ts",
        `import { Statechart, States } from "@radiantops/motive"
class Interlocking extends State.Parallel<Interlocking>()("Interlocking") {
  static states = States.make(() => [Northbound, Southbound])
}
class Northbound extends State.Compound<Northbound>()("Northbound") {
  static states = States.make(() => [NorthboundWaiting])
}
class Southbound extends State.Compound<Southbound>()("Southbound") {
  static states = States.make(() => [SouthboundWaiting])
}
${collision}
Statechart.make(Interlocking)`,
        "Statechart.make(Interlocking)",
        /StateMountsAtMostOnce<"Waiting",.*Interlocking.Northbound.Waiting.*Interlocking.Southbound.Waiting/u,
      ],
      [
        "producer.ts",
        signal.replace(", ({ event }) => ({ trainId: event.trainId })", ""),
        "on(ClearSignal, Proceed)",
        /EnteredStatesNeedProducers/u,
      ],
      [
        "atomic-children.ts",
        root
          .replace("{ State, Statechart }", "{ State, Statechart, States }")
          .replace(
            "}) {}",
            '}) { static states = States.make(() => [Stop]) }\nclass Stop extends State.Atomic<Stop>()("Stop") {}',
          ),
        "Statechart.make",
        /InvalidStateTopology/u,
      ],
      [
        "retained.ts",
        files
          .get("signal-timer.ts")!
          .split("export const SignalChart")[0]!
          .replace(")).reenter()", ")) // retained"),
        "// retained",
        /TransitionPropsTargetMustBeEntered/u,
      ],
    ]
    for (const [file, source] of atomicFailures) write(file, source)
    write(
      "invalid-ports.ts",
      [
        'import { Gateway, OrderChart } from "./payment-gateway.ts"',
        'import { Port, StatechartEngine } from "@radiantops/motive"',
        'import { Effect } from "effect"',
        'const authorize = () => Effect.succeed({ authId: "test" })',
        "Gateway.of({ authorize })",
        'OrderChart.toLayer({ activities: { "Gateway.authorize": authorize } })',
        "Effect.runPromise(OrderChart.register().pipe(Effect.provide(StatechartEngine.layerMemory)))",
        'Port.make("Bad", { of: Port.emit({}) })',
      ].join("\n"),
    )
    const witnesses = [
      ["Workspace", "on(SaveDraft).reenter()", /ReentryNeedsTarget/u],
      ["Overview", "on(SelectProfile, Profile).reenter()", /ReentryMustTargetSourceOrDescendant/u],
      [
        "Workspace",
        'on(ResetWorkspace, Profile).reenter().update(Workspace, () => ({ draft: "" }))',
        /UpdateTargetMustRemainActive/u,
      ],
      [
        "Workspace",
        'on(ResetWorkspace, Profile).update(Workspace, () => ({ draft: "" })).reenter()',
        /UpdateTargetMustRemainActive/u,
      ],
      ["Workspace", "on(ResetWorkspace, Profile).reenter().reenter()", /ReenterOnce/u],
      ["Profile", "on(SelectProfile, Profile, () => ({}))", /TransitionPropsTargetMustBeEntered/u],
    ] as const
    const invalidEditor =
      editor + "\n" + witnesses.map(([owner, rule]) => `rules(${owner}, ({ on }) => [${rule}])`).join("\n")
    write("editor-workspace.ts", invalidEditor)
    const aliases = files.get("render-aliases.ts")!
    write("asset-release.ts", files.get("asset-release.ts")! + '\nexport const valid: "Hero" = Hero.name')
    const names = ["RenderAsset", "", "hero.v2"]
    write("render-aliases.ts", [aliases, ...names.map((name) => `RenderAsset.as("${name}")`)].join("\n"))
    const invalid = compile()
    expect([1, 2]).toContain(invalid.status)
    for (const [file, source, needle, pattern] of atomicFailures) {
      const row = source.split("\n").findIndex((line) => line.includes(needle)) + 1
      expectFailure(invalid.diagnostics, file, row, pattern)
    }
    expect(invalid.diagnostics.match(/error TS\d+:/gu)).toHaveLength(
      19 + atomicFailures.length + witnesses.length + names.length,
    )
    for (const [index, [, , diagnostic]] of witnesses.entries()) {
      expectFailure(
        invalid.diagnostics,
        "editor-workspace.ts",
        editor.split("\n").length + index + 1,
        diagnostic,
      )
    }
    expectFailure(invalid.diagnostics, "entry-event.ts", 6, /QueryEventMustMatchTrigger/u)
    expectFailure(invalid.diagnostics, "entry-guard.ts", 4, /error TS2339: Property 'when' does not exist/u)
    expectFailure(
      invalid.diagnostics,
      "entry-guard.ts",
      5,
      /error TS2339: Property 'reenter' does not exist/u,
    )
    expectFailure(
      invalid.diagnostics,
      "entry-guard.ts",
      6,
      /error TS2339: Property 'escalate' does not exist/u,
    )
    for (const rejectedLine of rejectedLines)
      expectFailure(
        invalid.diagnostics,
        "packing-queries.ts",
        rejectedLine,
        /StrictReadMustBeProvablyActive<"Collecting", "perspective">/u,
      )
    expectFailure(invalid.diagnostics, "invalid-ports.ts", 5, /TS2345:[\s\S]*Property 'audit' is missing/u)
    expectFailure(invalid.diagnostics, "invalid-ports.ts", 6, /TS2345:.*parameter of type 'undefined'/u)
    expectFailure(invalid.diagnostics, "invalid-ports.ts", 7, /TS2379:[\s\S]*Service<"Gateway">/u)
    expectFailure(invalid.diagnostics, "invalid-ports.ts", 8, /TS2345:.*ReservedPortMember/u)
    expectFailure(invalid.diagnostics, "missing-input.ts", spawnLine, /MountNeedsInput/u)
    expectFailure(invalid.diagnostics, "reserved-name.ts", 2, /InvalidOccurrenceName/u)
    for (const key of ["defect", "error"]) {
      const row = swapped.split("\n").findIndex((line) => line.includes(": event." + key + ",")) + 1
      expectFailure(
        invalid.diagnostics,
        "orderReview.ts",
        row,
        new RegExp("Property '" + key + "' does not exist", "u"),
      )
    }
    for (const [i, name] of names.entries()) {
      const error = expectFailure(
        invalid.diagnostics,
        "render-aliases.ts",
        aliases.split("\n").length + i + 1,
        /InvalidOccurrenceName/u,
      )
      expect(error).toContain(`Problem<"InvalidOccurrenceName", "${name}">`)
    }
    expectFailure(
      invalid.diagnostics,
      "unbound.ts",
      unbound.split("\n").findIndex((line) => line.includes("spawn(PromptWorkerChart)")) + 1,
      /ChildResourceSlotMustBeBound/u,
    )
    expectFailure(
      invalid.diagnostics,
      "duplicate-slot.ts",
      duplicate.split("\n").findIndex((line) => line.includes(".using(WorkerCompletion)")) + 1,
      /ActivitySlotAlreadySelected/u,
    )
    expectFailure(invalid.diagnostics, "composed-query.ts", invalidLine, /No overload matches this call/u)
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
    expectFailure(
      invalid.diagnostics,
      "proof-error.ts",
      line,
      /StrictReadMustBeProvablyActive<"Paused", "perspective">/u,
    )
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
    "motive-ui-effect/dist/testing",
    "motive-lint/dist/index",
    "motive-rpc/dist/http",
    "motive-workbench/dist/Scrubber",
    "motive-alchemy/dist/index",
    "motive-alchemy/dist/node",
    "motive-alchemy/dist/sandbox",
    "motive-alchemy/dist/platform",
    "motive-alchemy/dist/client",
    "motive-alchemy/dist/cloudflare",
    "motive-alchemy/dist/database",
    "motive-alchemy/dist/neon",
  ].map((name) => join(workspace, "packages", name + ".d.ts"))
  const aliases = new Map(
    [
      ["motive-rpc/dist/http", "ViewHttpApi"],
      ["motive-workbench/dist/Scrubber", "Scrubber"],
      ["motive-alchemy/dist/index", "Motive"],
      ["motive-alchemy/dist/node", "Node"],
      ["motive-alchemy/dist/sandbox", "Sandbox"],
      ["motive-alchemy/dist/platform", "Platform"],
      ["motive-alchemy/dist/client", "Browser"],
      ["motive-alchemy/dist/cloudflare", "Edge"],
      ["motive-alchemy/dist/neon", "Neon"],
    ].map(([file, name]) => [join(workspace, "packages", file + ".d.ts"), name]),
  )
  const files = [
    ...entryPoints,
    join(import.meta.dirname, "../dist/demos/spawn/onboarding.d.ts"),
    join(import.meta.dirname, "../node_modules/xstate/dist/declarations/src/index.d.ts"),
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
    if (alias === "Motive") add("MotiveAlchemy", mod)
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
    "motive-lint",
  ])
  function valid(name: string, source: string) {
    if (name.startsWith("@")) return reference.has(name)
    if (conventions.has(name)) return true
    if (name === "event.payload.key" || name === "event.payload.event") return source.includes(name)
    if (name.startsWith("motive/")) return Object.hasOwn(application.rules, name)
    const [root, ...parts] = name.split(".")
    if (!root || !parts.length) {
      const word = name.replace(/^\.|\(\)$/gu, "")
      return reference.has(word) || declarations.has(word) || roots.has(word) || source.includes(word)
    }
    if (root === "ops") return roots.get("Engine")!.some((s) => resolves(s, ["Ops", ...parts]))
    if (root === "client" && parts.length === 1)
      return roots.get("RootClient")!.some((s) => resolves(s, parts))
    if (root === "run" || root === "sim" || root === "simulator")
      return roots.get("Simulator")!.some((s) => resolves(s, ["Simulator", ...parts]))
    // Non-exported aliases in a checked program (for example Renderer.Done)
    // are local bindings, even when another package exports a like-named type.
    if (source.includes("const " + root + " =") && source.includes(name)) return true
    // A named child can have a different local variable and occurrence name.
    for (const [, variable, occurrence] of source.matchAll(/const (\w+) = \w+\.as\("(\w+)"\)/gu))
      if (occurrence === root && source.includes(variable + "." + parts.join("."))) return true
    const candidates = roots.get(root)
    return candidates?.some((s) => resolves(s, parts)) ?? false
  }
  const bad: string[] = []
  for (const lesson of catalog.lessons) {
    const source = [
      ...lesson.beats.map((b) => catalog.getPlaygroundExample(b.playgroundExampleId)!.sourceCode),
      ...lesson.proseSections.flatMap((section) =>
        section.blocks.flatMap((block) =>
          block._tag === "Code" && block.language === "ts" ? [block.code] : [],
        ),
      ),
    ].join("\n")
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
    "sim.missing",
    "ops.missing",
    "client.missing",
  ])
    expect(valid(name, "")).toBe(false)
}, 30000)
