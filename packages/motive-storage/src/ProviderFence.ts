import { Context, Effect } from "effect"
import type { SqlClient } from "effect/sql"
import { Database, failure, type Failure, type Options } from "./Database.js"
import type { Reserved } from "./Heads.js"
import { createProviderFences } from "./Migrations.js"

export class CurrentGrant extends Context.Service<CurrentGrant, Reserved>()(
  "@radiantops/motive-storage/CurrentGrant",
) {}

/** Install this at the cooperating provider. Its SqlClient may be entirely
 * separate from the chart database. An effectful call may pause or retry
 * before reaching the provider. Check the grant *there*, in the transaction
 * that mutates the external object. */
export class ProviderFence {
  private readonly db: Database
  constructor(client: SqlClient.SqlClient, options?: Options) {
    this.db = new Database(client, options)
  }
  initialize() {
    const { db } = this
    return Effect.andThen(db.claimNamespace(), createProviderFences(db)).pipe(Effect.asVoid)
  }
  install(grant: Reserved): Effect.Effect<void, Failure> {
    const { db } = this
    const { sql } = db
    const table = db.table("provider_fences")
    return db.ownLevel(
      Effect.gen(function* () {
        yield* db.checkNamespace()
        // Epochs advance across purges. Only the identical grant may
        // reinstall at the same epoch.
        const [row] = yield* sql<{
          epoch: number
        }>`INSERT INTO ${table}(chart_name,instance_id,epoch,start_id)
        VALUES(${grant.chartName},${grant.instanceId},${grant.epoch},${grant.startId})
        ON CONFLICT(chart_name,instance_id) DO UPDATE SET epoch=excluded.epoch,start_id=excluded.start_id
        WHERE ${table}.epoch<excluded.epoch OR
          (${table}.epoch=excluded.epoch AND ${table}.start_id=excluded.start_id) RETURNING epoch`
        if (!row) return yield* failure(grant, "StaleProviderEpoch", grant.epoch)
      }),
    )
  }
  mutate<A, E, R>(grant: Reserved, mutation: Effect.Effect<A, E, R>): Effect.Effect<A, E | Failure, R> {
    const { db } = this
    const { sql } = db
    return db.ownLevel(
      Effect.gen(function* () {
        yield* db.checkNamespace()
        const [row] = yield* sql<{
          epoch: number
          start_id: string
        }>`SELECT epoch,start_id FROM ${db.table("provider_fences")}
        WHERE chart_name=${grant.chartName} AND instance_id=${grant.instanceId}${db.share}`
        if (!row || row.epoch !== grant.epoch || row.start_id !== grant.startId)
          return yield* failure(grant, "StaleProviderEpoch", grant.epoch)
        return yield* mutation
      }),
    )
  }
  current<A, E, R>(mutation: Effect.Effect<A, E, R>): Effect.Effect<A, E | Failure, R | CurrentGrant> {
    return Effect.flatMap(CurrentGrant, (grant) => this.mutate(grant, mutation))
  }
}
