import { execFileSync, spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { issues, Provenance, StatechartEngine } from "@radiantops/motive"
import { Engine, evidence } from "@radiantops/motive/driver"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Layer, Option, Stream } from "effect"
import ts from "typescript-ts6"
import { expect, it, onTestFinished } from "vitest"
import { createSandboxSession } from "../src/playground/sandboxWorker.js"
import { bundleBrowser } from "../scripts/build-site.ts"
import { curriculum } from "../src/lessons/curriculum.js"
import { previewRange } from "../src/lessons/authoring.js"
import { valueOf } from "../src/lessons/runtime.js"
import { browserSource, clusterSource, storageSource } from "../src/demos/chooseAnEngine/snippets.js"
import { chooseAnEngine } from "../src/lessons/chooseAnEngine.js"
import { wave2eLessons, wave2eExtraExamples } from "../src/lessons/wave2e/index.js"
import { sources } from "../src/lessons/wave2e/sources.js"
import { AccountV1, AccountV2, Ledger, upgrade } from "../src/lessons/charts/account.js"
import * as Capture from "../src/lessons/wave2e/charts/capture.js"
import * as Releases from "../src/lessons/wave2e/charts/releases.js"
import * as Ticket from "../src/lessons/wave2e/charts/ticket.js"
import * as Coordinator from "../src/lessons/wave2e/charts/coordinator.js"

const root = join(import.meta.dirname, "../src/lessons/wave2e")
const workspace = join(import.meta.dirname, "../../..")
const examples = [...wave2eLessons.flatMap((p) => p.examples), ...wave2eExtraExamples]
import { wave2ePaths as paths } from "./exercisePaths.js"

it("covers the fifteen grouped Wave 2E pages in curriculum order", () => {
  const pages = curriculum
    .filter((s) =>
      ["run-and-observe", "observability", "operations", "versioning-and-migrations"].includes(s.id),
    )
    .flatMap((s) =>
      s.pages.filter(
        (p) =>
          !["choose-an-engine", "persistence-and-recovery", "model-checking", "migrations"].includes(
            p.slug,
          ),
      ),
    )
  expect(wave2eLessons.map(({ lesson: { id, slug, title } }) => ({ id, slug, title }))).toEqual(pages)
  expect(wave2eLessons.map((p) => p.lesson.beats.length)).toEqual([
    0, 3, 3, 3, 3, 3, 3, 1, 3, 1, 3, 1, 1, 3, 1,
  ])
  expect(examples.map((e) => e.id)).toEqual([
    ...Object.keys(paths),
    "recovery-readiness-01",
    "migration-commit-01",
  ])
  expect(examples.filter((e) => e.mode === "host").map((e) => e.id)).toEqual([
    "engines-02",
    "engines-03",
    "committed-inspection-and-provenance-01",
    "committed-inspection-and-provenance-02",
    "incidents-and-parking-01",
    "incidents-and-parking-02",
    "incidents-and-parking-03",
    "recovery-readiness-01",
    "migration-commit-01",
  ])
  expect(wave2eExtraExamples[0]).toMatchObject({
    lessonId: "run-and-observe/persistence-and-recovery",
    filename: "recovery-readiness-01.ts",
  })
  expect(wave2eExtraExamples[0]).not.toHaveProperty("beatId")
  expect(wave2eExtraExamples[1]).toMatchObject({
    lessonId: "versioning-and-migrations/migrations",
    filename: "migration-commit-01.ts",
  })
  expect(wave2eExtraExamples[1]).not.toHaveProperty("beatId")
  expect(new Set(examples.map((e) => e.id)).size).toBe(34)
  expect(examples.filter((e) => e.mode === "browser")).toHaveLength(25)
})
it("quotes every chart file verbatim", async () => {
  const folder = join(root, "charts")
  const files = readdirSync(folder).sort()
  const quote = String.fromCharCode(96)
  const generated =
    "// Generated from charts by wave2e.test.ts --update.\nexport const sources = {\n" +
    files
      .map((file) => {
        const text = readFileSync(join(folder, file), "utf8")
          .replaceAll("\\", "\\\\")
          .replaceAll(quote, "\\" + quote)
          .replaceAll("${", "\\${")
        return "  " + file.slice(0, -3) + ": " + quote + text + quote + ",\n"
      })
      .join("") +
    "}\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2e/sources.ts")
  expect(files).toEqual(
    Object.keys(sources)
      .map((key) => key + ".ts")
      .sort(),
  )
  for (const [key, source] of Object.entries(sources)) {
    expect(source).toBe(readFileSync(join(folder, key + ".ts"), "utf8"))
    expect(examples.some((e) => e.sourceCode.includes(source))).toBe(true)
  }
})
it("keeps every file and copied program browser-safe and chart-style clean", () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => ({ filename: f.name, sourceCode: readFileSync(join(f.parentPath, f.name), "utf8") }))
  for (const file of files) expect(serverImports(file.filename, file.sourceCode)).toEqual([])
  for (const { filename, sourceCode } of [...files, ...examples]) {
    expect(sourceCode).not.toMatch(
      /["'`]node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
    )
    expect(analyzeChartStyleSource(filename, sourceCode)).toEqual([])
  }
  for (const example of examples.filter((e) => e.mode === "browser"))
    expect(example.sourceCode).not.toMatch(/@radiantops\/motive-(?:storage|cluster|rpc)/u)
})
// Host Playground programs are carried in template literals. Parse real
// specifiers so imports in copied source cannot masquerade as dependencies.
function serverImports(filename: string, code: string) {
  const module = ts.createSourceFile(filename, code, ts.ScriptTarget.Latest)
  const forbidden: string[] = []
  function visit(node: ts.Node) {
    const specifier =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) && node.expression.text === "require"))
          ? node.arguments[0]
          : undefined
    if (
      specifier &&
      ts.isStringLiteralLike(specifier) &&
      /^(?:node:|@radiantops\/motive-(?:cluster|rpc|storage))/u.test(specifier.text)
    ) {
      forbidden.push(specifier.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(module)
  return forbidden
}
it("bundles the complete browser entry without Node or server dependencies", async () => {
  const output = await bundleBrowser({ lessons: join(root, "index.ts") })
  expect(output.has("lessons.js")).toBe(true)
  for (const [name, code] of output) expect(serverImports(name, code)).toEqual([])
}, 30000)

for (const { lesson, examples: programs } of wave2eLessons) {
  for (const [i, beat] of lesson.beats.entries()) {
    it(beat.playgroundExampleId + " has a valid preview and a resettable exercise", () => {
      const program = programs[i]!
      expect(program.id).toBe(beat.playgroundExampleId)
      expect(program.lessonId).toBe(lesson.id)
      expect(program.beatId).toBe("beat-" + (i + 1))
      expect(program.sourceCode).toContain(beat.sourceCode)
      expect(program.chart).toBe(beat.chart)
      for (const chart of [beat.chart!, ...(beat.relatedCharts ?? [])]) expect(issues(chart)).toEqual([])
      const lines = beat.sourceCode.split("\n")
      const { start, end } = previewRange(beat)
      expect(beat.highlightLines[0]!.startLine).toBeGreaterThan(start)
      expect(beat.highlightLines[0]!.startLine).toBeLessThanOrEqual(end)
      for (const line of beat.highlightLines) expect(lines[line.startLine - 1]?.trim()).toBeTruthy()
      expect(
        ts.transpileModule(lines.slice(start, end).join("\n"), { reportDiagnostics: true }).diagnostics,
      ).toEqual([])
      const run = beat.createRuntime!()
      onTestFinished(() => run.dispose?.())
      const initial = run.snapshot()
      const check = lesson.exercises.find((e) => e.beatId === beat.id)!.check!
      expect(check(initial)).toBe(false)
      for (const command of initial.actions.filter((a) => a.enabled)) {
        expect(run.dispatch(command.id).activePaths).toContain("")
        expect(run.reset()).toEqual(initial)
      }
      for (const id of paths[program.id]!) {
        const current = run.snapshot()
        expect(run.dispatch("unknown")).toBe(current)
        for (const disabled of current.actions.filter((a) => !a.enabled))
          expect(run.dispatch(disabled.id)).toBe(current)
        expect(current.actions.find((a) => a.id === id)?.enabled).toBe(true)
        const next = run.dispatch(id)
        for (const path of next.activePaths) expect([...beat.chart!.paths.values()]).toContain(path)
      }
      expect(check(run.snapshot())).toBe(true)
      expect(run.reset()).toEqual(initial)
    })
  }
}

function consumer() {
  const dir = mkdtempSync(join(workspace, ".wave2e-"))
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
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module", private: true }))
  return dir
}
it.each(["typescript-ts6", "typescript"])(
  "compiles all standalone charts, programs and snippets with %s",
  (compiler) => {
    const version = JSON.parse(
      readFileSync(join(workspace, "node_modules", compiler, "package.json"), "utf8"),
    ).version
    expect(version).toBe(compiler === "typescript-ts6" ? "6.0.3" : "7.0.2")
    const dir = consumer()
    const files = new Map([...examples, ...chooseAnEngine.examples].map((e) => [e.filename, e.sourceCode]))
    expect(files.size).toBe(examples.length + 1)
    for (const [name, snippet] of Object.entries({ browserSource, clusterSource, storageSource }))
      files.set(name + ".ts", snippet)
    for (const [key, code] of Object.entries(sources)) files.set("chart-" + key + ".ts", code)
    for (const { lesson } of [...wave2eLessons, chooseAnEngine])
      for (const { blocks } of lesson.proseSections)
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          expect(block.filename).toMatch(/^(?!w2[a-f]-)[\w.-]+\.ts$/u)
          expect(files.has(block.filename!)).toBe(false)
          files.set(block.filename!, block.code)
        }
    expect(files.size).toBeGreaterThan(examples.length + Object.keys(sources).length)
    for (const [name, code] of files) writeFileSync(join(dir, name), code)
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "../tsconfig.base.json",
        compilerOptions: { strict: true, noEmit: true, skipLibCheck: false, types: ["node"] },
        include: ["*.ts"],
      }),
    )
    const result = spawnSync(
      process.execPath,
      [join(workspace, "node_modules", compiler, "bin/tsc"), "-p", dir, "--pretty", "false"],
      { cwd: dir, encoding: "utf8", timeout: 180000 },
    )
    if (result.error) throw result.error
    expect({ status: result.status, diagnostics: result.stdout + result.stderr }).toEqual({
      status: 0,
      diagnostics: "",
    })
  },
  190000,
)
it("recovery-readiness-01 restarts Cluster over SQLite and returns while ReceiptRequested remains undischarged", () => {
  const example = wave2eExtraExamples[0]!
  expect(execute(example.filename, example.sourceCode)).toEqual({
    ready: true,
    seq: 1,
    pending: [
      { seq: 1, destination: "ReceiptRequested", status: expect.stringMatching(/^(pending|delivering)$/u) },
    ],
  })
}, 35000)

it("follows a View through termination, skips a private commit and resumes driver history exclusively", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { client, view } = yield* Ticket.address
      const driver = yield* StatechartEngine.StatechartEngine
      expect((yield* Effect.flip(client.snapshot))._tag).toBe("InstanceNotStarted")
      expect((yield* client.send.Resolve()).outcome).toBe("NotStarted")
      yield* client.start()
      yield* client.send.Assign({ assignee: "Mina" })
      const frames = yield* view.observe("owner", { positioned: true }).pipe(
        Stream.tap((frame) =>
          Effect.gen(function* () {
            if (frame.position.seq !== 2) return
            yield* client.send.AddNote({ text: "Private" })
            const read = yield* view.read("owner", {
              after: { chart: "Ticket", instance: "42", seq: 3 },
              positioned: true,
            })
            expect(read.position.seq).toBe(3)
            expect(read.value).toEqual(Option.some("Mina"))
            yield* client.send.Resolve()
          }),
        ),
        Stream.runCollect,
      )
      expect(frames.map((f) => f.position.seq)).toEqual([2, 4])
      const changes = yield* Stream.runCollect(driver.changes("Ticket", "42", { after: { seq: 2 } }))
      expect(changes.map((f) => f.cursor.seq)).toEqual([3, 4])
      expect(
        (yield* Effect.flip(Stream.runCollect(driver.changes("Ticket", "42", { after: { seq: 5 } }))))._tag,
      ).toBe("ChangesHistoryGap")
      expect(
        (yield* Effect.flip(view.read("owner", { after: { chart: "Ticket", instance: "42", seq: 5 } })))
          ._tag,
      ).toBe("PositionMismatch")
    }).pipe(Effect.provide(Ticket.live), Effect.scoped, Effect.timeout("5 seconds")),
  )
})
it("retains the child incarnation through Activity replacement and stale delivery", () => {
  const run = wave2eLessons.find((p) => p.lesson.slug === "activity-and-child-outcomes")!.lesson.beats[1]!
    .createRuntime!()
  const child = valueOf(run.snapshot(), "Child ref")
  const old = valueOf(run.snapshot(), "Activity ref")
  expect(valueOf(run.dispatch("Replace"), "Activity ref")).not.toBe(old)
  expect(valueOf(run.dispatch("Late"), "Reason")).toBe("Superseded")
  expect(valueOf(run.dispatch("Resolve"), "Child ref")).toBe(child)
  expect(valueOf(run.dispatch("Done"), "Child lane")).toBe("Indexed")
  expect(Effect.runSync(Coordinator.alternatives).blocked._tag).toBe("Success")
})

it("runs the copied Ticket examples against independent scopes", async () => {
  const birth = await Effect.runPromise(Ticket.birth)
  expect([birth.early.outcome, birth.refused.outcome, birth.handled.outcome]).toEqual([
    "NotStarted",
    "Refused",
    "Handled",
  ])
  const watched = await Effect.runPromise(Ticket.watchOwner.pipe(Effect.timeout("3 seconds")))
  expect(Option.getOrThrow(watched.current).seq).toBe(2)
  expect(watched.frames.map((f) => f.position.seq)).toEqual([2, 4])
  const { confirmed, page } = await Effect.runPromise(Ticket.confirmNote)
  expect(confirmed).toEqual({
    value: Option.some("Mina"),
    position: { chart: "Ticket", instance: "42", seq: 3 },
  })
  expect(page.entries.map((row) => row.seq)).toEqual([2])
  expect(page.next).toBe(3)
  const result = await Effect.runPromise(Ticket.readTicket)
  expect(result.ended).toMatchObject({ _tag: "Failure", failure: { _tag: "EndedBeforePresence" } })
  const rehearsal = Effect.runSync(Ticket.rehearse)
  expect(Option.getOrThrow(rehearsal.local).note).toEqual(Option.some("Call after lunch"))
  expect(rehearsal.publicOwner).toEqual({ _tag: "Some", value: "Mina" })
  expect(rehearsal.hypothetical._tag).toBe("Done")
})

function execute(filename: string, source: string) {
  const dir = consumer()
  writeFileSync(join(dir, filename), source)
  const output = execFileSync(process.execPath, ["--experimental-strip-types", filename], {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
  })
  return JSON.parse(output.trim().split("\n").at(-1)!)
}

it("migration-commit-01 commits a SQLite participant once and rereads its original receipt", () => {
  const example = wave2eExtraExamples[1]!
  const report = execute(example.filename, example.sourceCode)
  expect(report).toMatchObject({
    balance: 125,
    ledger: { availableBalance: 125, currency: "USD", entries: 0 },
    deadline: expect.any(Number),
    retained: report.deadline,
    first: { _tag: "Migrated", sourceSeq: 1, seq: 2 },
    receipt: { migrationId: upgrade.migrationId, sourceSeq: 1, seq: 2, epoch: report.first.epoch },
    retry: { ...report.first, _tag: "AlreadyMigrated" },
  })
  expect(report.confirmed).toEqual(report.receipt)
}, 35000)

it("redrives real SQLite notifications independently of the root incident", () => {
  const example = examples.find((e) => e.id === "incidents-and-parking-03")!
  const report = execute(example.filename, example.sourceCode)
  const { current, incident, rows, outstanding, queued, settled } = report
  expect(current).toMatchObject({
    target: { chartName: "Fulfillment", instanceId: "42" },
    seq: 1,
    origin: "Activity",
    cause: [{ kind: "Die", index: 0 }],
    duties: [{ kind: "Activity", state: "Failed" }],
  })
  expect(incident).toEqual(current)
  expect(JSON.stringify(incident)).not.toContain("synthetic failure")
  expect(report.blocked).toBe("InstanceParked")
  expect(rows).toMatchObject({
    head: { status: "parked", seq: 1, incidentId: { _tag: "Some", value: current.incidentId } },
    steps: [{ seq: 1 }],
    pending: [{ destination: "Pick", status: "exhausted", failures: 1 }],
    more: [{ destination: "Label", status: "exhausted", failures: 1 }],
    fleet: [{ instanceId: "42", incidentId: { _tag: "Some", value: current.incidentId } }],
    journal: [{ seq: 1, incidentId: current.incidentId }],
  })
  expect(JSON.stringify(rows.head.head)).toContain("Processing")
  expect(outstanding.head).toMatchObject({
    status: "parked",
    incidentId: { _tag: "Some", value: current.incidentId },
  })
  expect(outstanding.pending).toEqual([])
  expect(report.conflict).toBe("ParkIncidentConflict")
  expect(queued.outcome).toBe("Queued")
  expect(settled).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
  expect(report.remaining).toEqual([])
  expect(report.active).toContain("Processing")
}, 35000)

it("commits the same Account migration and retries through the IndexedDB participant", async () => {
  const browserRequire = createRequire(new URL("../../motive-browser/package.json", import.meta.url))
  const { IDBFactory } = browserRequire("fake-indexeddb") as { IDBFactory: new () => IDBFactory }
  const db = { database: "wave2e", namespace: "worker", indexedDB: new IDBFactory() }
  await Effect.runPromise(
    Effect.gen(function* () {
      const old = { timers: { Review: () => 1_800_000 } }
      const target = { chartName: AccountV1.name, instanceId: "42" }
      const { chartName, instanceId } = target
      const source = yield* AccountV1.registration(old)
      const previous = BrowserStatechartEngine.layer(AccountV1.toLayer(old), {
        beforeReady: Effect.void,
      }).pipe(Layer.provide(IndexedDbStorage.layer(db)))
      const before = yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(chartName, instanceId)
        return yield* engine.snapshot(chartName, instanceId)
      }).pipe(Effect.provide(previous, { local: true }))
      const beforeReady = Effect.gen(function* () {
        const request = { declaration: upgrade, instanceId }
        const migrationId = upgrade.migrationId
        const sourceSeq = before.seq
        const epoch = BrowserMigration.deriveEpoch({ root: target, sourceSeq, migrationId })
        const first = yield* BrowserMigration.migrate(request)
        const lookup = BrowserMigration.findMigrationReceipt({ target, migrationId, sourceSeq })
        const receipt = yield* lookup
        expect(first).toEqual({ _tag: "Migrated", sourceSeq: 1, seq: 2, migrationId, epoch })
        expect(receipt).toMatchObject({ sourceSeq: 1, seq: 2, migrationId, epoch })
        expect(yield* BrowserMigration.migrate({ ...request, migrationEpoch: epoch })).toEqual({
          ...first,
          _tag: "AlreadyMigrated",
        })
        expect(yield* lookup).toEqual(receipt)
      })
      const next = BrowserStatechartEngine.layer(
        AccountV2.toLayer({ timers: { Review: () => 3_600_000 } }),
        { beforeReady, migrationSources: [source] },
      ).pipe(Layer.provide(IndexedDbStorage.layer(db)))
      yield* Effect.gen(function* () {
        const after = yield* (yield* Engine.StatechartEngine).snapshot(chartName, instanceId)
        expect(after.seq).toBe(2)
        expect(Option.getOrThrow(after.at(Ledger))).toMatchObject({
          availableBalance: 125,
          currency: "USD",
          entries: 0,
        })
        expect(before.timers[0]!.deadline).toEqual(expect.any(Number))
        expect(after.timers[0]!.deadline).toEqual(before.timers[0]!.deadline)
      }).pipe(Effect.provide(next, { local: true }))
    }).pipe(Effect.timeout("15 seconds")),
  )
}, 20000)

it("keeps correlation on the exact Memory cause while a timer inherits its admission", async () => {
  const { admission, firing, local, copy } = await Effect.runPromise(
    Capture.capture.pipe(Effect.timeout("3 seconds")),
  )
  expect(admission).toEqual({ _tag: "ExternalAdmission", admissionId: '["Capture","42",2]' })
  expect(firing).toEqual({ _tag: "CommittedIntent", owner: Capture.target, seq: 2, actionIndex: 0 })
  expect(local).toEqual(Option.some({ caseId: "C7", desk: "refunds", route: { lane: 2 } }))
  expect(Provenance.correlationOf(admission)).toEqual(local)
  expect(Object.isFrozen(Option.getOrThrow(local))).toBe(true)
  expect(Object.isFrozen(Option.getOrThrow(local).route)).toBe(true)
  expect(copy).toEqual(Option.none())
  expect(Provenance.correlationOf(JSON.parse(JSON.stringify(firing)))).toEqual(Option.none())
  expect(JSON.stringify([admission, firing])).not.toContain("C7")
  expect(Capture.redact(admission, evidence).safe).toBe(true)
})

function experimentFor(id: string) {
  const beat = wave2eLessons.flatMap((p) => p.lesson.beats).find((b) => b.playgroundExampleId === id)!
  const run = beat.createRuntime!()
  onTestFinished(() => run.dispose?.())
  return run
}

it("keeps the last coherent frame through a race and a same-name artifact mismatch", () => {
  const run = experimentFor("committed-inspection-and-provenance-03")
  expect(valueOf(run.dispatch("Advance"), "Render")).toBe("Hold · mixed sequences")
  expect(run.dispatch("Advance").seq).toBe(2)
  run.dispatch("Other")
  const wrong = run.dispatch("Refresh")
  expect(valueOf(wrong, "Render")).toBe("Hold · wrong build")
  expect(valueOf(wrong, "Projection")).toBe("ReadModelProjectionError")
  expect(wrong.activePaths).toContain("Assigned")
  expect(run.dispatch("Original").activePaths).toContain("Resolved")
  expect(run.snapshot().seq).toBe(4)
})

it("forks from the pin, withholds a diff without the predecessor and rejoins the live head", () => {
  const run = experimentFor("explorer-01")
  run.dispatch("Pin")
  expect(run.dispatch("Advance").seq).toBe(2)
  expect(valueOf(run.dispatch("Fork"), "Retained diff")).toBe("Available")
  expect(valueOf(run.dispatch("Resolve"), "Live")).toBe("Assigned #3")
  expect(valueOf(run.dispatch("Prune"), "Retained diff")).toBe("Predecessor unavailable")
  expect(valueOf(run.dispatch("Advance"), "Fork")).toBe("Resolved #3")
  expect(run.dispatch("Live").seq).toBe(4)
  expect(valueOf(run.snapshot(), "Selection")).toBe("Following head")
  expect(valueOf(run.snapshot(), "Fork")).toBe("—")
})

it("keeps target authority, incident identity and outstanding payments separate", () => {
  const triage = experimentFor("operations-overview-01")
  expect(valueOf(triage.dispatch("Act"), "Result")).toBe("AccessDenied")
  triage.dispatch("Grant")
  triage.dispatch("Stale")
  expect(valueOf(triage.dispatch("Act"), "Result")).toBe("ParkIncidentConflict")
  triage.dispatch("Refresh")
  expect(valueOf(triage.dispatch("Act"), "Result")).toBe("Queue a duty repair")
  triage.dispatch("Retire")
  expect(valueOf(triage.dispatch("Act"), "Result")).toBe("TreeInstanceStillRunning")
  const run = experimentFor("incidents-and-parking-03")
  expect(valueOf(run.dispatch("Outbox"), "Instance status")).toBe("Parked · P7")
  expect(valueOf(run.dispatch("Stale"), "Disposition")).toBe("ParkIncidentConflict")
  expect(valueOf(run.dispatch("Interrupt"), "Exhausted")).toBe("None")
})

it("compares real state identities and directional message contracts", () => {
  for (const variant of Object.values(Releases.variants)) expect(issues(variant)).toEqual([])
  const rename = Releases.compare("Rename")
  expect(rename).toMatchObject({ same: false, forward: true, rollback: false })
  expect(rename.after.states[1]).toMatchObject({ id: "parcel", path: "Boxed" })
  expect(Releases.compare("Unmarked").after.states[1]!.id).not.toBe("parcel")
  const field = Releases.compare("Field").after
  expect(field.states[1]!.fields).toEqual(["count"])
  expect(Releases.compare("Topology").after.states[1]!.kind).toBe("Compound")
})

it("boots every Wave 2E browser program in the Playground sandbox", () => {
  for (const program of [...wave2eLessons, chooseAnEngine].flatMap((p) => p.examples)) {
    if (program.mode !== "browser") continue
    const javascript = ts.transpileModule(program.sourceCode, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    }).outputText
    const loaded = createSandboxSession()({ type: "load", javascript })
    expect(loaded.error).toBeUndefined()
    expect(loaded.status).toBe("Running")
    expect(loaded.chartName).toBe(program.chart!.name)
  }
})
