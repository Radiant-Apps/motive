// Only the output of a failed test depends on this API.
// @effect-diagnostics experimentalApiUsage:off
import {
  Context,
  Effect,
  Exit,
  FiberDiagnostics,
  Logger,
  LogLevel,
  Option,
  References,
  type Fiber,
} from "effect"
import { Entity, EntityId, Sharding } from "effect/cluster"
import type { Statement } from "effect/sql"
import { StatechartStorage, driver as storageDriver } from "@radiantops/motive-storage/internal"

const line = (text: string) => text.replace(/\s+/g, " ").slice(0, 700)
/** The machine that a fiber works for, its spans, and the code that runs next in it. */
const describe = (fiber: Fiber.Fiber<unknown, unknown>) => {
  const address = Context.getOption(fiber.context, Entity.CurrentAddress)
  const parts = Option.toArray(address).map((it) => `${it.entityType}/${it.entityId}`)
  for (let at = Context.get(fiber.context, References.CurrentStackFrame); at; at = at.parent)
    parts.push(at.name)
  const { _stack: next = [] } = fiber as { readonly _stack?: readonly object[] }
  for (const frame of next.slice(-4).reverse()) {
    const code = Reflect.ownKeys(frame).map((key): unknown => Reflect.get(frame, key))
    parts.push(line(String(code.find((value) => typeof value === "function"))).slice(0, 120))
  }
  return parts.join(" < ")
}
/** Notes what the servers of a test do. If the test fails, it prints that, and what
 * each server waits for. So one rare failure is enough to find its cause. */
export const recording = (prefix: string) => {
  const began = performance.now()
  const log: string[] = []
  const servers: { readonly port: number; readonly holds: (id: string) => boolean }[] = []
  const fibers = new Map<number, FiberDiagnostics.FiberDiagnostics>()
  let told = false
  const print = (what: string, text: string) => console.log(`${prefix} ${what}: ${line(text)}`)
  /** Watch the fibers and the log of the server that this Effect starts. */
  const watch =
    (port: number) =>
    <A, E, R>(start: Effect.Effect<A, E, R>) => {
      const seen = FiberDiagnostics.makeUnsafe()
      fibers.set(port, seen)
      const note = Logger.map(Logger.formatLogFmt, (text) => {
        log.push(`${Math.round(performance.now() - began)} ms, ${port}: ${text}`)
      })
      const usual = Logger.make((entry) => {
        if (!LogLevel.isLessThan(entry.logLevel, "Info")) Logger.defaultLogger.log(entry)
      })
      return start.pipe(
        Effect.withSupervisor(seen),
        Effect.provide(Logger.layer([note, usual])),
        Effect.provideService(References.MinimumLogLevel, "Debug"),
      )
    }
  const tell = (context: Context.Context<StatechartStorage>) =>
    Effect.gen(function* () {
      if (told) return
      told = true
      const { db } = storageDriver(Context.get(context, StatechartStorage).db)
      const { sql } = db
      const show = (
        what: string,
        rows: Statement.Statement<{ readonly row: string; readonly id?: string }>,
      ) =>
        Effect.matchCause(rows, {
          onFailure: (cause) => print(what, String(cause)),
          onSuccess: (found) => {
            for (const { row, id } of found) {
              const on = servers.filter(({ holds }) => id && holds(id)).map(({ port }) => port)
              print(what, (id ? `on ${on.join(" and ") || "no server"} ` : "") + row)
            }
          },
        })
      for (const text of log.slice(-400)) print("log", text)
      yield* show("server", sql`SELECT to_jsonb(r)::text AS row FROM ${sql(prefix + "_c_runners")} AS r`)
      yield* show(
        "shards",
        sql`SELECT address||' has '||string_agg(shard_id,' ')||' since '||max(acquired_at) AS row
          FROM ${sql(prefix + "_c_locks")} GROUP BY address`,
      )
      yield* show(
        "transaction",
        sql`SELECT concat_ws(' ',pid,state,wait_event,clock_timestamp()-xact_start,query) AS row
          FROM pg_stat_activity WHERE application_name=${prefix} AND xact_start IS NOT NULL
          AND pid<>pg_backend_pid()`,
      )
      yield* show(
        "machine",
        sql`SELECT instance_id AS id,(to_jsonb(h)-'head_json')::text AS row FROM ${db.table("heads")} AS h
          WHERE status<>'done'`,
      )
      yield* show(
        "work",
        sql`SELECT instance_id AS id,(to_jsonb(d)-'payload_json')::text AS row FROM ${db.table("duties")} AS d`,
      )
      yield* show(
        "message",
        sql`SELECT entity_id AS id,(to_jsonb(m)-'headers')::text AS row FROM ${sql(prefix + "_c_messages")} AS m
          WHERE NOT processed ORDER BY rowid`,
      )
      for (const [port, seen] of fibers)
        for (const state of FiberDiagnostics.snapshotUnsafe(seen)) {
          const on =
            state._tag === "Blocked" ? `Blocked on ${state.blockedOn.constructor?.name}` : state._tag
          print(
            "fiber",
            `${port} #${state.fiber.id} of #${state.parent?.id} ${on}: ${describe(state.fiber)}`,
          )
        }
    }).pipe(Effect.ignoreCause)
  /** Call this once a server runs. The last one tells about all of them. */
  const add = (port: number, context: Context.Context<StatechartStorage | Sharding.Sharding>) => {
    const sharding = Context.get(context, Sharding.Sharding)
    servers.push({
      port,
      holds: (id) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
    })
    return Effect.addFinalizer((exit) => (Exit.isFailure(exit) ? tell(context) : Effect.void))
  }
  return { watch, add }
}
