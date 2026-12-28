import { Engine, Inspection } from "@radiantops/motive/driver"
import { InspectionCodec as Stored } from "@radiantops/motive/internal"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import { Database, failure, unreadable, unreadableRow, type Options, type Target } from "./Database.js"
import * as Fields from "./Fields.js"
import { checkFormat, columnsOf } from "./Migrations.js"
import type { Head } from "./Heads.js"
import * as Members from "./Members.js"
import * as Steps from "./Steps.js"

export interface Page {
  readonly fromSeq?: number
  readonly toSeq?: number
  readonly limit?: number
}
export interface Job {
  readonly id: string
  readonly chart_name: string
  readonly instance_id: string
  readonly seq: number
  readonly action_index: number
  readonly kind: string
  readonly source: "Boot" | "Step" | "Held"
  readonly destination: string
  readonly lane: string | null
  readonly payload_json: string
  readonly origin_json?: string | null
  readonly status: "pending" | "delivering" | "failed" | "deferred" | "exhausted"
  readonly failures?: number
  readonly redriven?: number
  readonly last_error?: string | null
  readonly attempts: number
  readonly claim_epoch: number | null
  readonly next_deliver_at: number | null
}
export function pageSize(n = 100) {
  return Number.isInteger(n) ? Math.max(1, Math.min(1000, n)) : 100
}
const target = { chartName: "chart_name", instanceId: "instance_id" } as const
const summary = { ...target, updatedAt: "updated_at", incidentId: "incident_id" } as const
const head = Stored.Head.pipe(
  Schema.encodeKeys({
    ...summary,
    lineage: "lineage_json",
    head: "head_json",
    birthDigest: "birth_digest",
  }),
)
const slot = { mountId: "mount_id", memberKey: "member_key" } as const
const member = Stored.Member.pipe(Schema.encodeKeys({ ...slot, member: "member_json" }))
const undo = Schema.Struct({
  fields: Inspection.Differences,
  removed: Schema.Array(Schema.Struct(Stored.Slot).pipe(Schema.encodeKeys(slot))),
  replaced: Schema.Array(member),
  changed: Schema.Array(Stored.Changed.pipe(Schema.encodeKeys(slot))),
})
const step = Schema.Struct({
  ...Stored.Step,
  undo: Schema.fromJsonString(Schema.Union([undo, Schema.Tuple([])])),
}).pipe(
  Schema.encodeKeys({
    occurredAt: "occurred_at",
    event: "event_json",
    provenance: "provenance_json",
    trace: "trace_json",
    undo: "undo_json",
  }),
)
const duty = Schema.Struct({
  ...Stored.Duty,
  redriven: Schema.BooleanFromBit,
  origin: Schema.NullOr(Schema.fromJsonString(Inspection.Provenance)),
}).pipe(
  Schema.encodeKeys({
    ...target,
    actionIndex: "action_index",
    payload: "payload_json",
    origin: "origin_json",
    lastError: "last_error",
    claimEpoch: "claim_epoch",
    nextDeliverAt: "next_deliver_at",
  }),
)
const entry = Stored.ParkEntry.pipe(
  Schema.encodeKeys({
    incidentId: "incident_id",
    occurredAt: "occurred_at",
    cause: "cause_json",
  }),
)
const summaries = Schema.Array(Schema.Struct(Stored.Summary).pipe(Schema.encodeKeys(summary)))
const since = (cursor: Inspection.TimeCursor | undefined) =>
  cursor ? DateTime.toEpochMillis(cursor[0]) : -8640000000000000

export function rawSteps(db: Database, key: Target & Page, standalone = false) {
  const { sql } = db
  // Read the start in the same snapshot as the page. A replacement can have
  // the same sequence and timestamp before we fetch the oversized values.
  const start = db.pg
    ? sql`,(SELECT start_id FROM ${db.table("heads")} WHERE chart_name=${key.chartName} AND instance_id=${key.instanceId}) AS start_id`
    : sql.literal("")
  return sql<
    Steps.Row & { start_id?: string | null }
  >`SELECT ${columnsOf(db, "steps", (name) => Steps.column(db, name))}${start} FROM ${db.table("steps")}
     WHERE chart_name=${key.chartName} AND instance_id=${key.instanceId} AND seq>=${key.fromSeq ?? 1}
       AND seq<=${key.toSeq ?? Number.MAX_SAFE_INTEGER} ORDER BY seq LIMIT ${pageSize(key.limit)}`.pipe(
    (statement) => (standalone ? statement.unprepared : statement),
    Effect.flatMap((rows) => Steps.page(db, key, rows, rows[0]?.start_id, standalone)),
    // One that was pruned since the query is a gap for the reader.
    Effect.map((rows) => rows.filter((row) => row !== undefined)),
  )
}

export function projections(db: Database, verifiedInitially = false) {
  const { sql } = db
  // With a fallback schema, PostgreSQL can keep using a prepared plan for
  // that schema even after the writer creates nearer tables. Standalone
  // inspection must resolve names afresh and leave no such plans behind.
  const standalone = db.pg && !verifiedInitially
  const query = <A>(statement: Statement.Statement<A>) => (standalone ? statement.unprepared : statement)
  let verified = verifiedInitially
  let legacyDuties = false
  const read =
    (target: Target, operation: string) =>
    <A, E>(body: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        if (!verified) {
          yield* db.checkNamespace()
          const format = yield* checkFormat(db, target)
          legacyDuties = !!format && format.needsDelivery
          verified = true
        }
        return yield* body
      }).pipe(
        Effect.mapError((error: unknown): Engine.StorageError =>
          error instanceof Engine.StorageError
            ? error
            : failure(target, unreadable(error) ? unreadableRow : operation, error, "Read"),
        ),
      )
  const steps = (key: Target & Page) =>
    rawSteps(db, key, standalone).pipe(
      Effect.flatMap((rows) => Schema.decodeEffect(Schema.Array(step))(rows)),
      Effect.map((rows) =>
        rows.map((row) => ({ chartName: key.chartName, instanceId: key.instanceId, ...row })),
      ),
      read(key, "steps"),
    )
  return Object.freeze({
    headCheckpoint: (key: Target) =>
      Fields.read(db, key, "none", standalone).pipe(
        Effect.flatMap((row) => (row?.seq ? Schema.decodeUnknownEffect(head)(row) : Effect.undefined)),
        read(key, "headCheckpoint"),
      ),
    members: (key: Target) =>
      Members.read(db, key, standalone).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(member))),
        read(key, "members"),
      ),
    steps,
    outboxPending: (
      key: Target & { readonly after?: readonly [number, number]; readonly limit?: number },
    ) =>
      Effect.suspend(() =>
        sql<Job>`SELECT ${columnsOf(db, "duties", (name) =>
          legacyDuties && ["redriven", "failures", "last_error"].includes(name)
            ? (name === "last_error" ? "NULL" : "0") + " AS " + name
            : name,
        )} FROM ${db.table("duties")} WHERE chart_name=${key.chartName} AND instance_id=${key.instanceId}
        AND status IN ('pending','delivering','exhausted') AND (seq,action_index)>(${key.after?.[0] ?? 0},${key.after?.[1] ?? -1})
        ORDER BY seq,action_index LIMIT ${pageSize(key.limit)}`.pipe(query),
      ).pipe(
        Effect.flatMap((rows) =>
          Schema.decodeUnknownEffect(Schema.Array(duty))(
            rows.map(({ last_error, ...row }) => (last_error == null ? row : { ...row, last_error })),
          ),
        ),
        read(key, "outboxPending"),
      ),
    instancesByStatus: (key: {
      readonly chartName: string
      readonly status: Inspection.Status
      readonly after?: Inspection.TimeCursor
      readonly limit?: number
    }) =>
      sql<
        Pick<Head, "chart_name" | "status" | "instance_id" | "updated_at" | "seq" | "incident_id">
      >`SELECT chart_name,instance_id,status,updated_at,seq,incident_id FROM ${db.table("heads")} WHERE chart_name=${key.chartName} AND status=${key.status} AND seq>0
        AND (updated_at,instance_id)>(${since(key.after)},${key.after?.[1] ?? ""})
        ORDER BY updated_at,instance_id LIMIT ${pageSize(key.limit)}`.pipe(
        query,
        Effect.flatMap(Schema.decodeUnknownEffect(summaries)),
        read({ chartName: key.chartName, instanceId: "" }, "instancesByStatus"),
      ),
    parkJournal: (key: Target & { readonly after?: Inspection.TimeCursor; readonly limit?: number }) =>
      sql<{
        incident_id: string
        seq: number
        occurred_at: number
        cause_json: string
      }>`SELECT incident_id,seq,occurred_at,cause_json FROM ${db.table("park_incidents")}
        WHERE chart_name=${key.chartName} AND instance_id=${key.instanceId}
          AND (occurred_at,incident_id)>(${since(key.after)},${key.after?.[1] ?? ""})
        ORDER BY occurred_at,incident_id LIMIT ${pageSize(key.limit)}`.pipe(
        query,
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(entry))),
        read(key, "parkJournal"),
      ),
  })
}
export class StatechartInspect extends Context.Service<StatechartInspect, ReturnType<typeof projections>>()(
  "@radiantops/motive-storage/Inspect",
) {
  /** No migrations or entity calls. Safe to construct with a read-only SQL role. */
  static layerWith(options?: Options) {
    return Layer.effect(
      this,
      Effect.gen(function* () {
        const db = new Database(yield* SqlClient.SqlClient, options)
        return projections(db)
      }),
    )
  }
  static readonly layer = this.layerWith()
}
