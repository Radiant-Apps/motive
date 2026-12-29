import { Effect, type Layer, Schema } from "effect"
import { type Rpc, type RpcClient, RpcGroup } from "effect/rpc"
import { Engine } from "@radiantops/motive/driver"
import {
  AccessDenied,
  ChartName,
  Target,
  admit,
  answered,
  concerns,
  contained,
  makeRpc,
} from "./Protocol.js"
import type { Reader } from "./InspectRpc.js"

const chart = Schema.Struct({ chartName: ChartName })
const disposition = Schema.Struct({ target: Target, requestId: Engine.Disposition.fields.requestId })
const incident = Schema.Struct({ target: Target, incidentId: Engine.Incident.fields.incidentId })
export const park = Schema.Struct({ ...Engine.ParkRequest.fields, target: Target })
export const outbox = Schema.Struct({
  target: Target,
  rowIds: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString).check(Schema.isUnique())),
})
const resolve = Schema.Union([Engine.ResolveError, AccessDenied])
const inspect = Schema.Union([Engine.InspectError, AccessDenied])

export const group = RpcGroup.make(
  makeRpc("StatechartOps/listParked", {
    payload: chart,
    success: Schema.Array(Engine.Incident),
    error: inspect,
  }),
  makeRpc("StatechartOps/disposition", {
    payload: disposition,
    success: Schema.UndefinedOr(Engine.Disposition),
    error: inspect,
  }),
  makeRpc("StatechartOps/incident", {
    payload: incident,
    success: Schema.UndefinedOr(Engine.Incident),
    error: inspect,
  }),
  makeRpc("StatechartOps/redriveParked", { payload: park, success: Engine.Disposition, error: resolve }),
  makeRpc("StatechartOps/interruptParked", { payload: park, success: Engine.Disposition, error: resolve }),
  makeRpc("StatechartOps/redriveOutbox", { payload: outbox, error: resolve }),
)
export type Rpcs = RpcGroup.Rpcs<typeof group>
export interface Client<E = never> {
  readonly disposition: (
    target: Target,
    requestId: string,
  ) => Effect.Effect<Engine.Disposition | undefined, Engine.InspectError | AccessDenied | E>
  readonly incident: (
    target: Target,
    incidentId: string,
  ) => Effect.Effect<Engine.Incident | undefined, Engine.InspectError | AccessDenied | E>
}

/** Read with the same arguments as StatechartOps, including on a merged RPC connection. */
export function client<E>(rpc: RpcClient.FromGroup<typeof group, E>): Client<E> {
  return {
    disposition: (target, requestId) => rpc["StatechartOps/disposition"]({ target, requestId }),
    incident: (target, incidentId) => rpc["StatechartOps/incident"]({ target, incidentId }),
  }
}

export interface Handlers<R = never> extends Layer.Layer<
  Rpc.ToHandler<Rpcs>,
  never,
  Engine.StatechartOps | R
> {}
export type Request =
  | { readonly operation: "listParked"; readonly chartName: string }
  | ({ readonly operation: "disposition" } & typeof disposition.Type)
  | ({ readonly operation: "incident" } & typeof incident.Type)
  | ({ readonly operation: "redriveParked" | "interruptParked" } & Engine.ParkRequest)
  | { readonly operation: "redriveOutbox"; readonly target: Target; readonly rowIds?: readonly string[] }
export interface Row {
  readonly operation: "redriveOutbox" | "redriveParked"
  readonly target: Target
  readonly rowId: string
}
export interface Policy<R> {
  /** Fail with `AccessDenied` to refuse a request. `false` refuses it too.
   *
   * Asked again if the error of a redrive or an interrupt names a different
   * instance, now with that one as the target and without `requestId` and
   * `dutyId`. This only checks permission to disclose the error. */
  readonly authorize: (
    request: Request,
    headers: Readonly<Record<string, string>>,
  ) => Engine.AccessCheck<AccessDenied, R>
  /** Refuses in the same way as `authorize`. */
  readonly authorizeRow: (
    request: Row,
    headers: Readonly<Record<string, string>>,
  ) => Engine.AccessCheck<AccessDenied, R>
  /** Required for incident lookups. Also applied to each listParked result when supplied.
   * Return the engine's payload-free record or remove further evidence for this caller. */
  readonly redactIncident?: (
    record: Engine.Incident,
    headers: Readonly<Record<string, string>>,
  ) => Effect.Effect<Engine.Incident, AccessDenied, R>
}

export interface Outbox<I, M> {
  readonly inspect: Effect.Effect<Pick<Reader, "outboxPending">, never, I>
  readonly mailbox: Effect.Effect<
    {
      readonly wake: (target: Target) => Effect.Effect<void, Engine.ResolveError>
    },
    never,
    M
  >
}

/** Validate the entire batch against server-selected pending rows. There is
 * deliberately no API to steal a claim, rewind an alarm or resurrect a row. */
function checkRows(reader: Pick<Reader, "outboxPending">, target: Target, rowIds: readonly string[]) {
  return Effect.gen(function* () {
    const missing = new Set(rowIds)
    let after: readonly [number, number] | undefined
    while (missing.size) {
      const page = yield* reader.outboxPending({ ...target, ...(after && { after }), limit: 1000 })
      for (const row of page) {
        if (
          row.chartName === target.chartName &&
          row.instanceId === target.instanceId &&
          (row.status === "pending" || row.status === "exhausted")
        )
          missing.delete(row.id)
      }
      if (!missing.size) return
      const last = page.at(-1)
      if (!last || page.length < 1000) return yield* new AccessDenied()
      after = [last.seq, last.actionIndex]
    }
  })
}

/** Outbox access is opt-in. Pass "engine" for target-scoped redelivery.
 * The older { inspect, mailbox } option adds a preliminary read check. Every invocation, even an unqualified wake, requires target access.
 * A policy that throws denies. If the Ops or inspect service throws, the
 * client gets a StorageError and the server's log has the exception. */
export function toLayer<R, I = never, M = never>(
  host: Policy<R>,
  delivery?: Outbox<I, M> | "engine",
): Handlers<R | I | M> {
  return group.toLayer(Effect.map(Engine.StatechartOps, (ops) => group.of(handlers(ops, host, delivery))))
}

type Info = { readonly headers: Readonly<Record<string, string>> }

/** Shared unary handlers. Authorization precedes inspection and the engine
 * checks the entire batch again while it owns the target. */
export function handlers<R, I = never, M = never>(
  ops: Engine.Ops,
  host: Policy<R>,
  delivery?: Outbox<I, M> | "engine",
) {
  const policy = {
    authorize: (request, headers) =>
      admit(() => host.authorize(request, headers), {
        ...("target" in request ? request.target : { chartName: request.chartName }),
        operation: request.operation,
      }),
    authorizeRow: (request, headers) =>
      admit(() => host.authorizeRow(request, headers), {
        ...request.target,
        operation: request.operation,
        duty: request.rowId,
      }),
  } satisfies Policy<R>
  function redact(record: Engine.Incident, headers: Info["headers"], operation: "incident" | "listParked") {
    const { target, incidentId } = record
    const project = host.redactIncident
    if (!project) return Effect.fail(new AccessDenied())
    return Effect.suspend(() => project(record, headers)).pipe(
      // In-memory RPC skips serialization. Strip undeclared fields there too.
      Effect.flatMap(Schema.decodeUnknownEffect(Engine.Incident)),
      Effect.filterOrFail(
        (row) => sameTarget(row.target, target) && row.incidentId === incidentId,
        () => new AccessDenied(),
      ),
      contained(() => new AccessDenied(), { ...target, operation }, "Incident redaction failed."),
    )
  }
  function sameTarget(actual: Target, expected: Target) {
    return actual.chartName === expected.chartName && actual.instanceId === expected.instanceId
  }
  function lookup<A extends { readonly target: Target }>(
    request: Extract<Request, { operation: "incident" | "disposition" }>,
    headers: Info["headers"],
    read: () => Effect.Effect<A | undefined, Engine.InspectError>,
    matches: (row: A) => boolean,
  ) {
    const { operation, target } = request
    return Effect.gen(function* () {
      yield* policy.authorize(request, headers)
      if (operation === "incident" && !host.redactIncident) return yield* new AccessDenied()
      const row = yield* read()
      if (row && (!sameTarget(row.target, target) || !matches(row))) return yield* new AccessDenied()
      return row
    }).pipe(
      answered({ ...target, operation }, "Read"),
      Effect.mapError((error) =>
        error instanceof AccessDenied || concerns(error, target) ? error : new AccessDenied(),
      ),
    )
  }
  /** An error can name another machine, such as the one to resolve first. Pass
   * it on only to a caller who may do the same to that machine. */
  function attempt(
    ops: Engine.Ops,
    operation: "redriveParked" | "interruptParked",
    request: Engine.ParkRequest,
    headers: Readonly<Record<string, string>>,
  ) {
    const { target, expectedIncidentId } = request
    return Effect.tapError(ops[operation](request), (error) => {
      if (concerns(error, target)) return Effect.void
      // It names only another chart, so there is no machine to ask about.
      if (!("instanceId" in error)) return Effect.fail(new AccessDenied())
      const { chartName, instanceId } = error
      return policy.authorize(
        {
          operation,
          target: { chartName, instanceId },
          expectedIncidentId: error._tag === "InstanceParked" ? error.incidentId : expectedIncidentId,
        },
        headers,
      )
    })
  }
  return {
    "StatechartOps/listParked": ({ chartName }: typeof chart.Type, { headers }: Info) =>
      Effect.gen(function* () {
        yield* policy.authorize({ operation: "listParked", chartName }, headers)
        const rows = yield* ops.listParked(chartName)
        return host.redactIncident
          ? yield* Effect.forEach(rows, (row) => redact(row, headers, "listParked"))
          : rows
      }).pipe(answered({ chartName, instanceId: "", operation: "listParked" }, "Read")),
    "StatechartOps/disposition": ({ target, requestId }: typeof disposition.Type, { headers }: Info) =>
      lookup(
        { operation: "disposition", target, requestId },
        headers,
        () => ops.disposition(target, requestId),
        (row) => row.requestId === requestId,
      ),
    "StatechartOps/incident": ({ target, incidentId }: typeof incident.Type, { headers }: Info) =>
      lookup(
        { operation: "incident", target, incidentId },
        headers,
        () => ops.incident(target, incidentId),
        (row) => row.incidentId === incidentId,
      ).pipe(Effect.flatMap((row) => (row ? redact(row, headers, "incident") : Effect.undefined))),
    "StatechartOps/redriveParked": (request: typeof park.Type, { headers }: Info) =>
      Effect.gen(function* () {
        const { target, dutyId } = request
        yield* policy.authorize({ ...request, operation: "redriveParked" }, headers)
        if (dutyId !== undefined)
          yield* policy.authorizeRow({ operation: "redriveParked", target, rowId: dutyId }, headers)
        return yield* attempt(ops, "redriveParked", request, headers)
      }).pipe(answered({ ...request.target, operation: "redriveParked" }, "Unknown")),
    "StatechartOps/interruptParked": (request: typeof park.Type, { headers }: Info) =>
      Effect.andThen(policy.authorize({ ...request, operation: "interruptParked" }, headers), () =>
        attempt(ops, "interruptParked", request, headers),
      ).pipe(answered({ ...request.target, operation: "interruptParked" }, "Unknown")),
    "StatechartOps/redriveOutbox": ({ target, rowIds }: typeof outbox.Type, { headers }: Info) =>
      Effect.gen(function* () {
        yield* policy.authorize({ operation: "redriveOutbox", target, ...(rowIds && { rowIds }) }, headers)
        if (!delivery) return yield* new AccessDenied()
        if (rowIds) {
          for (const rowId of rowIds)
            yield* policy.authorizeRow({ operation: "redriveOutbox", target, rowId }, headers)
          if (delivery !== "engine") yield* checkRows(yield* delivery.inspect, target, rowIds)
        }
        return yield* ops.redriveOutbox(target.chartName, target.instanceId, rowIds)
      }).pipe(
        answered({ ...target, operation: "redriveOutbox" }, "Unknown"),
        // The preliminary inspection can fail about a different machine too.
        Effect.mapError((error) =>
          error._tag !== "AccessDenied" &&
          (!concerns(error, target) ||
            (error._tag === "StorageError" && error.operation === "OutboxRowUnavailable"))
            ? new AccessDenied()
            : error,
        ),
      ),
  }
}
