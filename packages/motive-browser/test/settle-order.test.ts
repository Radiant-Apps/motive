import { Effect, Layer, Option } from "effect"
import { IDBFactory } from "fake-indexeddb"
import {
  changesProvider,
  keepsCounting,
  keepsUnnumbered,
  migration,
  noticesPublication,
  numbersWithoutExpiry,
  settleOrder,
  type Charts,
  type Move,
  type Parts,
} from "../../motive/test/settle-order.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbDatabase, type DutyRow } from "../src/internal.js"

const indexedDB = new IDBFactory()
const options = (namespace: string) => ({ database: "settle-order", namespace, indexedDB })
const storage = (namespace: string) => IndexedDbStorage.layer(options(namespace))
const host = (_: string, charts: Charts) =>
  BrowserStatechartEngine.layer(charts, { beforeReady: Effect.void })
const fresh = (test: string, charts: Charts) => Layer.provideMerge(host(test, charts), storage(test))
settleOrder(fresh)
numbersWithoutExpiry(fresh)
keepsCounting(storage, host, (to) => BrowserMigration.migrate(migration(to)))
/** Read the saved jobs of one test, and write back the ones it changes. */
const duties = (namespace: string, change = (row: DutyRow) => row) =>
  Effect.gen(function* () {
    const raw = yield* IndexedDbDatabase.openExisting(options(namespace))
    return yield* IndexedDbDatabase.transaction(
      raw,
      ["duties"],
      "readwrite",
      "strict",
      function* (tx) {
        const duties = tx.objectStore("duties")
        const all: (DutyRow & { namespace: string })[] = yield* IndexedDbDatabase.request(duties.getAll())
        const rows = all.filter((row) => row.namespace === namespace)
        for (const row of rows) {
          const next = change(row)
          if (next !== row) yield* IndexedDbDatabase.request(duties.put({ ...next, namespace }))
        }
        return rows
      },
      (cause) => IndexedDbDatabase.accessError(options(namespace), "fixture", "WriteFailed", cause),
    )
  }).pipe(Effect.scoped)
const migrate = (move: Move) => BrowserMigration.migrate(move)
noticesPublication(fresh, migrate)
const migrateTree = ({ root, child }: Parts) =>
  BrowserMigration.migrateTree({
    declaration: root,
    rootId: "rack",
    child: () => Option.some(BrowserMigration.child(child)),
  })
changesProvider(storage, host, {
  migrate,
  migrateTree,
  count: (test) => Effect.map(duties(test), (rows) => rows.length),
  postpone: (test, nextDeliverAt) =>
    duties(test, (row) => ({
      ...row,
      status: "pending",
      claimEpoch: null,
      nextDeliverAt: nextDeliverAt ?? 0,
    })),
  restores: false,
})
keepsUnnumbered(storage, host, (test, change) =>
  Effect.gen(function* () {
    let found = 0
    yield* duties(test, (row) => {
      if (row.kind !== "Acknowledge") return row
      found++
      return { ...row, payloadJson: change(row.payloadJson) }
    })
    if (found !== 1) return yield* Effect.die(new Error("Expected one saved Acknowledge"))
  }),
)
