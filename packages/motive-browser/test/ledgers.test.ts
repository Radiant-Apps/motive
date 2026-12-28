import { expect, it } from "@effect/vitest"
import { Effect, Layer, Option, Schema } from "effect"
import { IDBFactory, IDBKeyRange, IDBObjectStore } from "fake-indexeddb"
import { afterEach, vi } from "vitest"
import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine } from "../src/index.js"
import {
  IndexedDbDatabase,
  IndexedDbStorage,
  type Grant,
  type ProviderLedgerRow,
  type StepCommitInput,
} from "../src/internal.js"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
/** The end of a part that no change has replaced yet. */
const current = Number.MAX_SAFE_INTEGER
const config = (retention = 100) => ({
  database: "workshop",
  namespace: "tools",
  indexedDB: new IDBFactory(),
  retention,
})
const owner = { chartName: "Workshop", instanceId: "main" }
const guest = { chartName: "Guest", instanceId: "visitor" }

function step(
  grant: Grant,
  seq: number,
  providerLedgers: readonly ProviderLedgerRow[] = [],
): StepCommitInput {
  const { chartName, instanceId, epoch } = grant
  const target = { chartName, instanceId }
  return {
    target,
    epoch,
    previousSeq: seq - 1,
    status: "running",
    headJson: '{"status":"Running"}',
    through: seq,
    step: {
      ...target,
      seq,
      occurredAt: seq,
      eventJson: "{}",
      provenanceJson: "{}",
      traceJson: "[]",
      undoJson: "{}",
    },
    putMembers: [],
    removeMembers: [],
    providerLedgers,
  }
}
interface Request {
  readonly id: string
  readonly order: number
  readonly status: string
}
const pool = (
  providerId: string,
  revision: number,
  entries: readonly Request[],
  keys: readonly string[],
) => ({
  ...owner,
  providerId,
  revision,
  updatedAt: revision,
  ledgerJson: JSON.stringify({
    open: true,
    next: revision,
    entries,
    retention: keys.map((keyId) => ({ keyId })),
  }),
})
const saved = (options: IndexedDbDatabase.Options, change?: (rows: IDBObjectStore) => void) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* IndexedDbDatabase.openExisting(options)
      return yield* IndexedDbDatabase.transaction(
        handle,
        ["provider_entries"],
        "readwrite",
        "strict",
        function* (tx): IndexedDbDatabase.Program<{ readonly since: number; readonly until: number }[]> {
          const rows = tx.objectStore("provider_entries")
          change?.(rows)
          return yield* IndexedDbDatabase.request(rows.getAll())
        },
        (cause) => IndexedDbDatabase.accessError(options, "fixture", "Failed", cause),
      )
    }),
  )

// Browsers have a global IDBKeyRange, and the store then prunes by range. Node has none.
for (const [retention, ranges] of [0, 1, 7, Infinity].flatMap((n) => [
  [n, true] as const,
  [n, false] as const,
]))
  it.effect(
    `remembers two pools as each of ${retention} kept steps saw them, ${ranges ? "with" : "without"} key ranges`,
    () =>
      Effect.gen(function* () {
        if (ranges) vi.stubGlobal("IDBKeyRange", IDBKeyRange)
        const options = config(retention)
        const store = yield* IndexedDbStorage.make(options)
        const [main, visitor] = [yield* store.reserve(owner), yield* store.reserve(guest)]
        let random = 7
        const pick = (n: number) => (random = (random * 48271) % 2147483647) % n
        const now = new Map<string, ProviderLedgerRow>()
        const live = new Map<string, { entries: Request[]; keys: string[]; revision: number }>()
        let made = 0
        const change = (id: string) => {
          const p = live.get(id) ?? { entries: [], keys: [], revision: 0 }
          live.set(id, p)
          p.revision++
          for (let i = pick(3); i >= 0; i--) {
            const at = pick(p.entries.length + 1)
            const entry = p.entries[at]
            if (!entry) p.entries.push({ id: "r" + made++, order: made, status: "Waiting" })
            else if (pick(2)) p.entries.splice(at, 1)
            else p.entries[at] = { ...entry, status: entry.status === "Waiting" ? "Granted" : "Waiting" }
            const key = "k" + pick(4)
            p.keys = p.keys.includes(key) ? p.keys.filter((k) => k !== key) : [...p.keys, key].sort()
          }
          const row = pool(id, p.revision, p.entries, p.keys)
          now.set(id, row)
          return row
        }
        const views = new Map<number, ProviderLedgerRow[]>()
        let [seq, visits] = [0, 0]
        for (let i = 0; i < 80; i++) {
          const changed = ["drills", "saws"].filter(() => pick(3) === 0).map(change)
          // Another machine may change a pool only once its owner exists.
          if (seq && pick(2)) yield* store.commitStep(step(visitor, ++visits, changed))
          else {
            yield* store.commitStep(step(main, ++seq, changed))
            views.set(
              seq,
              [...now.values()].sort((a, b) => (a.providerId < b.providerId ? -1 : 1)),
            )
            const old = (yield* saved(options)).filter((r) => r.until !== current)
            expect(old.every((r) => r.until > seq - retention)).toBe(true)
          }
        }
        const kept = [...views.keys()].filter((s) => s > seq - retention)
        const read = yield* store.providerLedgersAt(owner, kept)
        expect(read).toEqual(kept.map((s) => views.get(s)))
        expect(yield* store.providerLedgersAt(owner, kept.toReversed())).toEqual(read.toReversed())
        expect(yield* store.providerLedgers(owner)).toEqual(
          [...now.values()].sort((a, b) => (a.providerId < b.providerId ? -1 : 1)),
        )
        const rows = yield* saved(options)
        const parts = [...live.values()].reduce((n, p) => n + 1 + p.entries.length + p.keys.length, 0)
        expect(rows.filter((r) => r.until === current)).toHaveLength(parts)
        expect(rows.every((r) => r.since <= r.until && r.until > seq - retention)).toBe(true)
        yield* store.validate
        const reopened = yield* IndexedDbStorage.make(options)
        expect(yield* reopened.providerLedgersAt(owner, kept)).toEqual(read)
      }),
  )

it.effect("keeps what a saved step saw while history is off", () =>
  Effect.gen(function* () {
    const options = config()
    const first = pool("drills", 1, [{ id: "a", order: 1, status: "Waiting" }], [])
    const store = yield* IndexedDbStorage.make(options)
    yield* store.commitStep(step(yield* store.reserve(owner), 1, [first]))
    const off = yield* IndexedDbStorage.make({ ...options, retention: 0 })
    yield* off.commitStep(step(yield* off.reserve(guest), 1, [pool("drills", 2, [], [])]))
    expect(yield* store.providerLedgersAt(owner, [1])).toEqual([[first]])
  }),
)

const uses = (spy: { readonly mock: { readonly contexts: readonly unknown[] } }, store: string) =>
  spy.mock.contexts.filter((rows) => rows instanceof IDBObjectStore && rows.name === store).length

it.effect("keeps nothing of requests that came and went between two steps of the owner", () =>
  Effect.gen(function* () {
    const options = config()
    const put = vi.spyOn(IDBObjectStore.prototype, "put")
    const store = yield* IndexedDbStorage.make(options)
    const [main, visitor] = [yield* store.reserve(owner), yield* store.reserve(guest)]
    const first = { id: "first", order: 1, status: "Granted" }
    yield* store.commitStep(step(main, 1, [pool("drills", 1, [first], [])]))
    for (let i = 1; i <= 50; i++) {
      const request = { id: "guest-" + i, order: i + 1, status: "Waiting" }
      yield* store.commitStep(step(visitor, 2 * i - 1, [pool("drills", 2 * i, [first, request], [])]))
      yield* store.commitStep(step(visitor, 2 * i, [pool("drills", 2 * i + 1, [first], [])]))
    }
    // The request, the current pool, and the pool as the owner's only step saw it.
    expect(yield* saved(options)).toHaveLength(3)
    // Who owns the pool never changes, so 101 changes write it once.
    expect(uses(put, "provider_ledgers")).toBe(1)
    expect(yield* store.providerLedgersAt(owner, [1])).toEqual([[pool("drills", 1, [first], [])]])
  }),
)

it.effect("refuses a pool that has lost a request", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const main = yield* store.reserve(owner)
    const requests = ["a", "b"].map((id, order) => ({ id, order, status: "Waiting" }))
    yield* store.commitStep(step(main, 1, [pool("drills", 1, requests, [])]))
    yield* store.validate
    const { chartName, instanceId } = owner
    yield* saved(options, (rows) =>
      rows.delete([options.namespace, chartName, instanceId, current, "drills", "Entry", "b"]),
    )
    const refused = { _tag: "StorageError", operation: "InvalidCheckpointFields" }
    expect(yield* Effect.flip(store.providerLedgers(owner))).toMatchObject(refused)
    expect(yield* Effect.flip(store.providerLedger("drills"))).toMatchObject(refused)
    expect(yield* Effect.flip(store.providerLedgersAt(owner, [1]))).toMatchObject(refused)
    expect(yield* Effect.flip(store.validate)).toMatchObject({ _tag: "IndexedDbStoreShapeError" })
  }),
)

const part = ["tools", owner.chartName, owner.instanceId, current, "drills", "Ledger", ""]
const lost = (rows: IDBObjectStore) => rows.delete(part)
const unnumbered = (rows: IDBObjectStore) =>
  rows.put({
    ...owner,
    namespace: "tools",
    providerId: "drills",
    kind: "Ledger",
    id: "",
    since: 2,
    until: current,
    valueJson: '{"entries":2,"retention":0,"ledger":{}}',
  })
const upgrades: readonly (readonly [
  name: string,
  planned: number,
  refused: string | undefined,
  damage?: (rows: IDBObjectStore) => void,
])[] = [
  ["saves an upgrade while its pool stays the same", 2, undefined],
  ["refuses an upgrade whose pool changed since it was planned", 1, "MigrationProviderChanged"],
  ["refuses an upgrade that did not know of its pool", 0, "MigrationProviderChanged"],
  ["refuses an upgrade whose pool was lost", 2, "InvalidCheckpointFields", lost],
  ["never takes a lost pool for one that does not exist", 0, "InvalidCheckpointFields", lost],
  ["refuses an upgrade whose pool has no number", 0, "InvalidCheckpointFields", unnumbered],
]
for (const [name, planned, refused, damage] of upgrades)
  it.effect(name, () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const [main, visitor] = [yield* store.reserve(owner), yield* store.reserve(guest)]
      const requests = ["a", "b"].map((id, order) => ({ id, order, status: "Waiting" }))
      yield* store.commitStep(step(main, 1, [pool("drills", 1, requests, [])]))
      yield* store.commitStep(step(visitor, 1, [pool("drills", 2, requests, [])]))
      if (damage) yield* saved(options, damage)
      const move = { migrationId: "tidy", epoch: "monday" }
      const next = step(main, 2)
      const event = { _tag: "Migrate", migrationId: move.migrationId, sourceSeq: 1, epoch: move.epoch }
      const { reserve, commitMigration } = store.migration!
      yield* reserve([{ ...move, target: owner, sourceSeq: 1 }], 0)
      const cursors = (["openCursor", "openKeyCursor"] as const).map((read) =>
        vi.spyOn(IDBObjectStore.prototype, read),
      )
      const commit = commitMigration({
        ...move,
        input: { ...next, lineageJson: "{}", step: { ...next.step, eventJson: JSON.stringify(event) } },
        retire: [],
        children: [],
        revisions: [
          { providerId: "saws", revision: 0 },
          { providerId: "drills", revision: planned },
        ],
      })
      if (refused)
        expect(yield* Effect.flip(commit)).toMatchObject({ _tag: "StorageError", operation: refused })
      else yield* commit
      expect((yield* store.head(owner))?.seq).toBe(refused ? 1 : 2)
      // It looks at the pool itself and at none of its requests.
      expect(cursors.map((read) => uses(read, "provider_entries"))).toEqual([0, 0])
    }),
  )

it.effect(
  "a step beside a long queue writes nothing of the queue, and a grant writes only what it changes",
  () =>
    Effect.gen(function* () {
      const Bench = Resource.make("Bench", { key: Schema.String, resource: Schema.String })
      const Build = Activity.make("Build", {
        input: Schema.Struct({ bench: Bench.Input.pipe(Resource.wait) }),
        success: Schema.Never,
      })
      const Builds = Build.each("Builds")
      const Sweep = Schema.TaggedStruct("Sweep", {})
      const Finish = Schema.TaggedStruct("Finish", {})
      const rules = Rules.of<typeof Hall>()
      class Hall extends State.Atomic<Hall>()("Hall", {
        size: Schema.Int,
        swept: Schema.Int,
        done: Schema.Int,
      }) {
        static rules = rules(this, ({ provide, invoke, on }) => [
          provide(Bench, { capacity: 1 }),
          invoke(
            Builds,
            ({ state }) =>
              new Map(
                Array.from({ length: state.size - state.done }, (_, i) => {
                  const id = String(state.done + i)
                  return [id, { bench: Bench.acquire(id) }] as const
                }),
              ),
          ),
          on(Builds.MemberError),
          on(Sweep).update(Hall, ({ state }) => ({ swept: state.swept + 1 })),
          on(Finish).update(Hall, ({ state }) => ({ done: state.done + 1 })),
        ])
      }
      const hall = Statechart.make(Hall, {
        input: Schema.Struct({ size: Schema.Int }),
        init: ({ input }) => [new Hall({ size: input.size, swept: 0, done: 0 })],
        accepts: [Sweep, Finish],
      })
      const benches = Bench.toLayer(
        Bench.of({
          acquire: ({ key }) => Effect.succeed(key),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
        }),
      )
      const worker = BrowserStatechartEngine.layer(
        hall.toLayer({ activities: { Build: () => Effect.never } }).pipe(Layer.provide(benches)),
        { beforeReady: Effect.void },
      ).pipe(Layer.provide(IndexedDbStorage.layer(config())))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(hall.name, "one", Engine.StartInput.make({ input: { size: 20 } }))
        const put = vi.spyOn(IDBObjectStore.prototype, "put")
        const parts = () =>
          put.mock.contexts.filter((s) => s instanceof IDBObjectStore && s.name === "provider_entries")
            .length
        yield* engine.send(hall.name, "one", { _tag: "Sweep" })
        expect(parts()).toBe(0)
        yield* engine.send(hall.name, "one", { _tag: "Finish" })
        // The pool and the request that is granted next each have an old and a new value. The one that goes has only
        // an old value.
        expect(parts()).toBe(5)
        const { entries } = yield* engine.timeline(hall.name, "one")
        expect(
          entries.map(({ snapshot }) =>
            Object.values(snapshot.providers ?? {}).map(
              (ledger) => JSON.stringify(ledger).split('"requester"').length - 1,
            ),
          ),
        ).toEqual([[20], [20], [19]])
        const frame = yield* engine.snapshot(hall.name, "one")
        expect(Option.getOrThrow(frame.at(Hall))).toMatchObject({ swept: 1, done: 1 })
      }).pipe(Effect.provide(worker))
    }),
)
