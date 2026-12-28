import { readFileSync } from "node:fs"
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { compile, Engine, Identity, ruleDigest, type Snapshot } from "@radiantops/motive/driver"
import { workId } from "../src/BrowserRuntime.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { expiryId } from "../src/SnapshotCodec.js"
import { cases, declared, everything, waiting, type Recorded } from "./stored-format/cases.js"
import { differences } from "./stored-format/compare.js"
import { load, read, save, type Row, type Saved } from "./stored-format/database.js"

// Recorded before restart. A fresh database written during the test cannot catch a format regression.
const recorded = (file: string): Recorded =>
  JSON.parse(readFileSync(new URL(`./stored-format/${file}.json`, import.meta.url), "utf8"))
const database = "motive"
const worker = <E>(indexedDB: IDBFactory, charts: Effect.Effect<void, E, Engine.StatechartEngine>) =>
  BrowserStatechartEngine.layer(Layer.effectDiscard(charts), { beforeReady: Effect.void }).pipe(
    Layer.provideMerge(IndexedDbStorage.layer({ database, namespace: "stored", indexedDB })),
  )

for (const [name, file, make] of [
  ["recorded machines keep their history and finish their work", "browser", cases.charts],
  ["recorded work reaches the machines and stores it is meant for", "browser", cases.handover],
  ["an upgrade that a worker left half done goes on where it stopped", "browser", cases.cut],
  ["recorded charts keep their version, their pools and a redrive that is running", "browser", cases.rules],
  ["a recorded event of a component reaches its listener", "browser", cases.bell],
  ["a recorded message whose receipt has expired is not taken again", "browser", cases.forgotten],
  ["one worker finishes the work of all recorded machines", "browser", everything],
  ["recorded messages that nobody has read reach their machines once and in order", "waiting", waiting],
] as const)
  it.live(
    name,
    () =>
      Effect.gen(function* () {
        const saved = recorded(file)
        const indexedDB = new IDBFactory()
        yield* Effect.promise(() => load(indexedDB, database, saved.database))
        const { charts, finish } = yield* make({
          recorded: saved,
          rows: (store) => Effect.promise(() => read(indexedDB, database, store)),
        })
        yield* Effect.provide(finish, worker(indexedDB, charts), { local: true })
      }),
    30000,
  )

it("recorded steps name the rules of the same charts", () => {
  const digests = new Map(
    Object.values(declared)
      .flat()
      .map((chart) => [chart.name, ruleDigest(compile(chart))]),
  )
  const steps = recorded("browser").database.stores.steps!.rows
  expect(new Set(steps.map((step) => step.chartName))).toEqual(new Set(digests.keys()))
  for (const { chartName, rules } of steps)
    expect([chartName, rules]).toEqual([chartName, digests.get(String(chartName))])
})

/** The name that the browser would give this work now. */
const nameNow = ({ kind, payloadJson }: Row) => {
  const { ref, attempt, provider, generation, message } = JSON.parse(String(payloadJson))
  const run = (occurrence: object, status: string) => workId({ ...occurrence, status } as Snapshot.Member)
  switch (kind) {
    case "Activity":
      return run({ ref, attempt }, "Running")
    case "Timer":
      return run(message.header.packet, "Running")
    case "Retry":
      return run(message.header.packet, "Retrying")
    default:
      return expiryId(provider, generation)
  }
}
it("recorded rows have the names that the browser would give them now", () => {
  const { duties, births, migration_fences: fences } = recorded("browser").database.stores
  // With another name, an upgrade would not find the work that a machine had started before.
  for (const kind of ["Activity", "Timer", "Retry", "Expiry"]) {
    const work = duties!.rows.filter((row) => row.kind === kind)
    expect([kind, work.length > 0]).toEqual([kind, true])
    expect(work.map(nameNow)).toEqual(work.map((row) => row.id))
  }
  for (const { instanceId, generation, attempt } of births!.rows)
    expect(Identity.child({ ref: String(generation), attempt: Number(attempt) })).toBe(instanceId)
  // The whole tree has the name of the upgrade of its root.
  const roots = fences!.rows.filter((row) => row.instanceId === row.rootInstanceId)
  expect(roots.length).toBeGreaterThan(0)
  for (const { chartName, instanceId, sourceSeq, migrationId, epoch } of roots)
    expect(
      BrowserMigration.deriveEpoch({
        root: { chartName: String(chartName), instanceId: String(instanceId) },
        sourceSeq: Number(sourceSeq),
        migrationId: String(migrationId),
      }),
    ).toBe(epoch)
})

it.live("the recorded databases have the same stores as a new one", () =>
  Effect.gen(function* () {
    const shape = ({ version, stores }: Saved) => ({
      version,
      stores: Object.fromEntries(
        Object.entries(stores).map(([name, { keyPath, indexes }]) => [name, { keyPath, indexes }]),
      ),
    })
    const indexedDB = new IDBFactory()
    yield* Effect.provide(Engine.StatechartEngine, worker(indexedDB, Effect.void), { local: true })
    const now = shape(yield* Effect.promise(() => save(indexedDB, database)))
    // Version 9 extends duty records with optional retry evidence. The v8
    // fixtures exercise the upgrade without changing keys or indexes.
    expect(now.version).toBe(9)
    for (const file of ["browser", "waiting"])
      expect(shape(recorded(file).database)).toEqual({ ...now, version: 8 })
    // In `browser.json` every store has rows, so a change to any of them is noticed.
    for (const [name, store] of Object.entries(recorded("browser").database.stores))
      expect([name, store.rows.length > 0]).toEqual([name, true])
  }),
)

// `browser:real` compares what a browser records with the saved files. It must not take a real difference for
// another time or another random name.
type Cells = Record<string, unknown>
const find = (rows: readonly Row[], cells: Cells) =>
  rows.find((row) => Object.entries(cells).every(([key, value]) => row[key] === value))! as Cells
/** Write another value in every place that has this one. */
const replace = <A>(own: A, from: unknown, to: unknown): A =>
  JSON.parse(JSON.stringify(own).replaceAll(String(from), String(to)))
const timerIn = (duties: readonly Row[]) => Number(find(duties, { kind: "Timer" }).nextDeliverAt)
const changes: Record<string, (stores: Record<string, readonly Row[]>, own: Recorded) => Recorded | void> =
  {
    "an address": ({ duties }) => {
      find(duties!, { destination: "Upstairs/Front/Heard" }).destination = "Upstairs/Front/Wrong"
    },
    "how a text is escaped": ({ steps }) => {
      const [step] = steps as [Cells]
      step.eventJson = String(step.eventJson).replace('"', '\\"')
    },
    "the digest of an input": ({ heads }) => {
      find(heads!, { instanceId: "finished" }).birthDigest = "a".repeat(64)
    },
    "the digest of a message": ({ receipts }) => {
      find(receipts!, { key: "second" }).contentDigest = "a".repeat(64)
    },
    "the digest of a large field": ({ head_fields: fields }) => {
      find(fields!, { chartName: "Note" }).digest = "a".repeat(64)
    },
    "a start that two machines share": ({ heads }) => {
      const [one, two] = heads as [Cells, Cells]
      one.startId = two.startId
    },
    "two children that change places": ({ births }) => {
      const [one, two] = births!.filter((birth) => birth.parentInstanceId === "whole") as [Cells, Cells]
      ;[one.instanceId, two.instanceId] = [two.instanceId, one.instanceId]
    },
    "when a timer is due": ({ duties }) => {
      const timer = find(duties!, { kind: "Timer" })
      timer.nextDeliverAt = Number(timer.nextDeliverAt) + 86_400_000
    },
    "when the state of its machine says that a timer is due": ({ duties, heads }) => {
      const { nextDeliverAt } = find(duties!, { kind: "Timer" })
      const head = find(heads!, { chartName: "Order", instanceId: "open" })
      head.bodyJson = String(head.bodyJson).replace(
        String(nextDeliverAt),
        String(Number(nextDeliverAt) + 1),
      )
    },
    "a timer that takes a little longer": ({ duties }, own) =>
      replace(own, timerIn(duties!), timerIn(duties!) + 400),
    "when the history says that a timer is due": ({ duties }, own) => ({
      ...own,
      timelines: replace(own.timelines, timerIn(duties!), timerIn(duties!) + 86_400_000),
    }),
    "how long a receipt is kept": ({ receipts }) => {
      const receipt = receipts!.find((row) => row.expiresAt !== null) as Cells
      receipt.expiresAt = Number(receipt.expiresAt) + 86_400_000
    },
    "an ID in another format": ({ heads }, own) =>
      replace(own, heads![0]!.startId, "0b5e4d2a-7c1f-4a3e-9d8b-6f2c1a0e5d47"),
    "a count that is saved as text": ({ duties }) => {
      const message = duties!.find((row) => row.kind === "ChildEmit" && Number(row.attempts) > 0) as Cells
      message.attempts = String(message.attempts)
    },
    "how often work was tried": ({ duties }) => {
      find(duties!, { kind: "Timer" }).attempts = 1
    },
    "a row that is there twice": ({ receipts }) => {
      ;(receipts as Row[]).push(receipts![0]!)
    },
  }
for (const [what, change] of Object.entries(changes))
  it(`the comparison of recordings notices ${what}`, () => {
    const own = recorded("browser")
    const stores = Object.entries(own.database.stores).map(([name, { rows }]) => [name, rows])
    expect(differences(change(Object.fromEntries(stores), own) ?? own, recorded("browser"))).not.toEqual([])
  })
it("the comparison of recordings notices another version, but not other times and names", () => {
  const saved = recorded("browser")
  const other = { ...saved, database: { ...saved.database, version: saved.database.version + 1 } }
  expect(differences(other, saved)).toHaveLength(1)
  // Thirteen digits are enough for the next centuries.
  const { startId } = saved.database.stores.heads!.rows[0]!
  const later = JSON.stringify(replace(saved, startId, "A".repeat(20))).replaceAll(
    /\b1798\d{9}\b/g,
    (time) => String(Number(time) + 1e12),
  )
  expect(differences(JSON.parse(later), saved)).toEqual([])
})
it("the comparison of recordings accepts a retry whose step is saved late", () => {
  const own = recorded("browser")
  const step = find(own.database.stores.steps!.rows, { chartName: "Upload", seq: 2 })
  step.occurredAt = Number(step.occurredAt) + 650
  expect(differences(own, recorded("browser"))).toEqual([])
})
