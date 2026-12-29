/** Optional unary JSON API. Importing the RPC entry never loads HttpApi. */
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ByteSize, Effect, Layer, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import * as OpsRpc from "./OpsRpc.js"
import { InstanceId } from "./Protocol.js"
import { View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import type { Event } from "./Events.js"
import type { Installed, Views } from "./Projections.js"
import { AccessDenied, Frame, Handled, ProviderIdentityHeaderViolation, Read, Send } from "./Protocol.js"
import { type Policy, type Services, prepare } from "./Server.js"

const forbidden = HttpApiSchema.status(403)
const conflict = HttpApiSchema.status(409)
const invalid = HttpApiSchema.status(400)
const missing = HttpApiSchema.status(404)
const read = HttpApiEndpoint.post("read", "/read", {
  payload: Read,
  success: Frame,
  error: [
    forbidden(AccessDenied),
    forbidden(Engine.ViewRefused),
    conflict(Engine.PositionMismatch),
    missing(Engine.UnknownView),
    missing(Engine.InstanceNotStarted),
    Engine.ViewError,
  ],
})
const send = HttpApiEndpoint.post("send", "/send", {
  payload: Send,
  success: Handled,
  error: [
    forbidden(AccessDenied),
    invalid(ProviderIdentityHeaderViolation),
    invalid(Engine.MalformedEvent),
    invalid(Engine.EventTagMustBelongToChartAlphabet),
    invalid(Engine.KeyTooLong),
    missing(Engine.InstanceNotStarted),
    conflict(View.EventRefused),
    // The command may be saved, so this is not the caller's conflict.
    Engine.PositionMismatch,
    conflict(Engine.Conflict),
    conflict(Engine.InstanceEnded),
    HttpApiSchema.status(410)(Engine.ReceiptExpired),
    Engine.SendError,
  ],
})
type Endpoints<D extends Views, A extends Event> = HttpApiEndpoint.AddPrefix<
  (keyof D extends never ? never : typeof read) | ([A] extends [never] ? never : typeof send),
  `/statecharts/${string}`
>
export interface Handlers<Name extends string, D extends Views, A extends Event, R> extends Layer.Layer<
  HttpApiGroup.Service<"Motive", Name>,
  never,
  R | Services<D, A>
> {}

export interface Group<Name extends string, D extends Views, A extends Event> {
  readonly api: HttpApi.HttpApi<"Motive", HttpApiGroup.HttpApiGroup<Name, Endpoints<D, A>>>
  toLayer<R>(policy: Policy<R>): Handlers<Name, D, A, R>
}

interface Options {
  /** Maximum bytes accepted per JSON request, including streamed bodies. Defaults to 4 MiB. */
  readonly maxBodyBytes?: number
}
function bodyLimit({ maxBodyBytes = 4 * 1024 * 1024 }: Options = {}) {
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) throw new RangeError("InvalidMaxBodyBytes")
  return Layer.provide(Layer.succeed(HttpServerRequest.MaxBodySize, ByteSize.bytes(maxBodyBytes)))
}

export function make<C extends View.Source, D extends Views, A extends Event>(
  surface: View.Surface<C, D, A>,
  options?: Options,
): Group<C["name"], D, A>
export function make(surface: Installed, options?: Options): unknown {
  const limit = bodyLimit(options)
  const { name, events, hasViews, handlers } = prepare(surface)
  if (!hasViews && !events.size) throw new TypeError("EmptyHttpApi")
  if (name === "." || name === "..") throw new TypeError("InvalidHttpApiPath")
  const path = `/statecharts/${encodeURIComponent(name).replaceAll("*", "%2A")}` as const
  const group = HttpApiGroup.make(name)
  const base = HttpApi.make("Motive")
  const onRead = <R>(policy: Policy<R>) => {
    const serve = handlers(policy)
    return ({ payload, request }: Pick<HttpApiEndpoint.Request<typeof read>, "payload" | "request">) =>
      serve.read(payload, request.headers)
  }
  const onSend = <R>(policy: Policy<R>) => {
    const serve = handlers(policy)
    return ({ payload, request }: Pick<HttpApiEndpoint.Request<typeof send>, "payload" | "request">) =>
      serve.send(payload, request.headers)
  }
  if (!hasViews) {
    const api = base.add(group.add(send).prefix(path))
    return {
      api,
      toLayer: <R>(policy: Policy<R>) =>
        HttpApiBuilder.group(api, name, (h) => h.handle("send", onSend(policy))).pipe(limit),
    }
  }
  if (!events.size) {
    const api = base.add(group.add(read).prefix(path))
    return {
      api,
      toLayer: <R>(policy: Policy<R>) =>
        HttpApiBuilder.group(api, name, (h) => h.handle("read", onRead(policy))).pipe(limit),
    }
  }
  const api = base.add(group.add(read, send).prefix(path))
  return {
    api,
    toLayer: <R>(policy: Policy<R>) =>
      HttpApiBuilder.group(api, name, (h) =>
        h.handle("read", onRead(policy)).handle("send", onSend(policy)),
      ).pipe(limit),
  }
}

const opsErrors = [
  forbidden(AccessDenied),
  conflict(Engine.ParkIncidentConflict),
  Engine.ResolveError,
] as const
const inspectErrors = [forbidden(AccessDenied), Engine.InspectError] as const
const dispositionInput = Schema.Struct({
  instanceId: InstanceId,
  requestId: Engine.Disposition.fields.requestId,
})
const incidentInput = Schema.Struct({
  instanceId: InstanceId,
  incidentId: Engine.Incident.fields.incidentId,
})
const parkInput = Schema.Struct({
  ...OpsRpc.park.fields,
  target: Schema.Struct({ instanceId: InstanceId }),
})
const outboxInput = Schema.Struct({ instanceId: InstanceId, rowIds: OpsRpc.outbox.fields.rowIds })

function opsApi(name: string) {
  const endpoints = HttpApiGroup.make("StatechartOps")
    .add(
      HttpApiEndpoint.post("listParked", "/listParked", {
        success: Schema.Array(Engine.Incident),
        error: inspectErrors,
      }),
      HttpApiEndpoint.post("disposition", "/disposition", {
        payload: dispositionInput,
        success: Schema.UndefinedOr(Engine.Disposition),
        error: inspectErrors,
      }),
      HttpApiEndpoint.post("incident", "/incident", {
        payload: incidentInput,
        success: Schema.UndefinedOr(Engine.Incident),
        error: inspectErrors,
      }),
      HttpApiEndpoint.post("redriveParked", "/redriveParked", {
        payload: parkInput,
        success: Engine.Disposition,
        error: opsErrors,
      }),
      HttpApiEndpoint.post("interruptParked", "/interruptParked", {
        payload: parkInput,
        success: Engine.Disposition,
        error: opsErrors,
      }),
      HttpApiEndpoint.post("redriveOutbox", "/redriveOutbox", {
        payload: outboxInput,
        error: opsErrors,
      }),
    )
    .prefix(`/statecharts/${encodeURIComponent(name).replaceAll("*", "%2A")}/ops`)
  return HttpApi.make("MotiveOps").add(endpoints)
}

function opsHandlers<R>(
  api: ReturnType<typeof opsApi>,
  name: string,
  policy: OpsRpc.Policy<R>,
  limit: ReturnType<typeof bodyLimit>,
) {
  return HttpApiBuilder.group(api, "StatechartOps", (h) =>
    Effect.map(Engine.StatechartOps, (ops) => {
      const serve = OpsRpc.handlers(ops, policy, "engine")
      const park = (p: typeof parkInput.Type) => ({
        ...p,
        target: { chartName: name, instanceId: p.target.instanceId },
      })
      return h
        .handle("listParked", ({ request }) =>
          serve["StatechartOps/listParked"]({ chartName: name }, request),
        )
        .handle("disposition", ({ payload: { instanceId, requestId }, request }) =>
          serve["StatechartOps/disposition"](
            { target: { chartName: name, instanceId }, requestId },
            request,
          ),
        )
        .handle("incident", ({ payload: { instanceId, incidentId }, request }) =>
          serve["StatechartOps/incident"]({ target: { chartName: name, instanceId }, incidentId }, request),
        )
        .handle("redriveParked", ({ payload, request }) =>
          serve["StatechartOps/redriveParked"](park(payload), request),
        )
        .handle("interruptParked", ({ payload, request }) =>
          serve["StatechartOps/interruptParked"](park(payload), request),
        )
        .handle("redriveOutbox", ({ payload: { instanceId, rowIds }, request }) =>
          serve["StatechartOps/redriveOutbox"](
            { target: { chartName: name, instanceId }, ...(rowIds && { rowIds }) },
            request,
          ),
        )
    }),
  ).pipe(limit)
}

/** Named return types keep a host's exported group and Layer portable. */
export declare namespace Handlers {
  interface Ops<R> extends ReturnType<typeof opsHandlers<R>> {}
}
export declare namespace Group {
  interface Ops {
    readonly api: ReturnType<typeof opsApi>
    toLayer<R>(policy: OpsRpc.Policy<R>): Handlers.Ops<R>
  }
}

/** Operator routes for a single chart. The route supplies the chart name,
 * including for error disclosure and every row authorization. */
export function makeOps(chart: { readonly name: string }, options?: Options): Group.Ops {
  const limit = bodyLimit(options)
  const { name } = chart
  if (!name || name === "." || name === "..") throw new TypeError("InvalidHttpApiPath")
  const api = opsApi(name)
  return { api, toLayer: (policy) => opsHandlers(api, name, policy, limit) }
}
export const layerOpsHttpApi = <R>(
  chart: { readonly name: string },
  policy: OpsRpc.Policy<R>,
  options?: Options,
) => makeOps(chart, options).toLayer(policy)
