import { Effect, type Layer, Schema } from "effect"
import { type Rpc, RpcGroup } from "effect/rpc"
import { Engine, Inspection } from "@radiantops/motive/driver"
import { AccessDenied, ChartName, Target, admit, answered, makeRpc } from "./Protocol.js"

const limit = Schema.optionalKey(Schema.Int)
const range = Schema.Struct({
  ...Target.fields,
  fromSeq: Schema.optionalKey(Schema.Int),
  toSeq: Schema.optionalKey(Schema.Int),
  limit,
})
const after = Schema.optionalKey(Inspection.TimeCursor)
const journal = Schema.Struct({ ...Target.fields, after, limit })
const status = Schema.Struct({ chartName: ChartName, status: Inspection.Status, after, limit })
const pending = Schema.Struct({
  ...Target.fields,
  after: Schema.optionalKey(Schema.Tuple([Schema.Int, Schema.Int])),
  limit,
})

const {
  Head: head,
  Member: member,
  Step: step,
  Duty: job,
  InstanceSummary: summary,
  ParkEntry: incident,
} = Inspection
const error = Schema.Union([Engine.StorageError, AccessDenied])

export const group = RpcGroup.make(
  makeRpc("StatechartInspect/headCheckpoint", {
    payload: Target,
    success: Schema.UndefinedOr(head),
    error,
  }),
  makeRpc("StatechartInspect/members", { payload: Target, success: Schema.Array(member), error }),
  makeRpc("StatechartInspect/steps", { payload: range, success: Schema.Array(step), error }),
  makeRpc("StatechartInspect/outboxPending", { payload: pending, success: Schema.Array(job), error }),
  makeRpc("StatechartInspect/instancesByStatus", {
    payload: status,
    success: Schema.Array(summary),
    error,
  }),
  makeRpc("StatechartInspect/parkJournal", { payload: journal, success: Schema.Array(incident), error }),
)

export type Rpcs = RpcGroup.Rpcs<typeof group>
export interface Handlers<R> extends Layer.Layer<Rpc.ToHandler<Rpcs>, never, R> {}
export type Request = {
  [R in Rpcs as R["_tag"]]: {
    readonly operation: R["_tag"] extends `StatechartInspect/${infer Method}` ? Method : never
    readonly payload: Rpc.Payload<R>
  }
}[Rpcs["_tag"]]

/** Structural on purpose. A server passes StatechartInspect. Browser clients
 * can import this group without installing a SQL driver or a Node adapter. */
export type Reader = {
  [R in Rpcs as R["_tag"] extends `StatechartInspect/${infer Method}` ? Method : never]: (
    request: Rpc.Payload<R>,
  ) => Effect.Effect<Rpc.Success<R>, Engine.StorageError>
}
/** Fail with `AccessDenied` to refuse a request. `false` refuses it too. */
export type Authorize<R> = (
  request: Request,
  headers: Readonly<Record<string, string>>,
) => Effect.Effect<void, AccessDenied, R>

/** Inspection requires a read-only service, never an engine or a writable store. */
export function toLayer<I, R>(
  inspect: Effect.Effect<Reader, never, I>,
  authorize: Authorize<R>,
): Handlers<I | R> {
  /** Only an admitted request reaches the reader, which a host can write itself. */
  function read<A>(
    request: Request,
    headers: Readonly<Record<string, string>>,
    rows: () => Effect.Effect<A, Engine.StorageError>,
  ) {
    const { operation, payload } = request
    const { chartName } = payload
    const instanceId = "instanceId" in payload ? payload.instanceId : ""
    const at = { chartName, instanceId, operation }
    return Effect.andThen(
      admit(() => authorize(request, headers), at),
      rows,
    ).pipe(answered(at, "Read"))
  }
  return group.toLayer(
    Effect.map(inspect, (reader) =>
      group.of({
        "StatechartInspect/headCheckpoint": (payload, { headers }) =>
          read({ operation: "headCheckpoint", payload }, headers, () => reader.headCheckpoint(payload)),
        "StatechartInspect/members": (payload, { headers }) =>
          read({ operation: "members", payload }, headers, () => reader.members(payload)),
        "StatechartInspect/steps": (payload, { headers }) =>
          read({ operation: "steps", payload }, headers, () => reader.steps(payload)),
        "StatechartInspect/outboxPending": (payload, { headers }) =>
          read({ operation: "outboxPending", payload }, headers, () => reader.outboxPending(payload)),
        "StatechartInspect/instancesByStatus": (payload, { headers }) =>
          read({ operation: "instancesByStatus", payload }, headers, () =>
            reader.instancesByStatus(payload),
          ),
        "StatechartInspect/parkJournal": (payload, { headers }) =>
          read({ operation: "parkJournal", payload }, headers, () => reader.parkJournal(payload)),
      }),
    ),
  )
}
