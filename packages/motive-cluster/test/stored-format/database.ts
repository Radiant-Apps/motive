import { DatabaseSync } from "node:sqlite"
import { PgClient } from "@effect/sql-pg"
import { Effect, Layer, References } from "effect"
import { SqlClient } from "effect/sql"
import { layerSingle, type Options } from "../../src/index.js"
import { database, pgConfig, postgres } from "../../../motive-storage/test/backend.js"

export const backend = postgres ? "postgres" : "sqlite"
const prefix = "motive_stored"
const clusterPrefix = prefix + "_c"

/** One runner on the saved tables. Each test registers some of the charts, and Cluster warns about the rest. */
export const runner = (file: string, onGrant?: Options["onGrant"]) =>
  layerSingle({ clusterPrefix, recoveryIntervalMillis: 50, ...(onGrant && { onGrant }) }).pipe(
    Layer.provideMerge(database({ prefix, stepRetention: "all" }, file)),
    Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
  )

const pg = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.provide(body, PgClient.layer(pgConfig()), { local: true })

/** Replace whatever is there with a saved database, or with nothing. */
export const load = (file: string, dump?: string) =>
  postgres
    ? pg(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const tables = yield* sql<{ name: string }>`SELECT tablename AS name FROM pg_tables
            WHERE schemaname='public' AND starts_with(tablename, ${prefix + "_"})`
          for (const { name } of tables) yield* sql`DROP TABLE ${sql(name)} CASCADE`
          // The driver takes one statement at a time.
          for (const statement of dump?.split(/;\n/) ?? []) if (statement) yield* sql.unsafe(statement)
        }),
      )
    : Effect.sync(() => {
        const db = new DatabaseSync(file)
        if (dump) db.exec(dump)
        db.close()
      })

/** Every column, key and index, in an order that does not depend on when they were added. */
export const describe = (file: string) =>
  postgres
    ? pg(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          return {
            columns:
              yield* sql`SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,
                pg_get_expr(d.adbin,d.adrelid) AS default_value
              FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
              LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
              WHERE c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
                AND starts_with(c.relname, ${prefix + "_"}) ORDER BY 1,2`,
            indexes: yield* sql`SELECT indexname,indexdef FROM pg_indexes
              WHERE starts_with(tablename, ${prefix + "_"}) ORDER BY 1`,
            constraints:
              yield* sql`SELECT conrelid::regclass::text AS table_name,conname,pg_get_constraintdef(oid) AS definition
              FROM pg_constraint WHERE starts_with(conrelid::regclass::text, ${prefix + "_"}) ORDER BY 1,2`,
          }
        }),
      )
    : Effect.sync(() => {
        const db = new DatabaseSync(file)
        const rows = db
          .prepare(
            `SELECT m.type, m.name, m.sql, p.name AS column_name, p.type AS column_type, p."notnull", p.dflt_value, p.pk
             FROM sqlite_schema m LEFT JOIN pragma_table_info(m.name) p ON m.type='table' ORDER BY m.name, p.name`,
          )
          .all()
        db.close()
        // node:sqlite rows have no prototype.
        return rows.map((row) => ({ ...row, sql: String(row.sql).replace(/\s+/g, " ") }))
      })
