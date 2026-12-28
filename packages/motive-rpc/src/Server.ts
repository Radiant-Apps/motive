import { Effect, Stream } from "effect"
import { View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { type Decoders, type Event, EventPrimaryKeyHeader, dispatch, eventsOf } from "./Events.js"
import { type Installed, type Views, projections } from "./Projections.js"
import { type AccessDenied, type Read, type Send, admit, answered, answeredStream } from "./Protocol.js"

type Headers = Readonly<Record<string, string>>
export type Request =
  | { readonly operation: "read" | "observe"; readonly chartName: string; readonly payload: Read }
  | { readonly operation: "send"; readonly chartName: string; readonly payload: Send }

/** Request admission runs before the driver. The checked surface remains
 * responsible for revocation on every eligible observation frame. */
export interface Policy<R> {
  /** Fail with `AccessDenied` to refuse a request. `false` refuses it too. */
  readonly authorize: (request: Request, headers: Headers) => Effect.Effect<void, AccessDenied, R>
}

export type Services<D extends Views, A extends Event> =
  | Engine.StatechartEngine
  | D[keyof D]["schema" | "error"]["EncodingServices"]
  | Decoders<A>

/** Both transports close over the exact same checked vocabulary and policies. */
export function prepare(surface: Installed) {
  if (!View.isSurface(surface)) throw new TypeError("InvalidView")
  const name = surface.chart.name
  const views = projections(surface)
  const events = eventsOf(surface.send)
  const hasViews = Object.keys(surface.views).length > 0

  function handlers<R>(policy: Policy<R>) {
    const target = (operation: Request["operation"], { instanceId }: Read | Send) => ({
      chartName: name,
      instanceId,
      operation,
    })
    const authorize = (request: Request, headers: Headers) =>
      admit(() => policy.authorize(request, headers), target(request.operation, request.payload))
    return {
      read: (payload: Read, headers: Headers) =>
        Effect.andThen(
          authorize({ operation: "read", chartName: name, payload }, headers),
          views.read(payload),
        ).pipe(answered(target("read", payload), "Read")),
      observe: (payload: Read, headers: Headers) =>
        Stream.unwrap(
          Effect.as(
            authorize({ operation: "observe", chartName: name, payload }, headers),
            views.observe(payload),
          ),
        ).pipe(answeredStream(target("observe", payload))),
      send: (payload: Send, headers: Headers) =>
        Effect.andThen(
          authorize({ operation: "send", chartName: name, payload }, headers),
          Effect.flatMap(Engine.StatechartEngine, (engine) =>
            dispatch(engine, name, events, payload, headers[EventPrimaryKeyHeader]),
          ),
        ).pipe(answered(target("send", payload), "Unknown")),
    }
  }
  return { name, views, events, hasViews, handlers }
}
