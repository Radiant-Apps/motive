import { Engine } from "@radiantops/motive/driver"
import { Effect, Option, Schema } from "effect"
import { reportRefused } from "@radiantops/motive/internal"
import { headStores, key, memberStores, type Store } from "./IndexedDbStore.js"
import * as Codec from "./InspectCodec.js"
import type { BrowserInspectApi } from "./StorageContract.js"

function pageSize(limit = 100) {
  return Number.isInteger(limit) ? Math.max(1, Math.min(1000, limit)) : 100
}

/** Every projection owns one read-only snapshot. None of these paths needs
 * a chart registration, an activation grant, or a write to the database. */
export function make(store: Store): BrowserInspectApi {
  // The application calls these itself, so nobody else would tell the log.
  const run: Store["run"] = (...args) => Effect.tapError(store.run(...args), reportRefused)
  return {
    headCheckpoint: (target) =>
      run(target, "headCheckpoint", "readonly", headStores, function* (tx) {
        const row = yield* tx.head(target)
        return row === undefined || row.seq === 0
          ? Option.none()
          : Option.some(Schema.decodeUnknownSync(Codec.Head)(row))
      }),
    members: (target) =>
      run(target, "members", "readonly", memberStores, function* (tx) {
        const rows = yield* tx.members(target)
        return rows.map((row) => Schema.decodeSync(Codec.Member)(row))
      }),
    steps: (target) =>
      run(target, "steps", "readonly", ["steps"], function* (tx) {
        const rows = yield* tx.scan("steps", key(target), {
          from: [target.fromSeq ?? 1],
          to: [target.toSeq ?? Infinity],
          limit: pageSize(target.limit),
        })
        return rows.map((row) => ({
          chartName: target.chartName,
          instanceId: target.instanceId,
          ...Schema.decodeSync(Codec.Step)(row),
        }))
      }),
    outboxPending: (target) =>
      run(target, "outboxPending", "readonly", ["duties"], function* (tx) {
        const rows = yield* tx.scan("duties", key(target), {
          index: "by_position",
          after: target.after,
          limit: pageSize(target.limit),
          include: (duty) =>
            duty.status === "pending" || duty.status === "delivering" || duty.status === "exhausted",
        })
        return rows.map((row) =>
          Schema.decodeUnknownSync(Codec.Duty)({
            ...row,
            nextDeliverAt: row.nextDeliverAt === 0 || row.source === "Held" ? null : row.nextDeliverAt,
          }),
        )
      }),
    instancesByStatus: ({ chartName, status, after, limit }) =>
      run({ chartName, instanceId: "" }, "instancesByStatus", "readonly", ["heads"], function* (tx) {
        const rows = yield* tx.scan("heads", [chartName, status], {
          index: "by_status",
          after: Codec.millis(after),
          limit: pageSize(limit),
          include: (row) => row.seq > 0,
        })
        return rows.map((row) => Schema.decodeUnknownSync(Codec.Summary)(row))
      }),
    parkJournal: (target) =>
      run(target, "parkJournal", "readonly", ["park_incidents"], function* (tx) {
        const rows = yield* tx.scan("park_incidents", key(target), {
          index: "by_time",
          after: Codec.millis(target.after),
          limit: pageSize(target.limit),
        })
        return rows.map((row) => Schema.decodeSync(Codec.ParkEntry)(row))
      }),
  }
}

/** Supply this projection to InspectRpc.toLayer. Reads remain independent of the
 * chart registry and retain the same pagination cursors on either backend. */
export function portable(reader: BrowserInspectApi) {
  type Input<K extends keyof BrowserInspectApi> = Parameters<BrowserInspectApi[K]>[0]
  const read = <A>(
    target: { chartName: string; instanceId?: string },
    body: Effect.Effect<A, import("./StorageContract.js").BrowserInspectError>,
  ) =>
    Effect.mapError(body, (error) =>
      error._tag === "StorageError"
        ? error
        : new Engine.StorageError({
            chartName: target.chartName,
            instanceId: target.instanceId ?? "",
            phase: "Read",
            operation: error._tag,
            evidence: [],
          }),
    )
  return {
    headCheckpoint: (key: Input<"headCheckpoint">) =>
      Effect.map(read(key, reader.headCheckpoint(key)), Option.getOrUndefined),
    members: (key: Input<"members">) => read(key, reader.members(key)),
    steps: (key: Input<"steps">) => read(key, reader.steps(key)),
    instancesByStatus: (key: Input<"instancesByStatus">) => read(key, reader.instancesByStatus(key)),
    parkJournal: (key: Input<"parkJournal">) => read(key, reader.parkJournal(key)),
    outboxPending: (key: Input<"outboxPending">) => read(key, reader.outboxPending(key)),
  }
}
