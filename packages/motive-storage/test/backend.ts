import { Statement, type SqlClient } from "effect/sql"
import { Clock, Duration, Effect, Layer, Redacted } from "effect"
import type { TestClock } from "effect/testing"
import {
  StatechartStorage,
  type Database,
  type StatechartInspect,
  type Failure,
  type Options,
} from "@radiantops/motive-storage/internal"

export function pgConfig() {
  const { MOTIVE_DISPOSABLE, PGHOST, PGPORT, PGDATABASE, PGPASSWORD } = process.env
  const port = Number(PGPORT)
  if (
    MOTIVE_DISPOSABLE !== "1" ||
    PGHOST !== "127.0.0.1" ||
    !Number.isInteger(port) ||
    port <= 1024 ||
    port === 5432 ||
    !PGPASSWORD ||
    PGDATABASE !== "postgres"
  )
    throw new Error("Expected a disposable PostgreSQL server on a dedicated loopback port")
  return {
    host: PGHOST,
    port,
    username: "postgres",
    password: Redacted.make(PGPASSWORD),
    database: PGDATABASE,
    maxConnections: 16,
  }
}
export const postgres = process.env.MOTIVE_DISPOSABLE === "1"

/** PostgreSQL limits a lock wait in real time. Storage then pauses for up to
 * 48 ms and repeats the transaction. On a stopped test clock that pause never
 * ends, so a slow machine could stall the test. Let such short pauses really
 * pass, and with them the 20 ms between two looks for the viewers' changes.
 * Everything from 50 ms up still waits for the test to move the clock. */
const shortPauses = Layer.effect(
  Clock.Clock,
  Effect.map(Clock.Clock, (clock) => {
    if (!("withLive" in clock)) return clock
    const test = clock as TestClock.TestClock
    return {
      ...test,
      sleep: (duration: Duration.Duration) =>
        Duration.toMillis(duration) < 50 ? test.withLive(Effect.sleep(duration)) : test.sleep(duration),
    }
  }),
)

export function database(
  options: Options = {},
  file?: string,
): Layer.Layer<StatechartStorage | StatechartInspect | SqlClient.SqlClient, Failure> {
  return postgres
    ? StatechartStorage.layerPostgres(
        // By this name a test finds its own connections on the server.
        { ...pgConfig(), applicationName: options.prefix ?? "statechart" },
        options,
      ).pipe(Layer.provideMerge(shortPauses))
    : StatechartStorage.layerSqlite({ filename: file ?? ":memory:" }, options)
}

/** Run a program among many publications of other machines, and return how the
 * database reads `preparations` in each of its queries. */
export const plansAmongMany = <A, E, R>(db: Database, program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { sql } = db
    const preparations = db.table("preparations")
    const numbers = db.pg
      ? sql`SELECT generate_series(1,60000) AS i`
      : sql`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 60000) SELECT i FROM n`
    yield* sql`INSERT INTO ${preparations} SELECT 'run-'||i,'provider-'||i,'path','Committed',
      '["Settlement/v1","Neighbor","'||i||'",1,0,"start"]' FROM (${numbers}) AS numbers`
    yield* sql`ANALYZE ${preparations}`
    const queries: Statement.Statement<unknown>[] = []
    const capture: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        if (statement.compile()[0].includes(db.prefix + "_preparations")) queries.push(statement)
        return statement
      })
    const result = yield* Effect.provideService(program, Statement.CurrentTransformer, capture)
    const plans = yield* Effect.forEach(queries, (query) =>
      sql<Record<string, string>>`${sql.literal(db.pg ? "EXPLAIN" : "EXPLAIN QUERY PLAN")} ${query}`.pipe(
        Effect.map((rows) => rows.map((row) => row["QUERY PLAN"] ?? row.detail).join("\n")),
      ),
    )
    return { result, plans }
  })
/** In a plan, a read of every row of `preparations`. */
export const readsAll = postgres ? /Seq Scan on \w+_preparations/ : /SCAN (p|\w+_preparations)\b/
