import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { PgClient } from "@effect/sql-pg"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Database, type Failure, type Options } from "./Database.js"
import { Duties } from "./Duties.js"
import { Heads } from "./Heads.js"
import { projections, StatechartInspect } from "./Inspect.js"
import { migrate } from "./Migrations.js"
import { ProviderFence } from "./ProviderFence.js"

export class DriverStorage extends Heads {
  readonly duties = new Duties(this.db)
  readonly inspect: ReturnType<typeof projections> = projections(this.db, true)
  readonly fence = new ProviderFence(this.db.sql, this.db.options)
}

export function makeDriver(options?: Options): Effect.Effect<DriverStorage, Failure, SqlClient.SqlClient> {
  const build = Effect.gen(function* () {
    const db = new Database(yield* SqlClient.SqlClient, options)
    yield* db.preparing(db.prefix, migrate(db))
    return new DriverStorage(db)
  })
  return build
}

/** A handle for storage operations such as purge. SQL access stays in the adapter. */
export class DatabaseHandle {
  readonly #prefix: string
  constructor(prefix: string) {
    this.#prefix = prefix
  }
  get prefix() {
    return this.#prefix
  }
}
export interface Storage {
  readonly db: DatabaseHandle
  readonly inspect: StatechartInspect["Service"]
  readonly fence: ProviderFence
}
const drivers = new WeakMap<DatabaseHandle, DriverStorage>()
export function driver(handle: DatabaseHandle) {
  const store = drivers.get(handle)
  if (!store) throw new TypeError("Expected a Motive database handle")
  return store
}
export function service(store: DriverStorage): Storage {
  const db = new DatabaseHandle(store.db.prefix)
  drivers.set(db, store)
  return { db, inspect: store.inspect, fence: store.fence }
}
export function make(options?: Options): Effect.Effect<Storage, Failure, SqlClient.SqlClient> {
  return Effect.map(makeDriver(options), service)
}

export class StatechartStorage extends Context.Service<StatechartStorage, Storage>()(
  "@radiantops/motive-storage/Storage",
) {
  static layerWith(
    options?: Options,
  ): Layer.Layer<StatechartStorage | StatechartInspect, Failure, SqlClient.SqlClient> {
    return Layer.effectContext(
      Effect.map(make(options), (store) =>
        Context.make(StatechartStorage, store).pipe(Context.add(StatechartInspect, store.inspect)),
      ),
    )
  }
  static readonly layer = this.layerWith()
  static layerMemory(options?: Options) {
    return this.layerSqlite({ filename: ":memory:" }, options)
  }
  static layerSqlite(config: SqliteClient.SqliteClientConfig, options?: Options) {
    return this.layerWith(options).pipe(Layer.provideMerge(SqliteClient.layer(config)))
  }
  static layerPostgres(config: PgClient.PgPoolConfig, options?: Options) {
    return this.layerWith(options).pipe(Layer.provideMerge(PgClient.layer(config)))
  }
}

export const SqlStatechartStorage = {
  make,
  layer: StatechartStorage.layer,
  layerWith: (options?: Options) => StatechartStorage.layerWith(options),
}

export const driverStorage = Effect.map(StatechartStorage, (store) => driver(store.db))
