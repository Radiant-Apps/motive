import { View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"
import { Effect, Layer, Schema, type Scope } from "effect"
import { RpcClient, RpcClientError, RpcGroup, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { invalid } from "./App.js"
import { DEFAULT_MAX_REQUEST_SIZE, DuplicateRpcExposureError } from "./contracts.js"
import { isSize, sizeRange } from "./internal/limits.js"

/** A send that is larger than the client's `maxRequestSize`. Nothing was sent, and
 * the connection stays open. */
export class RequestTooLarge extends Schema.TaggedError<
  RequestTooLarge,
  { readonly brand: unique symbol }
>()("RequestTooLarge", { bytes: Schema.Int, maxBytes: Schema.Int }) {
  override get message() {
    return `The request takes ${this.bytes} bytes. This client sends at most ${this.maxBytes}. To send more, raise maxRequestSize in connect, on the server and on every gateway.`
  }
}

type RemoteHandle<P, Id extends string> =
  P extends View.Surface<infer C, infer D, infer A>
    ? ViewRpc.Handle<
        C["name"],
        D,
        A,
        Id,
        RpcClientError.RpcClientError,
        RpcClientError.RpcClientError | RequestTooLarge
      >
    : never

/** One multiplexed connection, with a position floor per bound instance handle. */
export type Clients<S extends readonly View.Descriptor[]> = {
  readonly [P in S[number] as P["chart"]["name"]]: <const Id extends string>(id: Id) => RemoteHandle<P, Id>
}

type Installed = View.Surface<
  View.Source,
  Readonly<Record<string, View.Spec>>,
  View.Source["accepts"][number]
>

function installed(surface: View.Descriptor): surface is Installed {
  return View.isSurface(surface) && "views" in surface && "send" in surface
}

export function checkSurfaces(surfaces: readonly View.Descriptor[]): void {
  if (!Array.isArray(surfaces)) invalid("surfaces", "Expected a tuple of checked View surfaces")
  const seen = new Set<string>()
  for (const surface of surfaces) {
    if (!installed(surface)) invalid("surfaces", "Expected a checked View surface")
    const chartName = surface.chart.name
    if (seen.has(chartName)) {
      const verb = Object.keys(surface.viewIds).length ? "read" : "send"
      throw new DuplicateRpcExposureError({ chartName, tag: `Statechart/${chartName}/${verb}` })
    }
    seen.add(chartName)
  }
}

export interface ConnectOptions {
  /** Retry transient failures while opening the connection. */
  readonly retryTransientErrors?: boolean
  /** The largest request that this client sends, in bytes. 4 MiB by default. A
   * larger send fails with `RequestTooLarge`. Set the same value on the server. */
  readonly maxRequestSize?: number
}

export interface WebSocketOptions {
  readonly url: string | URL
  readonly protocols?: string | readonly string[]
  readonly webSocket?: typeof Socket.layerWebSocketConstructorGlobal
}

type Transport = Layer.Success<ReturnType<typeof Socket.layerWebSocket>>
type Connection = string | URL | WebSocketOptions | Transport

function transport(target: Connection): Layer.Layer<Transport> {
  if (typeof target === "object" && "reader" in target && "writer" in target) {
    // A Worker upgrade already owns the socket. Never redial it by URL.
    return Layer.succeed(Socket.Socket, target)
  }
  const options: WebSocketOptions =
    typeof target === "string" || target instanceof URL ? { url: target } : target
  const { url, protocols, webSocket = Socket.layerWebSocketConstructorGlobal } = options
  const parsed = URL.parse(String(url))
  if (
    !parsed ||
    !["ws:", "wss:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.href.includes("#") ||
    !/^wss?:\/\/[^/?#@\s\\]+(?:[/?]|$)/i.test(String(url))
  )
    invalid("url", "Expected a credential-free ws:// or wss:// WebSocket URL", "client")
  return Socket.layerWebSocket(parsed.href, {
    protocols: typeof protocols === "string" ? protocols : protocols?.slice(),
  }).pipe(Layer.provide(webSocket))
}

/** A server closes the connection of a request that is too large, and every call on
 * it fails. Refuse the request here, where only its own call does. */
function limited(socket: Transport, maxBytes: number): Transport {
  const refused = (chunk: Parameters<Socket.Writer["write"]>[0]) => {
    // A UTF-16 unit takes at most three bytes, so only a long text has to be counted.
    if (typeof chunk !== "string" || chunk.length * 3 <= maxBytes) return
    const bytes = new TextEncoder().encode(chunk).length
    return bytes > maxBytes ? new RequestTooLarge({ bytes, maxBytes }) : undefined
  }
  return Socket.make({
    reader: socket.reader,
    writer: Effect.map(socket.writer, (writer) => ({
      ...writer,
      // The client writes each request by itself, as text.
      write(chunk) {
        const cause = refused(chunk)
        return cause
          ? Effect.fail(new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause }) }))
          : writer.write(chunk)
      },
    })),
  })
}
function sendError(error: ViewRpc.SendError | RpcClientError.RpcClientError) {
  if (!(error instanceof RpcClientError.RpcClientError)) return error
  const { reason } = error
  return reason._tag === "SocketWriteError" && reason.cause instanceof RequestTooLarge
    ? reason.cause
    : error
}

/** A browser supplies its own session cookie and Origin. Both the connection
 * and the protocol live until the caller's scope closes. */
export function connect<const S extends readonly View.Descriptor[]>(
  surfaces: S,
  target: Connection,
  options?: ConnectOptions,
): Effect.Effect<Clients<S>, never, Scope.Scope>
export function connect(
  surfaces: readonly View.Descriptor[],
  target: Connection,
  options?: ConnectOptions,
) {
  return Effect.gen(function* () {
    checkSurfaces(surfaces)
    const endpoints = surfaces.map((surface) => {
      if (!installed(surface)) invalid("surfaces", "Expected a checked View surface")
      return { name: surface.chart.name, endpoint: ViewRpc.make(surface) }
    })
    const group = RpcGroup.make().merge(...endpoints.map(({ endpoint }) => endpoint.group))
    const maxRequestSize = options?.maxRequestSize ?? DEFAULT_MAX_REQUEST_SIZE
    if (!isSize(maxRequestSize)) invalid("maxRequestSize", sizeRange, "client")
    const socket = Layer.effect(
      Socket.Socket,
      Effect.map(Socket.Socket, (socket) => limited(socket, maxRequestSize)),
    ).pipe(Layer.provide(transport(target)))
    const protocol = RpcClient.layerProtocolSocket(options).pipe(
      Layer.provide([RpcSerialization.layerJson, socket]),
    )
    // Effect.provide(layer) would dispose the transport when connect returns.
    const services = yield* Layer.buildWithScope(protocol, yield* Effect.scope)
    const rpc = yield* RpcClient.make(group).pipe(Effect.provideContext(services))
    return Object.freeze(
      Object.fromEntries(
        endpoints.map(({ name, endpoint }) => {
          const key = `Statechart/${name}/send` as const
          const send = rpc[key]
          // Only a send carries data of the application. A read is always small.
          const calls = !send
            ? rpc
            : {
                ...rpc,
                [key]: (request: Parameters<typeof send>[0]) => Effect.mapError(send(request), sendError),
              }
          return [name, <const Id extends string>(id: Id) => endpoint.client(calls, id)]
        }),
      ),
    )
  })
}
