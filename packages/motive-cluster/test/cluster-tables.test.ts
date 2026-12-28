import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Option } from "effect"
import { Snowflake, SqlMessageStorage } from "effect/cluster"
import { Digest } from "effect/crypto"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import * as Tables from "../src/ClusterTables.js"
import { TimelySqlMessageStorage } from "../src/index.js"

const address = { entityType: "Test", entityId: "one", shardId: { group: "default", id: 1 } }
const requestId = "9007199254740993"
const reply = { requestId, id: "9007199254740995" }
const setup = (prefix: string) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const store = yield* SqlMessageStorage.makeEncodedStorage({ prefix }).pipe(
      Effect.provide(Digest.layerWebCrypto),
    )
    yield* store.saveEnvelope({
      envelope: { _tag: "Request", requestId, address, tag: "Run", payload: {}, headers: {} },
      primaryKey: null,
      deliverAt: 500,
    })
    const finish = store.saveReply({ _tag: "WithExit", ...reply, exit: { _tag: "Success", value: "done" } })
    return { db, store, finish }
  }).pipe(
    Effect.provide(
      TimelySqlMessageStorage.layerWith({
        clusterPrefix: prefix,
        shardingConfig: { runnerAddress: Option.none() },
      }),
    ),
  )

it.live("distinguishes future, answered and removed requests written by Effect's SQL driver", () =>
  Effect.gen(function* () {
    const prefix = "contract_queue"
    const { db, store, finish } = yield* setup(prefix)
    const { sql } = db
    expect(yield* Tables.present(db, prefix, [])).toEqual([])
    expect(yield* Tables.oversizedReplies(db, prefix, [])).toEqual([])
    const [index] = yield* db.pg
      ? sql<{
          text: string
        }>`SELECT indexdef AS text FROM pg_indexes WHERE schemaname=current_schema() AND indexname=${prefix + "_scheduled"}`
      : sql<{
          text: string
        }>`SELECT sql AS text FROM sqlite_master WHERE type='index' AND name=${prefix + "_scheduled"}`
    expect(index?.text).toMatch(
      /\(deliver_at,\s*shard_id\).*WHERE.*processed\s*=\s*false.*deliver_at IS NOT NULL/is,
    )
    const present = Tables.present(db, prefix, [BigInt(requestId)])
    const scheduled = Tables.nextDeadline(db, prefix, 100)
    const saved = Tables.saved(db, prefix, reply)
    const finished = Tables.isFinished(db, requestId)
    // @effect-diagnostics-next-line unstableApiUsage:off
    const id = Snowflake.Snowflake(BigInt(requestId))
    expect(yield* store.unprocessedMessagesById([id], 100)).toEqual([])
    expect(yield* present).toEqual([{ id: requestId }])
    expect(Number((yield* scheduled)[0]?.deliver_at)).toBe(500)
    expect(yield* saved).toBe(false)
    expect(yield* finished).toBe(false)
    yield* finish
    expect(yield* saved).toBe(true)
    expect(yield* Tables.saved(db, prefix, { requestId, id: "9007199254740996" })).toBe(false)
    expect(yield* finished).toBe(true)
    expect(yield* scheduled).toEqual([])
    expect(yield* present).toHaveLength(1)
    expect(
      yield* store.deleteProcessed({ entityType: address.entityType, completedBefore: Infinity, limit: 1 }),
    ).toBe(1)
    expect(yield* present).toEqual([])
    expect(yield* saved).toBe(false)
    expect(yield* finished).toBe(true)
  }).pipe(Effect.provide(database({ prefix: "contract_store" }))),
)

it.runIf(postgres)(
  "confirmation cannot mistake the previous reply for the outcome of a pending commit",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const prefix = "contract_locked"
        const { db, finish } = yield* setup(prefix)
        const { sql } = db
        yield* finish
        const locked = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const writer = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`SELECT 1 FROM ${sql(prefix + "_messages")} WHERE id=${requestId} FOR UPDATE`
              yield* Deferred.succeed(locked, undefined)
              yield* Deferred.await(release)
            }),
          ),
        )
        yield* Deferred.await(locked)
        const saved = Tables.saved(db, prefix, reply)
        expect((yield* Effect.flip(saved)).reason._tag).toBe("LockTimeoutError")
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(writer)
        expect(yield* saved).toBe(true)
      }).pipe(Effect.provide(database({ prefix: "contract_pending" })), Effect.timeout("5 seconds")),
    ),
)
