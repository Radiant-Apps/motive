import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { gunzipSync } from "node:zlib"
import { issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Schema } from "effect"
import { Html, HtmlServer } from "effect/ui/html"
import type { typescript as Monaco } from "monaco-editor"
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest"
import { buildSite, bundleBrowser } from "../scripts/build-site.ts"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, SearchIndex } from "../src/search/index.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  analyzeBrowserChartStyle,
  graphIssuesToDiagnostics,
  mergeDiagnostics,
  PlaygroundDiagnostic,
} from "../src/playground/diagnostics.js"
import {
  builtInPlaygroundExamples,
  playgroundSiblings,
  resolvePlaygroundExamples,
} from "../src/playground/PlaygroundExamples.js"
import { PlaygroundPage, type PlaygroundPageProps } from "../src/playground/PlaygroundPage.js"
import { sandboxDocument, sandboxPermissions, sandboxTimeout } from "../src/playground/sandboxFrame.js"
import { createSandboxSession, executeTranspiledModule } from "../src/playground/sandboxWorker.js"

const samples = builtInPlaygroundExamples
const catalog = createSiteCatalog()
const programs = catalog.playgroundExamples
type ExampleId = (typeof samples)[number]["id"]
const source = (id: ExampleId) => samples.find((item) => item.id === id)!.sourceCode
const call = source("call")
const strictFailure = source("strict-read").replace("// SessionChart.", "SessionChart.")
const missingHandler = source("keypad-guard").replace(/\s*on\(Cooldown\.Done,[^\n]*/u, "")

const counts = Schema.Struct({ files: Schema.Int, bytes: Schema.Int })
const manifestShape = Schema.Struct({
  version: Schema.Literal(2),
  paths: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  chunks: Schema.Array(Schema.String),
  metrics: Schema.Struct({
    total: counts,
    packages: Schema.Record(
      Schema.String,
      Schema.Struct({ ...counts.fields, root: Schema.Literals(["lib", "dist"]) }),
    ),
  }),
})
const chunkShape = Schema.Struct({
  libraries: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      content: Schema.String,
      encoding: Schema.optionalKey(Schema.Literal("gzip")),
    }),
  ),
})

const workspace = resolve(import.meta.dirname, "../../..")
const generatorUrl = new URL("../scripts/generate-playground-types.ts", import.meta.url)
async function generate(outDir: string) {
  const generator: {
    generatePlaygroundTypes(options: { outDir: string; repoRoot: string }): Promise<unknown>
  } = await import(generatorUrl.href)
  await generator.generatePlaygroundTypes({ outDir, repoRoot: workspace })
  const json = await readFile(join(outDir, "playground-types/manifest.json"), "utf8")
  return Schema.decodeSync(Schema.fromJsonString(manifestShape))(json)
}

type Manifest = typeof manifestShape.Type
async function libraries(directory: string, manifest: Manifest) {
  const libs: Monaco.IExtraLibs = {}
  for (const [index, url] of manifest.chunks.entries()) {
    expect(url).toBe("chunks/chunk-" + String(index).padStart(3, "0") + ".json")
    const chunk = await readFile(join(directory, "playground-types", url))
    expect(chunk.byteLength).toBeLessThanOrEqual(900_000)
    const { libraries } = Schema.decodeSync(Schema.fromJsonString(chunkShape))(chunk.toString())
    for (const { path, content, encoding } of libraries) {
      if (Object.hasOwn(libs, path)) throw new Error("Duplicate library " + path)
      libs[path] = {
        version: 1,
        content: encoding ? gunzipSync(Buffer.from(content, "base64")).toString() : content,
      }
    }
  }
  return libs
}

// Use the installed editor's actual worker and compiler. No DOM or emulated
// diagnostics are needed to prove that the virtual files resolve and emit.
async function languageService(manifest: Manifest, libs: Monaco.IExtraLibs) {
  const moduleUrl = import.meta.resolve("monaco-editor/languages/features/typescript/tsWorker.js")
  const {
    TypeScriptWorker,
  }: {
    TypeScriptWorker: new (
      context: { getMirrorModels: () => never[] },
      data: { compilerOptions: Monaco.CompilerOptions; extraLibs: Monaco.IExtraLibs },
    ) => Monaco.TypeScriptWorker
  } = await import(moduleUrl)
  const paths = Object.fromEntries(
    Object.entries(manifest.paths).map(([name, files]) => [name, [...files]]),
  )
  const extraLibs = { ...libs }
  for (const { id, sourceCode } of [
    ...programs,
    {
      id: "public",
      sourceCode:
        'import * as Core from "@radiantops/motive"\nimport * as Driver from "@radiantops/motive/driver"\nimport * as Lab from "@radiantops/motive/experimental"\nimport * as Schema from "effect/Schema"',
    },
    { id: "side-effect", sourceCode: 'import "@radiantops/motive/Simulator"' },
    { id: "dist", sourceCode: 'import * as Simulator from "@radiantops/motive/dist/Simulator"' },
    { id: "private", sourceCode: 'import * as Simulator from "@radiantops/motive/Simulator"' },
    { id: "strict-failure", sourceCode: strictFailure },
    { id: "missing-handler", sourceCode: missingHandler },
  ])
    extraLibs[uri(id)] = { version: 1, content: sourceCode }
  for (const example of programs) {
    for (const [file, content] of Object.entries(playgroundSiblings(catalog, example))) {
      const path = new URL(file, uri(example.id)).href
      extraLibs[path] = { version: 1, content }
    }
  }
  const bundler: number = 100
  return new TypeScriptWorker(
    { getMirrorModels: () => [] },
    {
      compilerOptions: {
        noUncheckedSideEffectImports: true,
        strict: true,
        skipLibCheck: true,
        noEmit: false,
        allowImportingTsExtensions: true,
        rewriteRelativeImportExtensions: true,
        noErrorTruncation: true,
        module: 99,
        target: 99,
        moduleResolution: bundler,
        baseUrl: "file:///",
        paths,
      },
      extraLibs,
    },
  )
}

const uri = (id: string) =>
  "file:///workspace/" + id + "/" + (catalog.getPlaygroundExample(id)?.filename ?? "chart.ts")
let directory: string
let manifest: Manifest
let libs: Monaco.IExtraLibs
let worker: Monaco.TypeScriptWorker

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "playground-types-"))
  manifest = await generate(directory)
  libs = await libraries(directory, manifest)
  worker = await languageService(manifest, libs)
}, 30_000)

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
})

async function emit(id: string) {
  const result = await worker.getEmitOutput(uri(id))
  expect(result.emitSkipped).toBe(false)
  const js = result.outputFiles.find((file) => file.name.endsWith(".js"))
  if (!js) throw new Error("Missing JavaScript for " + id)
  return js.text
}

describe("playground declarations", () => {
  it("preserves package exports, every declaration and exact raw byte counts", async () => {
    const packages = [
      "motive",
      "motive-storage",
      "motive-cluster",
      "motive-rpc",
      "motive-browser",
      "motive-ui",
      "motive-ui-effect",
      "motive-workbench",
      "motive-layout-elkjs",
      "motive-lint",
      "motive-alchemy",
    ]
    const locations = [
      ...packages.map((name) => "packages/" + name),
      "node_modules/effect",
      "node_modules/@effect/sql-pg",
      "node_modules/@effect/sql-sqlite-node",
      "packages/motive-alchemy/node_modules/@effect/platform-node",
      "packages/motive-alchemy/node_modules/alchemy",
      "packages/motive-alchemy/node_modules/@alchemy.run/docker",
    ]
    let files = 0
    let bytes = 0
    const names: string[] = []
    for (const location of locations) {
      const base = join(workspace, location)
      const metadata = await readFile(join(base, "package.json"), "utf8")
      const { name } = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ name: Schema.String })))(
        metadata,
      )
      names.push(name)
      const root = "file:///node_modules/" + name + "/"
      expect(libs[root + "package.json"]?.content).toBe(metadata)
      const folder = name === "alchemy" || name === "@alchemy.run/docker" ? "lib" : "dist"
      const dist = join(base, folder)
      const declarations = (await readdir(dist, { recursive: true })).filter((file) =>
        file.endsWith(".d.ts"),
      )
      let size = 0
      for (const file of declarations) {
        const path = root + folder + "/" + file.replaceAll("\\", "/")
        const actual = await readFile(join(dist, file), "utf8")
        expect(libs[path]?.content).toBe(actual)
        size += Buffer.byteLength(actual)
      }
      expect(manifest.metrics.packages[name]).toEqual({
        files: declarations.length,
        bytes: size,
        root: folder,
      })
      files += declarations.length
      bytes += size
    }
    expect(names).toContain("@radiantops/motive-alchemy")
    expect(Object.keys(manifest.metrics.packages)).toEqual(names.sort())
    expect(manifest.metrics.total).toEqual({ files, bytes })
    expect(Object.keys(libs)).toHaveLength(files + names.length)
  })

  it("resolves only the public package exports in Monaco", async () => {
    expect(await worker.getSemanticDiagnostics(uri("public"))).toEqual([])
    for (const name of ["private", "dist", "side-effect"])
      expect(await worker.getSemanticDiagnostics(uri(name))).toMatchObject([{ code: 2307 }])
  })

  it("repeats byte-for-byte and removes obsolete chunks", async () => {
    const chunkDir = join(directory, "playground-types/chunks")
    const readChunks = () =>
      Promise.all(
        manifest.chunks.map((path) => readFile(join(directory, "playground-types", path), "utf8")),
      )
    const original = await readChunks()
    await writeFile(join(chunkDir, "chunk-999.json"), "stale")
    expect(await generate(directory)).toEqual(manifest)
    expect(await readChunks()).toEqual(original)
    expect(await readdir(chunkDir)).not.toContain("chunk-999.json")
  })

  it.each(programs)("typechecks and emits $id without chart style findings", async (item) => {
    expect(await worker.getSyntacticDiagnostics(uri(item.id))).toEqual([])
    expect(await worker.getSemanticDiagnostics(uri(item.id))).toEqual([])
    expect(analyzeChartStyleSource(item.filename, item.sourceCode)).toEqual([])
    expect(analyzeBrowserChartStyle(item.sourceCode)).toEqual([])
    const js = await emit(item.id)
    expect(js).toMatch(/from "@radiantops\/(?:motive|alchemy)/u)
  })

  it.each(programs.filter(({ mode }) => mode === "browser"))(
    "boots a valid $id chart with serializable results",
    async ({ id, chart, beatId }) => {
      const javascript = await emit(id)
      expect(issues(executeTranspiledModule(javascript))).toEqual([])
      const snapshot = createSandboxSession()({ type: "load", javascript })
      expect(snapshot.error).toBeUndefined()
      expect(snapshot.status).toBe("Running")
      const builtins: Record<string, string> = {
        call: "Call",
        checkout: "Checkout",
        "keypad-guard": "Keypad",
        ticket: "Ticket",
        "strict-read": "Session",
        "stuck-order": "Order",
      }
      expect(Boolean(chart)).toBe(Boolean(beatId))
      expect(snapshot.chartName).toBe(chart?.name ?? builtins[id])
      expect(structuredClone(snapshot)).toEqual(snapshot)
    },
  )

  it.each([
    ["timers-and-arm-02", {}, [1600]],
    ["timers-and-arm-03", {}, [1600]],
    ["timer-inputs-01", {}, [1600]],
    ["timer-inputs-02", { milliseconds: 1250 }, [1250]],
    ["timer-done-01", {}, [1300]],
    ["timer-done-02", {}, [1300]],
    ["named-timer-occurrences-01", {}, [1400]],
    ["named-timer-occurrences-02", { reminderMs: 800, expirationMs: 1700 }, [800, 1700]],
    ["restart-and-cancel-01", {}, [1600]],
    ["restart-and-cancel-02", {}, [1600]],
  ] as const)("arms the authored deadlines in the copied %s program", async (id, fields, deadlines) => {
    const run = createSandboxSession()
    expect(run({ type: "load", javascript: await emit(id) }).error).toBeUndefined()
    const waiting = run({ type: "send", tag: "BeginWaiting", fields })
    expect(waiting.error).toBeUndefined()
    expect(waiting.runningTimers.map((timer) => timer.remaining)).toEqual(deadlines)
  })

  it("keeps the durable host outside the worker allowlist", async () => {
    const js = await emit("alchemy-host")
    expect(() => executeTranspiledModule(js)).toThrow(/blocked import of @radiantops\/motive-alchemy/u)
  })

  it("rejects a strict state read at the root when its child can be inactive", async () => {
    const findings = await worker.getSemanticDiagnostics(uri("strict-failure"))
    expect(findings.map((item) => item.code)).toContain(2345)
    expect(JSON.stringify(findings)).toContain("StrictReadMustBeProvablyActive")
  })
})

describe("browser diagnostics", () => {
  const prefix = call.slice(0, call.indexOf("class Idle"))
  const children = call.slice(call.indexOf("class Idle"), call.indexOf("export const CallChart"))
  const construction = call.slice(call.indexOf("export const CallChart"))
  // CS1 covers section order and early construction. CS5 is the native
  // diagnostic for the reserved Root and Region suffixes.
  it.each([
    ["CS1", "evaluation barrier", call.replace("class Connected", "boot()\nclass Connected")],
    ["CS1", "early construction", prefix + construction + children],
    ["CS1", "late alphabet", call + '\nconst Reconnect = Schema.TaggedStruct("Reconnect", {})'],
    ["CS2", "preorder inversion", call.replace("[Idle, Connected]", "[Connected, Idle]")],
    [
      "CS2",
      "topology cycle",
      'class Loop extends State.Compound<Loop>()("Loop") { static states = States.make(() => [Loop]) }',
    ],
    ["CS3", "unfolded component", "const Phone = Component.make(() => Connected)\n" + children],
    ["CS4", "class and tag mismatch", call.replace('("Connected")', '("Online")')],
    ["CS5", "root suffix", call.replaceAll("Call", "CallRoot")],
    ["CS6", "redundant modifier", call.replace("static rules", "static readonly rules")],
  ])("agrees with the native analyzer for %s, %s", (rule, _, code) => {
    const native = analyzeChartStyleSource("planted.ts", code)
    expect(native.map((item) => item.rule)).toContain(rule)
    const browser = analyzeBrowserChartStyle(code)
    expect(browser.map(({ code, line, column }) => [code, line, column])).toEqual(
      native.map(({ rule, line, column }) => [rule, line, column]),
    )
    expect(browser.every(Schema.is(PlaygroundDiagnostic))).toBe(true)
  })

  it("orders a second chart’s timer against its own states, including piped construction", () => {
    const first =
      'class Before extends State.Atomic<Before>()("Before") {}\nconst V1 = Statechart.make(Before)\n'
    const timer = 'const Review = Timer.relative("Review")\n'
    const state =
      'class After extends State.Atomic<After>()("After") { static rules = rules(this, ({ arm }) => [arm(Review)]) }\n'
    const chart = 'const V2 = Statechart.make(After).pipe(Statechart.named("Before"))'
    const valid = first + timer + state + chart
    expect(analyzeChartStyleSource("versions.ts", valid)).toEqual([])
    expect(analyzeBrowserChartStyle(valid)).toEqual([])
    for (const code of [first + state + timer + chart, first + timer + chart + "\n" + state]) {
      expect(analyzeChartStyleSource("versions.ts", code).map((item) => item.rule)).toContain("CS1")
      expect(analyzeBrowserChartStyle(code).map((item) => item.code)).toContain("CS1")
    }
  })

  it.each(['cursor.batch("Jobs", items)', 'db.cursor.batch("Jobs")'])(
    "ignores unrelated %s after assembly",
    (expression) => {
      const code = call + "\nconst rows = " + expression
      expect(analyzeChartStyleSource("unrelated.ts", code)).toEqual([])
      expect(analyzeBrowserChartStyle(code)).toEqual([])
    },
  )

  it("recognizes a late occurrence with a const-asserted name", () => {
    const code = call + '\nconst Jobs = Child.batch("Jobs" as const)'
    expect(analyzeChartStyleSource("late.ts", code).map((item) => item.rule)).toContain("CS1")
    expect(analyzeBrowserChartStyle(code).map((item) => item.code)).toContain("CS1")
  })

  it("keeps comments, strings and unrelated classes out of the analyzer", () => {
    const code =
      '// class Wrong extends State.Atomic<Wrong>()("Name") {}\nconst message = "Statechart.make()"; class Value {}'
    expect(analyzeBrowserChartStyle(code)).toEqual([])
  })

  it("preserves the graph error, identifies its state and sorts all three sources", async () => {
    const javascript = await emit("missing-handler")
    expect(() => executeTranspiledModule(javascript)).toThrow("WorkOutcomeNeedsHandler")
    const snapshot = createSandboxSession()({ type: "load", javascript })
    expect(snapshot.status).toBe("Invalid")
    const findings = snapshot.issues
    expect(findings).toEqual([
      { _tag: "WorkOutcomeNeedsHandler", path: "LockedOut", detail: expect.stringContaining("Done") },
    ])
    const graph = graphIssuesToDiagnostics(findings, missingHandler)
    expect(graph[0]).toMatchObject({
      source: "graph",
      code: "WorkOutcomeNeedsHandler",
      severity: "error",
      path: "LockedOut",
      line: missingHandler.slice(0, missingHandler.indexOf("class LockedOut")).split("\n").length,
      column: 7,
    })
    const style = analyzeBrowserChartStyle(call.replace('("Connected")', '("Online")'))
    const type = Schema.decodeSync(PlaygroundDiagnostic)({
      source: "typescript",
      code: "TS2345",
      severity: "error",
      message: "Invalid input",
      line: 1,
      column: 3,
    })
    expect(mergeDiagnostics(graph, style, [type])).toEqual([type, ...style, ...graph])
    expect(mergeDiagnostics(style, [type], graph)).toEqual([type, ...style, ...graph])
  })
})

describe("simulator worker", () => {
  it("confines execution to an opaque script-only frame and its private blob worker", () => {
    expect(sandboxPermissions).toBe("allow-scripts")
    expect(sandboxTimeout).toBe(2000)
    expect(sandboxDocument).not.toContain("allow-same-origin")
    expect(sandboxDocument).toContain('<meta name="robots" content="noindex">')
    expect(sandboxDocument).toContain("default-src 'none'")
    expect(sandboxDocument).toContain("connect-src 'none'")
    expect(sandboxDocument).toContain('self.origin !== "null"')
  })

  it("resolves draft-02 and fences the retired read after cancellation", async () => {
    const run = createSandboxSession()
    const start = run({ type: "load", javascript: await emit("draft-02") })
    const work = start.runningWork[0]!
    expect(work.input).toMatchObject({ draft: { key: "draft-42" } })
    expect(work.outcomes.map((item) => item.type)).toEqual(["resolve", "reject"])
    const command = { type: "resolve", ref: work.ref, payload: { characters: 15 } } as const
    expect(run({ ...command, payload: { characters: "15" } }).error).toBeTruthy()
    expect(run(command).activePaths).toContain("Counted")
    run({ type: "reset" })
    expect(run({ type: "send", tag: "Cancel" }).runningWork).toEqual([])
    expect(run(command).error).toContain("no longer running")
  })

  it.each(["resolve", "reject"] as const)(
    "can %s activity-error-02 and draft-03 using the editable presets",
    async (type) => {
      const run = createSandboxSession()
      const review = run({ type: "load", javascript: await emit("activity-error-02") })
      const finish = (work: (typeof review.runningWork)[number]) => {
        const sample = work.outcomes.find((item) => item.type === type)!.sample
        const next = run({ type, ref: work.ref, payload: JSON.parse(sample) })
        expect(next.error).toBeUndefined()
        expect(next.runningWork).toEqual([])
        return next
      }
      expect(finish(review.runningWork[0]!).activePaths).toContain(
        type === "resolve" ? "Accepted" : "NeedsReview",
      )
      const revision = run({ type: "load", javascript: await emit("draft-03") })
      expect(finish(revision.runningWork[0]!).facets[""]).toMatchObject({
        key: type === "resolve" ? "revision-1" : "refusal-1",
      })
    },
  )

  it("preserves a modeled TaggedError through worker and frame cloning", () => {
    const run = createSandboxSession()
    const start = run({
      type: "load",
      javascript: `
      import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
      import { Schema } from "effect"
      class CardDeclined extends Schema.TaggedError()("CardDeclined", { reason: Schema.String }) {}
      const Pay = Activity.make("Pay", { success: Schema.Void, error: CardDeclined })
      const rules = Rules.of()
      class Order extends State.Compound()("Order") {
        static states = States.make(() => [Paying, Paid, Declined])
      }
      class Paying extends State.Atomic()("Paying") {
        static rules = rules(this, ({ invoke, on }) => [
          invoke(Pay), on(Pay.Done, Paid), on(Pay.Error, Declined, ({ event }) => event.error)
        ])
      }
      class Paid extends State.Done()("Paid") {}
      class Declined extends State.Error()("Declined", CardDeclined) {}
      export const chart = Statechart.make(Order)
    `,
    })
    const payload = { _tag: "CardDeclined", reason: "Custom issuer limit" }
    const result = run({ type: "reject", ref: start.runningWork[0]!.ref, payload })
    expect(structuredClone(structuredClone(result)).facets.Declined).toMatchObject({
      error: { ...payload, message: expect.any(String) },
    })
  })

  it("distinguishes a missing draft from a cancelled read", async () => {
    const run = createSandboxSession()
    const first = run({ type: "load", javascript: await emit("draft-02") })
    const work = first.runningWork[0]!
    const error = work.outcomes.find(({ type }) => type === "reject")!
    expect(run({ type: "reject", ref: work.ref, payload: JSON.parse(error.sample) }).activePaths).toContain(
      "Unavailable",
    )
    run({ type: "reset" })
    expect(run({ type: "send", tag: "Cancel" }).activePaths).toContain("Closed")
  })

  it("addresses child outcomes by running member", () => {
    const run = createSandboxSession()
    const start = run({
      type: "load",
      javascript: `
      import { Rules, State, Statechart } from "@radiantops/motive"
      import { Schema } from "effect"
      const Child = Statechart.contract({name:"Kid", output:Schema.Int, error:Schema.String})
      const Jobs = Child.batch("Jobs")
      const rules = Rules.of()
      class Parent extends State.Atomic()("Parent") {
        static rules = rules(this, ({spawn, on}) => [
          spawn(Jobs, () => ["x","y"]), on(Jobs.Done)
        ])
      }
      export const chart = Statechart.make(Parent)
    `,
    })
    expect(start.runningWork.map((w) => w.label)).toEqual(["Jobs[x]", "Jobs[y]"])
    const remaining = run({ type: "rejectChild", ref: start.runningWork[1]!.ref, payload: "bad" })
    expect(remaining.runningWork.map((w) => w.label)).toEqual(["Jobs[x]"])
    expect(run({ type: "resolveChild", ref: start.runningWork[0]!.ref, payload: 1 }).runningWork).toEqual(
      [],
    )
  })

  it.each(["account-01", "account-02", "account-03"])(
    "retains the original deadline through %s preparation",
    async (id) => {
      const run = createSandboxSession()
      const start = run({ type: "load", javascript: await emit(id) })
      const deadline = Date.parse("2026-09-08T10:30:00Z")
      expect(start.runningTimers).toMatchObject([{ remaining: 1800000, deadline }])
      const prepared = run({ type: "prepare" })
      expect(prepared.error).toBeUndefined()
      expect(prepared.facets[""]).toMatchObject({ availableBalance: 125, currency: "USD", entries: 0 })
      expect(prepared.runningTimers).toMatchObject([{ remaining: 1080000, deadline }])
      const migration = [
        { trigger: "Start", root: "Account" },
        { trigger: "Migration.prepare", root: "Ledger" },
      ]
      expect(prepared.trace).toMatchObject(migration)
      expect(prepared.chartName).toBe("Account")
      expect(run({ type: "advance", milliseconds: 1080000 }).trace).toMatchObject([
        ...migration,
        { trigger: "Advance clock", root: "Ledger", at: deadline },
      ])
      run({ type: "reset" })
      const review = run({ type: "prepare" }).runningTimers[0]!
      expect(run({ type: "fireTimer", ref: review.ref }).trace).toMatchObject([
        ...migration,
        { trigger: "Review.Done", root: "Ledger" },
      ])
      const timer = run({ type: "reset" }).runningTimers[0]!
      expect(run({ type: "fireTimer", ref: timer.ref }).runningTimers).toEqual([])
      expect(run({ type: "fireTimer", ref: timer.ref }).error).toContain("no longer running")
    },
  )

  it("projects the call and resets the live session after a step", async () => {
    const run = createSandboxSession()
    const initial = run({ type: "load", javascript: await emit("call") })
    expect(initial.activePaths).toEqual(["", "Idle"])
    expect(initial.states).toContainEqual(
      expect.objectContaining({ path: "Idle", initial: true, depth: 1, parentPath: "" }),
    )
    expect(initial.edges).toContainEqual(
      expect.objectContaining({ sourcePath: "Idle", targetPath: "Connected", label: "Connect" }),
    )
    expect(initial.acceptedEvents).toEqual([{ tag: "Connect", fields: [] }])
    const live = run({ type: "send", tag: "Connect" })
    expect(live.activePaths).toEqual(["", "Connected", "Connected.Live"])
    expect(live.trace.map((entry) => entry.trigger)).toEqual(["Start", "Connect"])
    expect(live.trace.at(-1)?.transitions).toEqual([{ traceId: "Idle#0" }])
    expect(run({ type: "send", tag: "Mute" }).activePaths).toEqual(["", "Connected", "Connected.Muted"])
    const ended = run({ type: "send", tag: "HangUp" })
    expect(ended.activePaths).toEqual(["", "Idle"])
    expect(ended.trace.at(-1)?.transitions).toEqual([{ traceId: "Connected#0" }])
    expect(run({ type: "reset" })).toEqual(initial)
  })

  it("counts failed keypad attempts, advances the timer and checks the unlock guard", async () => {
    const run = createSandboxSession()
    const load = run({ type: "load", javascript: await emit("keypad-guard") })
    expect(load.edges.filter((edge) => edge.hasGuard)).toHaveLength(3)
    expect(load.acceptedEvents.find((event) => event.tag === "Enter")?.fields).toEqual([
      { name: "code", value: "1234", required: true, kind: "string" },
    ])
    const enter = (code: string) => run({ type: "send", tag: "Enter", fields: { code } })
    expect(enter("0").facets.Locked).toMatchObject({ attempts: 1 })
    expect(enter("0").facets.Locked).toMatchObject({ attempts: 2 })
    expect(enter("0").runningTimers).toMatchObject([{ label: "Cooldown", remaining: 1000 }])
    expect(run({ type: "advance", milliseconds: 999 }).activePaths).toContain("LockedOut")
    expect(run({ type: "advance", milliseconds: 1 }).facets.Locked).toMatchObject({ attempts: 0 })
    expect(enter("1234").activePaths).toContain("Unlocked")
    expect(run({ type: "send", tag: "Lock" }).activePaths).toContain("Locked")
    expect(run({ type: "reset" })).toEqual(load)
  })

  it("validates event fields, reenters Reviewing and takes both final branches", async () => {
    const run = createSandboxSession()
    const initial = run({ type: "load", javascript: await emit("checkout") })
    expect(initial.acceptedEvents[0]?.fields[0]).toMatchObject({ name: "amount", kind: "number" })
    const submit = (amount: number) => run({ type: "send", tag: "Submit", fields: { amount } })
    expect(submit(1.1).error).toBeTruthy()
    expect(submit(-1).trace.at(-1)?.outcome).toBe("Unhandled")
    expect(submit(555).facets.Reviewing).toMatchObject({ amount: 555 })
    const revised = run({ type: "send", tag: "Revise", fields: { amount: 250 } })
    expect(revised.facets.Reviewing).toMatchObject({ amount: 250 })
    const done = run({ type: "send", tag: "Confirm" })
    expect(done).toMatchObject({
      status: "Done",
      acceptedEvents: [],
      facets: { Confirmed: { value: { amount: 250 } } },
    })
    expect(run({ type: "reset" })).toEqual(initial)
    submit(501)
    expect(run({ type: "send", tag: "Confirm" }).activePaths).toContain("Declined")
  })

  it("restores deep history, retains chart input and exposes the final ticket", async () => {
    const run = createSandboxSession()
    const initial = run({ type: "load", javascript: await emit("ticket"), input: { ticketId: "T-19" } })
    expect(initial.facets[""]).toMatchObject({ ticketId: "T-19" })
    expect(initial.states).toContainEqual(
      expect.objectContaining({ path: "Working.LastWorking", kind: "History" }),
    )
    const assigned = run({ type: "send", tag: "Assign", fields: { assignee: "Lee" } })
    expect(assigned.activePaths).toContain("Working.Assigned")
    expect(run({ type: "send", tag: "Pause", fields: { reason: "Review" } }).activePaths).toContain(
      "Paused",
    )
    expect(run({ type: "send", tag: "Resume" }).facets["Working.Assigned"]).toMatchObject({
      assignee: "Lee",
    })
    const resolved = run({ type: "send", tag: "Resolve", fields: { summary: "Done" } })
    expect(resolved.facets.Resolved).toMatchObject({ value: { assignee: "Lee", summary: "Done" } })
    expect(run({ type: "reset" })).toEqual(initial)
  })

  it("steps the optional-read example and rejects unknown events", async () => {
    const run = createSandboxSession()
    run({ type: "load", javascript: await emit("strict-read") })
    expect(run({ type: "send", tag: "SignIn", fields: { name: "Nia" } }).facets.Member).toMatchObject({
      name: "Nia",
    })
    expect(run({ type: "send", tag: "Unknown" }).error).toContain("Unknown event")
    expect(run({ type: "send", tag: "SignOut" }).activePaths).toContain("Guest")
  })

  it("resolves named and namespace imports, aliases and exports, preferring a default chart", async () => {
    const js = (await emit("call")).replace(
      'import { Schema } from "effect"',
      'import * as Schema from "effect/Schema"',
    )
    const alias =
      js.replace("export const CallChart", "const CallChart") + "\nexport { CallChart as alias }"
    expect(executeTranspiledModule(alias).name).toEqual("Call")
    const other = `
      import { Statechart as Factory } from "@radiantops/motive"
      export class Other extends State.Atomic()("Other") {}
      export function create() { return Factory.make(Other, { accepts: [] }) }
      export default create()
    `
    expect(executeTranspiledModule(js + other).name).toEqual("Other")
  })

  it.each([
    'fetch("forbidden")',
    'indexedDB.open("forbidden")',
    "navigator",
    "caches",
    "localStorage",
    "sessionStorage",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "importScripts",
    "BroadcastChannel",
    'import "node:fs"',
    'import { readFile } from "fs"',
    'export * from "unknown"',
    'import("unknown")',
    'require("unknown")',
    "globalThis.fetch",
  ])("fails closed on %s and clears previous simulator state", async (attempt) => {
    const run = createSandboxSession()
    const javascript = await emit("call")
    run({ type: "load", javascript })
    const invalid = run({ type: "load", javascript: attempt + ";\n" + javascript })
    expect(invalid).toMatchObject({
      status: "Invalid",
      activePaths: [],
      trace: [],
      error: expect.stringMatching(/Sandbox blocked/u),
    })
    expect(run({ type: "send", tag: "Connect" }).error).toBeTruthy()
    expect(run({ type: "load", javascript }).status).toBe("Running")
  })
})

async function render(props: Partial<PlaygroundPageProps> = {}) {
  const app = Html.component({ name: "PlaygroundTest", model: Schema.Void, message: Schema.Never }).make({
    init: () => undefined,
    update: () => undefined,
    view: (h) =>
      PlaygroundPage(h, {
        catalog,
        mounted: false,
        polarity: "light",
        ...props,
      }),
  })
  const page = await Effect.runPromise(HtmlServer.renderToHtml(app, {}))
  expect(page.failures).toEqual([])
  expect(page.head).toContain("@layer site-components")
  return page.html
}

describe("playground server rendering", () => {
  it("opens the call with navigable example groups and a readable source fallback", async () => {
    const html = await render()
    expect(html).toContain('data-playground="call"')
    expect(html).toContain('data-polarity="light"')
    expect(html).toMatch(/<motive-playground-editor\b[^>]*>.*<pre[^>]*><code>import .*CallChart/su)
    for (const { section } of resolvePlaygroundExamples(catalog))
      expect(html).toContain('label="' + section.replaceAll("&", "&amp;") + '"')
    for (const text of [
      "Browser Simulator",
      "Run",
      "Restore original",
      "Copy source",
      "Download .ts",
      "Diagnostics",
      "Idle",
      "Connected",
      "Open lesson",
    ])
      expect(html).toContain(text)
    expect(html).not.toContain("playground-editor.js")
    expect(await render({ exampleId: "missing" })).toContain(
      "Unknown example “missing”. Showing Voice Call instead.",
    )
    expect(html).toContain('aria-label="Filter examples"')
    expect(html).toContain('data-pg-action="simulator"')
  })

  it("deep-links to a dark ticket and preserves the source of the typed selection", async () => {
    const html = await render({ exampleId: "ticket", polarity: "dark" })
    expect(html).toContain('data-polarity="dark"')
    expect(html).toContain("TicketChart.at(Assigned).select(")
    expect(html).toContain("LastWorking")
  })

  it("lists each published beat once and returns to the same lesson anchor", async () => {
    const examples = resolvePlaygroundExamples(catalog)
    expect(new Set(examples.map(({ id }) => id)).size).toBe(programs.length)
    const html = await render({ exampleId: "signal-04" })
    const options = Array.from(html.matchAll(/<option[^>]* value="([^"]+)"/gu), (match) => match[1])
    expect(options).toHaveLength(programs.length)
    expect(new Set(options)).toEqual(new Set(programs.map(({ id }) => id)))
    expect(html).toContain('href="/docs/state-modeling/atomic-states#beat-4"')
    expect(html).toContain("on(StopSignal, Stop)")
  })

  it("lists every host companion for individual download", async () => {
    const html = await render({ exampleId: "deployment-02" })
    expect(html).not.toContain("curl -f http://127.0.0.1:3000/readyz")
    expect(html).toContain('data-file="server.ts"')
    expect(html).toContain('data-file="deskChart.ts"')
    expect(await render({ exampleId: "deployment-03" })).toContain('data-file="private-adapter.d.ts"')
  })

  it("offers export and typechecking for a host program without a simulator", async () => {
    const html = await render({ exampleId: "alchemy-host" })
    expect(html).toContain("Host Runtime · Typecheck &amp; Download")
    expect(html).toContain("@radiantops/motive-alchemy/node")
    const program = source("alchemy-host")
    const panel = /<section[^>]* class="pg-host"[^>]*>(.*?)<\/section>/su.exec(html)?.[1]
    for (const command of [
      "pnpm add @radiantops/motive-alchemy@0.1.3",
      "@effect/platform-node@4.2.1",
      "@effect/sql-pg@4.2.1",
      "@effect/sql-sqlite-node@4.2.1",
      "node server.ts",
      "curl -f http://127.0.0.1:3000/readyz",
    ]) {
      expect(program).toContain(command)
      expect(panel).toContain(command)
    }
    expect(html).toContain("Download .ts")
    expect(html).not.toContain('data-pg-action="run"')
    expect(html).not.toContain("Browser Simulator")
  })
})

it("builds separate lazy editor and worker assets without Node imports or eager Monaco", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "playground-site-"))
  onTestFinished(() => rm(outDir, { recursive: true, force: true }))
  const { manifest: site } = await buildSite({ outDir })
  expect(site.routes).toContain("/playground")
  const read = (path: string) => readFile(join(outDir, path), "utf8")
  expect(JSON.parse(await read(site.files["playground-types"] + "/manifest.json"))).toEqual(manifest)
  const search = Schema.decodeSync(Schema.fromJsonString(SearchIndex))(
    await read("assets/" + site.files["search-index.json"]),
  )
  expect(search).toEqual(buildSearchIndex(catalog))
  expect(site.searchRecords).toBe(search.records.length)
  const text = generateLlmsTxt(catalog)
  expect(await read("llms.txt")).toBe(text.summary)
  expect(await read("llms-full.txt")).toBe(text.full)
  expect(site.declarations).toBe(manifest.metrics.total.files)
  expect(site.typeChunks).toBe(manifest.chunks.length)
  const assets = site.assets.map(({ file }) => file)
  for (const name of [
    "playground-editor.js",
    "monaco-ts-worker.js",
    "monaco-editor-worker.js",
    "playground-sandbox-worker.js",
    "playground-editor.css",
  ])
    expect(assets).toContain("assets/" + site.files[name])
  // A page that stays open across a release must never get one of these from another build.
  for (const file of assets.filter((name) => /\.(?:js|css|json)$|^playground-types\//u.test(name)))
    expect(file).toMatch(/^assets\/.+-[\w-]{8}\.\w+$|^playground-types\/[a-f0-9]{8}\//u)
  expect(await read(site.files["playground-types"] + "/sandbox.html")).toBe(sandboxDocument)
  const serverUrl = new URL("../scripts/serve.ts", import.meta.url)
  const {
    startStaticServer,
  }: {
    startStaticServer: (options: {
      rootDir: string
      port: number
    }) => Promise<{ url: string; close: () => Promise<void> }>
  } = await import(serverUrl.href)
  const server = await startStaticServer({ rootDir: outDir, port: 0 })
  try {
    const policy = async (path: string) =>
      (await fetch(server.url + path, { method: "HEAD" })).headers.get("Content-Security-Policy")
    const frame = await policy("/" + site.files["playground-types"] + "/sandbox.html")
    expect(frame).toContain("sandbox allow-scripts;")
    expect(frame).toContain("connect-src 'none'")
    expect(frame).not.toContain("allow-same-origin")
    const host = await policy("/playground")
    expect(host).toContain("script-src 'self'")
    expect(host).not.toContain("unsafe-eval")
  } finally {
    await server.close()
  }
  expect(await read(site.files["playground-types"] + "/sandbox.js")).not.toContain('from"./chunks/')
  expect(await read("assets/" + site.files["playground-editor.css"])).toContain("data:font/ttf;base64,")
  expect(await read("assets/THIRD_PARTY_NOTICES.txt")).toContain("Monaco Editor")
  for (const file of assets.filter((path) => path.endsWith(".js"))) {
    const code = await read(file)
    expect(code).not.toMatch(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["'`]node:/u)
    expect(code).not.toContain("oxc-parser")
  }
  const probe = join(outDir, "eager.js")
  for (const id of ["monaco-editor", "typescript-ts6"]) {
    await writeFile(probe, 'import "' + id + '"')
    await expect(bundleBrowser({ probe })).rejects.toThrow(
      "Editor dependency in eager browser bundle: " + id,
    )
  }
  const home = await read("index.html")
  expect(home).not.toMatch(/<(?:link|script)[^>]*playground-editor/u)
  const preloads = Array.from(
    home.matchAll(/<link rel="modulepreload" href="\/([^"]+)"/gu),
    (match) => match[1],
  )
  expect(new Set(preloads).size).toBe(preloads.length)
  for (const file of preloads) expect(assets).toContain(file)
  for (const entry of ["mount", "stage"]) {
    const chunk = assets.find((name) => name.startsWith("assets/chunks/" + entry + "-"))
    expect(preloads).toContain(chunk)
  }
  expect(preloads).toContain(assets.find((name) => name.startsWith("assets/mill-worker-")))
  expect(home).toContain(`data-mill="/assets/${site.files["mill-worker.js"]}"`)
  expect(home).toContain('class="ms-loader"')
  expect(assets.filter((name) => name.includes("poster") || name.includes("walkthroughs"))).toEqual([])
  for (const path of ["docs", "playground", "workbench"]) {
    expect(await read(path + "/index.html")).not.toMatch(/modulepreload|data-mill=|class="ms-loader"/u)
  }
}, 60_000)

it("keeps handler selection and retired deliveries in the guided lessons", () => {
  const examples = resolvePlaygroundExamples(catalog)
  const find = (id: string) => examples.find((e) => e.id === id)!.summary
  expect(find("emit-02")).toContain("Send Approve")
  expect(find("ports-03")).toContain("Resolve Deposit and Balance")
  expect(find("restart-and-cancel-01")).toContain("send RestartDeadline")
  expect(find("restart-and-cancel-02")).toContain("CancelDeadline")
  for (const item of examples.filter((e) => e.mode === "browser")) {
    expect(item.summary).not.toMatch(
      /(?:fire|deliver|resolve|redeliver) (?:the |a )?(?:old|retired)|choose the order ID|switch (?:the )?Layer/iu,
    )
  }
})
