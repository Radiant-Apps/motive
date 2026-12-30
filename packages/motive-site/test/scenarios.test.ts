import { main as callMain } from "../src/lessons/charts/callProgram.js"
import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { it } from "@effect/vitest"
import { Migration, Selection, Simulator } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { DateTime, Effect, Layer, Option, Result } from "effect"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { ScenarioId } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  DecisionV1Chart,
  Defer,
  GraphV1Chart,
  NodeV1Chart,
  Pause,
} from "../src/scenarios/charts/migrationV1.js"
import {
  Decision,
  DecisionMigration,
  DecisionV2Chart,
  GraphMigration,
  GraphV2Chart,
  NodeMigration,
  NodeV2Chart,
  Paused,
  reviewView,
  verificationView,
} from "../src/scenarios/charts/migrationV2.js"
import {
  RetryNow,
  SendChart,
  Write,
  blockedView,
  sameEdit,
  sendingView,
  staged,
  threadHead,
} from "../src/scenarios/charts/sendChart.js"
import * as Ticket from "../src/scenarios/charts/ticketChart.js"

const chartFiles = {
  ticket: "ticketChart.ts",
  send: "sendChart.ts",
  desk: "deskChart.ts",
  migration: "migrationV2.ts",
  migrationV1: "migrationV1.ts",
} as const
const root = fileURLToPath(new URL("../src/scenarios/", import.meta.url))
const dataRoot = fileURLToPath(new URL("../src/data/", import.meta.url))

it.each(Object.values(chartFiles))("fits the source of %s in a narrow code frame", (filename) => {
  const source = readFileSync(join(root, "charts", filename), "utf8")
  expect(source).toContain('from "@radiantops/motive"')
  expect(source).toContain('from "effect"')
  expect(source).toContain("Statechart.make(")
  for (const line of source.split("\n")) expect(line.length).toBeLessThanOrEqual(58)
})

it("keeps server imports and fictitious APIs out of the browser graph and all exhibits", () => {
  const dirs = [root, dataRoot, join(root, "../lessons")]
  let count = 0
  for (const dir of dirs) {
    const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    for (const file of files) {
      count++
      const source = readFileSync(join(file.parentPath, file.name), "utf8")
      expect(source).not.toMatch(/["']node:|`node:(?!\*`)/)
      for (const forbidden of ["Motive.machine", "@motive/", "@effect/schema"])
        expect(source).not.toContain(forbidden)
    }
  }
  expect(count).toBeGreaterThanOrEqual(15)
})

it("publishes verified lesson companions and the complete deployment reference", () => {
  const catalog = createSiteCatalog()
  for (const doc of catalog.lessons) {
    expect(catalog.getLesson(doc.id)).toBe(doc)
    expect(doc.title.trim().length).toBeGreaterThan(0)
    expect(doc.deck.trim().length).toBeGreaterThan(0)
    expect([undefined, ...ScenarioId.literals]).toContain(doc.companionScenario)
    const sectionIds = new Set(doc.beats.map((beat) => beat.id))
    for (const section of doc.proseSections) {
      expect(section.id.trim().length).toBeGreaterThan(0)
      expect(sectionIds.has(section.id)).toBe(false)
      sectionIds.add(section.id)
      const voucherAnchor =
        doc.id === "capacity-and-settlement/resource-settlement-and-retention" &&
        /^beat-[123]$/u.test(section.id)
      const unheaded =
        voucherAnchor ||
        (doc.id === "child-charts/ports" && (section.id === "gateway" || section.id === "beat-1")) ||
        (doc.id === "reference/overview" && section.id === "explorer") ||
        (doc.id === "events-and-transitions/event-schemas" && section.id === "events") ||
        (doc.id === "actions/entry" && section.id === "ticket-chart") ||
        (doc.id === "actions/update" && section.id === "incident") ||
        (doc.id === "time/timers-and-arm" && section.id === "checkout") ||
        (doc.id === "data-and-queries/data-and-facets" && section.id === "state-scoped-data") ||
        (doc.id === "data-and-queries/queries" && section.id === "query-perspective-selection") ||
        (doc.id === "observability/provenance-causation-and-tracing" && section.id === "channels") ||
        (doc.id === "supervision/required-and-optional-defect-dispositions" &&
          section.id === "supervise-a-release")
      expect(section.heading).toMatch(unheaded ? /^$/u : /\S/u)
      expect(section.blocks.length === 0).toBe(voucherAnchor)
      for (const block of section.blocks) {
        const text =
          "text" in block
            ? block.text
            : block._tag === "Code"
              ? block.code
              : block._tag === "Table"
                ? block.rows.flat().join(" ")
                : block._tag === "Explorable"
                  ? block.title + " " + block.outcome
                  : block.items
                      .flatMap(({ lead, detail, points }) => [lead, detail, ...(points ?? [])])
                      .join(" ")
        for (const forbidden of ["Motive.machine", "@motive/", "@effect/schema"]) {
          expect(text).not.toContain(forbidden)
        }
      }
    }
  }

  const deployment = catalog.getLesson("deployment/overview")!
  const deploymentText = deployment.proseSections
    .flatMap((section) =>
      section.blocks.flatMap((block) =>
        block._tag === "List"
          ? block.items.map(({ lead, detail }) => [lead, detail].join(" "))
          : "text" in block
            ? block.text
            : block._tag === "Code"
              ? block.code
              : "",
      ),
    )
    .join("\n")
  expect(deploymentText).toContain("ClusterStatechartEngine")
  expect(deploymentText).toContain("StatechartStorage")
  expect(deploymentText).toContain("SqlClient")
  expect(deployment.proseSections.map(({ id }) => id)).toEqual([
    "infrastructure-as-effects",
    "app-descriptor-and-node-host",
    "single-sqlclient-architecture",
    "cloud-bindings-and-browser-sessions",
    "sandbox-vault",
    "target-operations-matrix",
    "rpc-transport-and-operations",
  ])
  for (const fact of [
    "@radiantops/motive-alchemy",
    "Motive.make",
    "Motive.expose",
    "Motive.inspect",
    "Platform.App<Desk>()",
    "Desk.make(",
    "yield* AWS.S3.PutObject(bucket)",
    "s3:PutObject",
    "TicketDesk.make(",
    "const desk = yield* TicketDesk",
    "const client = yield* desk.connect()",
    "Browser.connect(",
    "Node.serveGateway(",
    "Sandbox.externalVault(",
    "Sandbox.daytona(",
    "Sandbox.modal(",
    "MultiWriterDatabase",
    "beforeServe",
    "memory: false",
    "Restart the Node runner",
    "local stack state with encrypted `Redacted` secrets",
    "D1 or Durable Objects",
    "allowInsecureLoopback",
    "Verified live",
    "Preview means typechecked and planned offline",
    "maxRequestSize",
    "migrationSources",
    "Node.purgeTree",
  ])
    expect(deploymentText).toContain(fact)
  expect(deploymentText).not.toMatch(/has yet to ship|planned Wave 3|\/var\/lib\/postgresql\/data/u)
})

it("restores the assigned ticket and keeps its resolution after the assignment ends", () => {
  const fresh = Effect.runSync(Simulator.make(Ticket.TicketChart, { input: { ticketId: "67" } }))
  const banner = (sim: typeof fresh) => Option.getOrNull(Selection.option(Ticket.banner, sim.snapshot))
  const send = (sim: typeof fresh, event: Parameters<typeof fresh.send>[0]) =>
    Result.getOrThrow(sim.send(event))
  expect(banner(fresh)).toBeNull()
  const first = send(fresh, Ticket.Assign.make({ assignee: "Ada" }))
  const next = send(first, Ticket.Assign.make({ assignee: "Sam" }))
  expect(banner(next)).toEqual({ id: "67", who: "Sam" })
  const paused = send(next, Ticket.Pause.make({ reason: "Waiting on customer" }))
  expect(banner(paused)).toBeNull()
  expect(Option.getOrThrow(Selection.option(Ticket.pausedView, paused.snapshot)).reason).toBe(
    "Waiting on customer",
  )
  const resumed = send(paused, Ticket.Resume.make({}))
  expect(banner(resumed)).toEqual({ id: "67", who: "Sam" })
  const resolved = send(resumed, Ticket.Resolve.make({ summary: "Fixed root cause" }))
  expect(resolved.snapshot._tag).toBe("Done")
  expect(banner(resolved)).toBeNull()
  expect(Option.getOrThrow(Selection.option(Ticket.resolvedView, resolved.snapshot))).toMatchObject({
    value: { assignee: "Sam", summary: "Fixed root cause" },
  })
})

it("retains a timed-out edit and retires only that submission when another is queued", () => {
  const sim = Effect.runSync(
    Simulator.make(SendChart, {
      input: { thread: "thread", head: 5 },
      timers: { Deadline: ({ input }) => input.milliseconds },
    }),
  )
  const edit = { editId: "A", submission: "thread/A" }
  const a = staged(edit, "First")
  expect(sameEdit(a, staged(edit, "Changed"))).toBe(false)
  const pending = Result.getOrThrow(sim.send(a))
  const timeout = Result.getOrThrow(pending.advance("30 seconds"))
  expect(Option.getOrThrow(Selection.option(blockedView, timeout.snapshot))).toMatchObject({
    pending: edit,
    reason: "TimedOut",
  })
  const retry = Result.getOrThrow(timeout.send(RetryNow.make({})))
  const b = staged({ editId: "B", submission: "thread/B" }, "Second")
  const queued = Result.getOrThrow(retry.send(b))
  const completed = Result.getOrThrow(queued.resolve(Write, { head: 6 }))
  expect(Option.getOrThrow(Selection.option(sendingView, completed.snapshot)).pending).toEqual(b.edit)
  expect(Option.getOrThrow(Selection.option(threadHead, completed.snapshot))).toEqual({
    thread: "thread",
    head: 6,
    queue: [b.edit],
  })
  const acknowledged = completed.trace.flatMap(
    (entry) =>
      entry.step?.plan.flatMap((intent) =>
        intent._tag === "Settle" && intent.operation._tag === "Acknowledge" ? [intent.operation.key] : [],
      ) ?? [],
  )
  expect(acknowledged).toEqual(["thread/A"])
})

const surviving = ["", "Working", "Working.Ready", "Working.Ready.Review", "Working.Ready.Review.InInbox"]
const restored = [...surviving, "Working.Ready.FactVerification", "Working.Ready.FactVerification.FactIdle"]
const rootId = "review-desk"
const card = { cardId: "N-001", round: 2 }
const epoch = BrowserMigration.deriveEpoch({
  root: { chartName: "Graph", instanceId: rootId },
  sourceSeq: 1,
  migrationId: GraphMigration.migrationId,
})

it.effect(
  "retains the original ReviewSla token while restoring either review choice with no entry replay",
  () =>
    Effect.gen(function* () {
      const startAt = DateTime.makeUnsafe("2026-09-08T10:00:00Z")
      const initial = yield* Simulator.make(DecisionV1Chart, {
        input: card,
        startAt,
        timers: { ReviewSla: "30 minutes" },
      })
      const later = Result.getOrThrow(initial.advance("12 minutes"))
      for (const [snapshot, choice] of [
        [later.snapshot, "InInbox"],
        [Result.getOrThrow(later.send(Defer.make({}))).snapshot, "Deferred"],
      ] as const) {
        const source = Migration.source({ chart: DecisionV1Chart, snapshot })
        const result = yield* Migration.prepare(DecisionMigration, source, {
          now: DateTime.toEpochMillis(later.now),
        })
        expect(result.snapshot.seq).toBe(snapshot.seq + 1)
        expect(result.microsteps).toBe(0)
        expect(result.snapshot.timers).toHaveLength(1)
        const timer = initial.snapshot.timers[0]!
        expect(timer.deadline).toBe(DateTime.toEpochMillis(startAt) + 1_800_000)
        expect(result.snapshot.timers[0]).toMatchObject({
          ref: timer.ref,
          revision: timer.revision,
          deadline: timer.deadline,
        })
        expect(Option.getOrThrow(result.snapshot.at(Decision))).toMatchObject(card)
        expect(Option.getOrThrow(Selection.option(reviewView, result.snapshot)).substate._tag).toBe(choice)
        expect(Option.getOrThrow(Selection.option(verificationView, result.snapshot)).substate._tag).toBe(
          "FactIdle",
        )
      }
      const paused = Result.getOrThrow(later.send(Pause.make({ reason: "Missing source" })))
      const rejected = yield* Effect.flip(
        Migration.prepare(
          DecisionMigration,
          Migration.source({ chart: DecisionV1Chart, snapshot: paused.snapshot }),
        ),
      )
      expect(rejected._tag).toBe("MigrationRejected")
    }),
)

// Resolve both test adapters through the packages that own their pinned dependencies.
const browserRequire = createRequire(new URL("../../motive-browser/package.json", import.meta.url))
const { IDBFactory } = browserRequire("fake-indexeddb") as { IDBFactory: new () => IDBFactory }

it.effect(
  "commits Decision → Node → Graph and replays the browser receipt across actual IndexedDB generations",
  () =>
    Effect.gen(function* () {
      const db = { database: "site-migration", namespace: "worker", indexedDB: new IDBFactory() }
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-09-08T10:00:00Z"))
      yield* TestClock.setTime(start)
      const oldTimers = { timers: { ReviewSla: () => 1_800_000 } }
      const migrationSources = [
        yield* GraphV1Chart.registration(),
        yield* NodeV1Chart.registration(),
        yield* DecisionV1Chart.registration(oldTimers),
      ]
      const previous = BrowserStatechartEngine.layer(
        Layer.mergeAll(GraphV1Chart.toLayer(), NodeV1Chart.toLayer(), DecisionV1Chart.toLayer(oldTimers)),
        { beforeReady: Effect.void },
      ).pipe(Layer.provide(IndexedDbStorage.layer(db)))
      const before = yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start("Graph", rootId, Engine.StartInput.make({ input: card }))
        const graph = yield* engine.snapshot("Graph", rootId)
        const born = {
          while: (e: { readonly _tag: string }) => e._tag === "InstanceNotStarted",
          times: 100,
        }
        const node = yield* engine
          .snapshot("Node", Identity.child(graph.children[0]!))
          .pipe(Effect.retry(born))
        return yield* engine
          .snapshot("Decision", Identity.child(node.children[0]!))
          .pipe(Effect.retry(born))
      }).pipe(Effect.provide(previous, { local: true }))
      yield* TestClock.adjust("12 minutes")
      const beforeReady = Effect.gen(function* () {
        const run = BrowserMigration.migrateTree({
          declaration: GraphMigration,
          rootId,
          child: (candidate) =>
            Option.some(
              candidate.chartName === "Node"
                ? BrowserMigration.child(NodeMigration)
                : BrowserMigration.child(DecisionMigration),
            ),
        })
        const first = yield* run
        expect(first.epoch).toBe(epoch)
        expect(first.committed.map((r) => r.chartName)).toEqual(["Decision", "Node", "Graph"])
        expect(first.root).toMatchObject({ _tag: "Migrated", seq: 2, sourceSeq: 1 })
        expect(yield* run).toMatchObject({
          root: { _tag: "AlreadyMigrated", seq: 2, sourceSeq: 1 },
          epoch,
          committed: [],
        })
      })
      const next = BrowserStatechartEngine.layer(
        Layer.mergeAll(
          GraphV2Chart.toLayer(),
          NodeV2Chart.toLayer(),
          DecisionV2Chart.toLayer({ timers: { ReviewSla: () => 3_600_000 } }),
        ),
        { beforeReady, migrationSources },
      ).pipe(Layer.provide(IndexedDbStorage.layer(db)))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const after = yield* engine.snapshot("Decision", before.instanceId)
        expect(after.configuration).toEqual(restored)
        expect(after.timers[0]).toMatchObject({ ref: before.timers[0]!.ref, deadline: start + 1_800_000 })
        expect(after.seq).toBe(2)
        // V2 would wait another hour if it ran Working's timer binding again.
        yield* TestClock.adjust(18 * 60_000 - 1)
        expect((yield* engine.snapshot("Decision", before.instanceId)).seq).toBe(2)
        yield* TestClock.adjust(1)
        const overdue = yield* engine
          .snapshot("Decision", before.instanceId)
          .pipe(Effect.repeat({ while: (frame) => frame.seq === 2, times: 50 }))
        expect(Option.getOrThrow(overdue.at(Paused)).reason).toBe("Review overdue")
        expect(overdue.timers).toEqual([])
      }).pipe(Effect.provide(next, { local: true }))
    }),
)

// A full-file snapshot lets --update regenerate the source exhibits without a
// loader plugin or a second copy of the chart logic.
it("reproduces every source exhibit from the compiled charts", async () => {
  const exhibits =
    "// Generated from the compiled charts. Refresh with scenarios.test.ts --update.\n" +
    "export const exhibits = {\n" +
    Object.entries(chartFiles)
      .map(([key, filename]) => {
        const text = readFileSync(join(root, "charts", filename), "utf8").trimEnd()
        const literal = text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${")
        return "  " + key + ": `" + literal + "`,\n"
      })
      .join("") +
    "}\n"
  await expect(exhibits).toMatchFileSnapshot("../src/scenarios/exhibits.ts")
})

it.effect("executes both live calls through the scoped Node entry effect", () =>
  Effect.gen(function* () {
    const { before, connected, hungUp, standupAfter, supportAfter } = yield* callMain
    expect(before.seq).toBe(1)
    expect(connected).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
    expect(hungUp).toMatchObject({ outcome: "Handled", position: { seq: 4 } })
    expect(standupAfter.configuration).toEqual(["", "Idle"])
    expect(supportAfter.configuration).toEqual(["", "Connected", "Connected.Live"])
    expect(supportAfter.seq).toBe(2)
  }),
)
