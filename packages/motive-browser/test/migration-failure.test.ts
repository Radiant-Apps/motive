import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Logger, Schema } from "effect"
import { IDBFactory, IDBObjectStore } from "fake-indexeddb"
import { Migration, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { BrowserMigrationParticipant } from "../src/internal.js"

class Page extends State.Atomic<Page>()("Page", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("draft"))),
}) {}
const page = Statechart.make(Page)
const target = { chartName: page.name, instanceId: "one" }
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {}) {}

const publish = (during: Effect.Effect<void, Refused>) =>
  Migration.make({
    from: page,
    to: page,
    migrationId: "publish",
    rejection: Refused,
    migrate: () =>
      Effect.andThen(
        during,
        page.restore({
          _tag: "Running",
          configuration: [new Page({ text: "published" })],
          dispositions: [],
        }),
      ),
  })
const calls = {
  migrate: (during: Effect.Effect<void, Refused>) =>
    BrowserMigration.migrate({ instanceId: target.instanceId, declaration: publish(during) }),
  migrateTree: (during: Effect.Effect<void, Refused>) =>
    Effect.map(
      BrowserMigration.migrateTree({
        rootId: target.instanceId,
        declaration: publish(during),
        child: BrowserMigration.noChildren,
      }),
      ({ root }) => root,
    ),
}

afterEach(() => {
  vi.restoreAllMocks()
})
/** From now on the disk is full. */
const fill = Effect.sync(() => {
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("No room", "QuotaExceededError")
  })
})
const refuse = Effect.andThen(fill, Effect.fail(new Refused()))

describe.each(["migrate", "migrateTree"] as const)("%s, if the reservation cannot be closed", (name) => {
  const run = calls[name]
  const logs: unknown[] = []
  const layer = () =>
    Layer.merge(
      BrowserStatechartEngine.layer(page.toLayer(), { beforeReady: Effect.void }).pipe(
        Layer.provideMerge(
          IndexedDbStorage.layer({ database: "failure", namespace: name, indexedDB: new IDBFactory() }),
        ),
      ),
      Logger.layer([
        Logger.make(({ logLevel, message }) => {
          if (logLevel === "Error") logs.push(message)
        }),
      ]),
    )
  const started = Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine.start(target.chartName, target.instanceId),
  )

  it.live("fails with its own error, and the log says how its machines go on", () =>
    Effect.gen(function* () {
      logs.length = 0
      yield* started
      expect(yield* Effect.flip(run(refuse))).toBeInstanceOf(Refused)
      vi.restoreAllMocks()

      expect(yield* Effect.flip(run(Effect.void))).toMatchObject({ _tag: "MigrationFenceActive" })
      const epoch = BrowserMigration.deriveEpoch({ root: target, sourceSeq: 1, migrationId: "publish" })
      expect(String(logs)).toContain(`BrowserMigration.abort({ epoch: ${JSON.stringify(epoch)} })`)
      expect(yield* BrowserMigration.abort({ epoch })).toBe(1)
      expect(yield* run(Effect.void)).toMatchObject({ _tag: "Migrated" })
    }).pipe(Effect.provide(layer())),
  )

  it.live("keeps the rejection if logging and waking both throw", () =>
    Effect.gen(function* () {
      yield* started
      const participant = yield* BrowserMigrationParticipant
      const failure = new Refused()
      let woken = 0
      const wake = Effect.sync(() => {
        woken++
        throw new Error("wake")
      })
      const logger = Logger.make(({ logLevel }) => {
        if (logLevel === "Error") throw new Error("logger")
      })
      const result = yield* run(Effect.andThen(fill, Effect.fail(failure))).pipe(
        Effect.provideService(BrowserMigrationParticipant, { ...participant, wake }),
        Effect.provide(Logger.layer([logger])),
        Effect.flip,
      )
      expect(result).toBe(failure)
      expect(woken).toBe(1)
    }).pipe(Effect.provide(layer())),
  )

  it.live("still wakes the worker", () =>
    Effect.gen(function* () {
      yield* started
      const participant = yield* BrowserMigrationParticipant
      let woken = 0
      const wake = Effect.andThen(
        Effect.sync(() => woken++),
        participant.wake,
      )
      yield* Effect.exit(
        Effect.provideService(run(refuse), BrowserMigrationParticipant, { ...participant, wake }),
      )
      expect(woken).toBe(1)
    }).pipe(Effect.provide(layer())),
  )
})
