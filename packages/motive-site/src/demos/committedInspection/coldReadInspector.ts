import type { Inspection } from "@radiantops/motive/driver"
import { InspectRpc } from "@radiantops/motive-rpc"
import { Effect, Option } from "effect"
import { RpcTest } from "effect/rpc"
import { openDataset } from "./dataset.js"

export const projections = [
  "headCheckpoint",
  "members",
  "steps",
  "outboxPending",
  "instancesByStatus",
  "parkJournal",
] as const
export const adapters = {
  sql: "SQL · StatechartInspect",
  browser: "IndexedDB · BrowserInspect",
  rpc: "InspectRpc.Reader",
}
type Projection = (typeof projections)[number]
type Cursor = readonly [number, number] | Inspection.TimeCursor
function isTimeCursor(cursor: Cursor): cursor is Inspection.TimeCursor {
  return typeof cursor[1] === "string"
}
interface Summary {
  title: string
  detail: string
  status?: string
}
interface Page {
  rows: readonly Summary[]
  value: unknown
  shape: string
  next?: Cursor | undefined
  call: string
  comparison?: string | undefined
}
const dutyName = (d: Inspection.Duty) => d.destination + " [" + d.actionIndex + "]"
export const tuple = (after: Cursor, call = false) => {
  const first = JSON.stringify(after[0])
  return (
    "[" +
    (call && isTimeCursor(after) ? "DateTime.makeUnsafe(" + first + ")" : first) +
    ", " +
    JSON.stringify(after[1]) +
    "]"
  )
}

export const openInspector = Effect.gen(function* () {
  const { browser, portable, stats } = yield* openDataset
  const rpc = yield* RpcTest.makeClient(InspectRpc.group).pipe(
    Effect.provide(
      InspectRpc.toLayer(Effect.succeed(portable), ({ payload }) =>
        Effect.succeed(payload.chartName === "Fulfillment"),
      ),
    ),
  )
  const remote = {
    headCheckpoint: rpc["StatechartInspect/headCheckpoint"],
    members: rpc["StatechartInspect/members"],
    steps: rpc["StatechartInspect/steps"],
    outboxPending: rpc["StatechartInspect/outboxPending"],
    instancesByStatus: rpc["StatechartInspect/instancesByStatus"],
    parkJournal: rpc["StatechartInspect/parkJournal"],
  }
  const chartName = "Fulfillment"
  let instanceId = "42"
  let adapter: keyof typeof adapters = "sql"
  let projection: Projection = "outboxPending"
  let limit = 1
  let fromSeq = 1
  let status: "running" | "parked" = "running"
  let compare = false
  let after: Cursor | undefined
  let next: Cursor | undefined
  const query = Effect.gen(function* () {
    const target = { chartName, instanceId }
    const reader = adapter === "browser" ? browser : adapter === "rpc" ? remote : portable
    const call = (args: object) => {
      const method =
        adapter === "rpc" ? 'rpc["StatechartInspect/' + projection + '"]' : "inspect." + projection
      return (
        method +
        "({ " +
        Object.entries(args)
          .map(([k, v]) => k + ": " + (k === "after" && after ? tuple(after, true) : JSON.stringify(v)))
          .join(", ") +
        " })"
      )
    }
    const time = after && isTimeCursor(after) ? { after } : {}
    switch (projection) {
      case "headCheckpoint": {
        const value = yield* reader.headCheckpoint(target)
        const head = Option.isOption(value) ? Option.getOrUndefined(value) : value
        return {
          call: call(target),
          value,
          shape:
            adapter === "browser"
              ? head
                ? "Option.some(InspectHead #" + head.seq + ")"
                : "Option.none()"
              : head
                ? "Head #" + head.seq
                : "undefined",
          rows: head
            ? [
                {
                  title: head.chartName + "/" + head.instanceId + " #" + head.seq,
                  status: head.status,
                  detail: "epoch " + head.epoch + " · " + JSON.stringify(head.updatedAt),
                },
              ]
            : [],
        }
      }
      case "members": {
        const value = yield* reader.members(target)
        return {
          call: call(target),
          value,
          shape: "Member[]",
          rows: value.map((row) => ({ title: row.memberKey, detail: row.mountId })),
        }
      }
      case "steps": {
        const args = { ...target, fromSeq, toSeq: 2 }
        const value = yield* reader.steps(args)
        return {
          call: call(args),
          value,
          shape: "Step[]",
          rows: value.map((row) => ({
            title: "#" + row.seq + " " + (typeof row.event._tag === "string" ? row.event._tag : ""),
            detail:
              row.provenance._tag +
              " · " +
              row.trace.length +
              (row.trace.length === 1 ? " microstep" : " microsteps"),
          })),
        }
      }
      case "outboxPending": {
        const args = {
          ...target,
          ...(after && !isTimeCursor(after) ? { after } : {}),
          limit,
        }
        const value = yield* reader.outboxPending(args)
        const last = value.at(-1)
        let comparison: string | undefined
        if (compare) {
          const all = yield* reader.outboxPending({ ...target, limit: 10 })
          const first = all[0]
          const skipped = all.slice(1).find((d) => d.seq === first?.seq)
          const later = all.find((d) => first && d.seq > first.seq)
          if (first && skipped && later)
            comparison =
              "After " +
              dutyName(first) +
              ", seq > " +
              first.seq +
              " skips " +
              dutyName(skipped) +
              " and jumps to " +
              dutyName(later) +
              "."
        }
        return {
          call: call(args),
          value,
          shape: "Duty[]",
          comparison,
          next: last && ([last.seq, last.actionIndex] as const),
          rows: value.map((row) => ({
            title: "#" + row.seq + " · " + dutyName(row),
            status: row.status,
            detail:
              "attempts: " +
              row.attempts +
              " · failures: " +
              row.failures +
              (row.lastError ? " · lastError: " + JSON.stringify(row.lastError) : ""),
          })),
        }
      }
      case "instancesByStatus": {
        const args = { chartName, status, ...time, limit: 1 }
        const value = yield* reader.instancesByStatus(args)
        const last = value.at(-1)
        return {
          call: call(args),
          value,
          shape: "InstanceSummary[]",
          next: last && ([last.updatedAt, last.instanceId] as const),
          rows: value.map((row) => ({
            title: row.chartName + "/" + row.instanceId + " #" + row.seq,
            status: row.status,
            detail: JSON.stringify(row.updatedAt),
          })),
        }
      }
      case "parkJournal": {
        const args = { ...target, ...time, limit: 1 }
        const value = yield* reader.parkJournal(args)
        const last = value.at(-1)
        return {
          call: call(args),
          value,
          shape: "ParkEntry[]",
          next: last && ([last.occurredAt, last.incidentId] as const),
          rows: value.map((row) => ({
            title: "#" + row.seq + " · " + row.incidentId,
            detail: JSON.stringify(row.cause),
          })),
        }
      }
    }
  })
  return Effect.fnUntraced(function* (action: string) {
    const tab = projections.find((name) => name === action)
    if (action === "sql" || action === "browser" || action === "rpc") adapter = action
    else if (action === "compare") compare = !compare
    else if (action === "next") after = next
    else {
      after = undefined
      if (tab) projection = tab
      if (action === "42" || action === "99" || action === "404") {
        instanceId = action
        status = action === "99" ? "parked" : "running"
      }
      if (action === "running" || action === "parked") status = action
      if (action === "limit1" || action === "limit2" || action === "limit10")
        limit = Number(action.slice(5))
      if (action === "from1" || action === "from2") fromSeq = Number(action.slice(4))
      if (projection !== "outboxPending" || instanceId !== "42") compare = false
    }
    const page: Page = yield* query
    next = page.next
    return {
      instanceId,
      adapter,
      projection,
      limit,
      fromSeq,
      status,
      compare,
      after,
      page,
      stats: { ...stats },
    }
  })
})
