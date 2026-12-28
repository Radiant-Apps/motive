import { createServer, STATUS_CODES, type IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import { WebSocket, WebSocketServer, type RawData } from "@effect/platform-node/NodeWS"
import { Data, Effect, Exit, FiberSet, Redacted, Scope } from "effect"
import { checkPaths } from "../App.js"
import {
  DEFAULT_MAX_REQUEST_SIZE,
  DEFAULT_HEALTH_PATH,
  DEFAULT_READY_PATH,
  DEFAULT_RPC_PATH,
  InvalidDeploymentConfigError,
  MissingAuthorizationPolicyError,
  type RequestHeaders,
} from "../contracts.js"
import { browserFrame, secureOrigin } from "./gateway.js"
import { isSize, sizeRange } from "./limits.js"

export interface SessionUpgradeRequest {
  readonly method: "GET"
  readonly path: string
  readonly origin: string
  readonly headers: RequestHeaders
}

/** Success admits the session. Only the verifier can supply origin identity headers. */
export interface SessionAuthResult {
  readonly headers?: RequestHeaders
}

export class SessionDenied extends Data.TaggedError("SessionDenied") {}

export interface GatewayOptions<R = never> {
  /** Fixed HTTP(S) origin of the Motive host, without a path or credentials. */
  readonly originUrl: string
  /** Exact browser origin at the TLS terminator. May be omitted for local HTTP tests. */
  readonly publicUrl?: string
  readonly authenticateSession: (
    request: SessionUpgradeRequest,
  ) => Effect.Effect<SessionAuthResult, SessionDenied, R>
  readonly gatewayToken?: Redacted.Redacted<string> | string
  /** Additional untrusted headers to withhold from the verifier. No browser headers are proxied. */
  readonly stripHeaders?: readonly string[]
  readonly allowInsecureLoopback?: boolean
  readonly host?: string
  readonly port?: number
  readonly rpcPath?: string
  /** The largest request that a browser may send, in bytes. 4 MiB by default. A
   * larger one closes its connection with code 1009. Set the same value on the
   * origin and for `connect`. */
  readonly maxRequestSize?: number
}

export interface RunningGateway {
  readonly url: string
  readonly port: number
  readonly host: string
  readonly rpcUrl: string
  readonly healthUrl: string
  readonly readyUrl: string
}

const invalid = (field: string, reason: string) =>
  new InvalidDeploymentConfigError({ target: "node:gateway", field, reason })

function refuse(socket: Duplex, status: number) {
  if (socket.destroyed || socket.writableEnded) return
  const line = "HTTP/1.1 " + status + " " + STATUS_CODES[status]
  socket.end(line + "\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", () => socket.destroy())
}

function verifierHeaders(request: IncomingMessage, strip: ReadonlySet<string>): RequestHeaders {
  const headers: Record<string, string> = Object.create(null)
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined || strip.has(key) || /^(?:x-forwarded-|x-motive-|forwarded$)/i.test(key))
      continue
    headers[key] = Array.isArray(value) ? value.join(", ") : value
  }
  return Object.freeze(headers)
}

function originHeaders(result: SessionAuthResult, token: string | undefined): RequestHeaders | undefined {
  if (!result || typeof result !== "object" || Array.isArray(result)) return
  const verified = result.headers
  if (verified !== undefined && (!verified || typeof verified !== "object" || Array.isArray(verified)))
    return
  const headers: Record<string, string> = Object.create(null)
  for (const [key, value] of Object.entries(verified ?? {})) {
    const name = key.toLowerCase()
    if (name === "x-motive-gateway-token") continue
    if (
      !/^[a-z0-9-]+$/.test(name) ||
      typeof value !== "string" ||
      !/^[\x20-\x7e]+$/.test(value) ||
      /^(?:sec-websocket-|proxy-|x-forwarded-|(?:host|origin|cookie|connection|upgrade|forwarded|content-length|transfer-encoding|te|trailer|expect)$)/.test(
        name,
      )
    )
      return
    headers[name] = value
  }
  if (token !== undefined) headers["x-motive-gateway-token"] = token
  return headers
}

function bytes(data: RawData) {
  return Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data
}

// Terminate the two handshakes separately. No origin response headers, status
// text, error or close reason can reach the browser, even on a failed upgrade.
function bridge(
  server: WebSocketServer,
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  url: string,
  headers: RequestHeaders,
  token: string | undefined,
  peers: Set<WebSocket>,
) {
  const upstream = new WebSocket(url, {
    headers,
    followRedirects: false,
    handshakeTimeout: 10_000,
    perMessageDeflate: false,
  })
  peers.add(upstream)
  let browser: WebSocket | undefined
  const disconnect = () => {
    if (upstream.readyState !== WebSocket.CLOSED) upstream.terminate()
    if (browser) browser.terminate()
    else refuse(socket, 502)
  }
  socket.once("close", disconnect)
  upstream.on("error", disconnect)
  upstream.once("close", (code) => {
    peers.delete(upstream)
    // A client tells a request that is too large from a connection that is lost.
    if (browser) browser.close(code === 1009 ? code : 1000)
    else refuse(socket, 502)
  })
  upstream.once("open", () => {
    if (socket.destroyed) return disconnect()
    server.handleUpgrade(request, socket, head, (client) => {
      browser = client
      client.on("error", (error) => {
        // The library has told the browser already. Do not cut that off.
        if ("code" in error && error.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH") upstream.close(1000)
        else disconnect()
      })
      client.once("close", () => upstream.close(1000))
      // Whoever refuses a request is still telling the other side why. A message
      // that crosses that one cannot be sent, and must not cut it off.
      client.on("message", (data, binary) => {
        if (upstream.readyState !== WebSocket.OPEN) return
        try {
          const frame = browserFrame(bytes(data))
          client.pause()
          upstream.send(frame, { binary }, (error) => (error ? disconnect() : client.resume()))
        } catch {
          disconnect()
        }
      })
      upstream.on("message", (data, binary) => {
        if (client.readyState !== WebSocket.OPEN) return
        const frame = bytes(data)
        if (token && frame.includes(token)) return disconnect()
        upstream.pause()
        client.send(frame, { binary }, (error) => (error ? disconnect() : upstream.resume()))
      })
    })
  })
}

/** Serve a scoped browser RPC gateway. The application still authorizes each
 * operation and instance at the origin. Expose only this listener to browsers. */
export function serveGateway<R = never>(
  options: GatewayOptions<R>,
): Effect.Effect<
  RunningGateway,
  InvalidDeploymentConfigError | MissingAuthorizationPolicyError,
  R | Scope.Scope
> {
  return Effect.gen(function* () {
    if (typeof options?.authenticateSession !== "function")
      return yield* new MissingAuthorizationPolicyError({
        surface: "gateway",
        reason: "Expected authenticateSession",
      })
    const {
      authenticateSession,
      allowInsecureLoopback,
      host = "127.0.0.1",
      port = 0,
      rpcPath = DEFAULT_RPC_PATH,
      stripHeaders = [],
      gatewayToken,
      publicUrl,
      maxRequestSize = DEFAULT_MAX_REQUEST_SIZE,
    } = options
    const origin = secureOrigin(options.originUrl, allowInsecureLoopback)
    if (!origin) return yield* invalid("originUrl", "Expected a credential-free HTTPS origin")
    const external = publicUrl === undefined ? undefined : secureOrigin(publicUrl, allowInsecureLoopback)
    if (publicUrl === undefined ? allowInsecureLoopback !== true : !external || external === origin)
      return yield* invalid("publicUrl", "Expected the distinct HTTPS origin visible to browsers")
    if (typeof host !== "string" || !host || /[\s/?#@\\]/.test(host))
      return yield* invalid("host", "Expected a host name or IP address")
    if (!Number.isInteger(port) || port < 0 || port > 65535)
      return yield* invalid("port", "Expected an integer between 0 and 65535")
    if (!isSize(maxRequestSize)) return yield* invalid("maxRequestSize", sizeRange)
    if (!Array.isArray(stripHeaders) || stripHeaders.some((name) => typeof name !== "string"))
      return yield* invalid("stripHeaders", "Expected header names")
    const strip = new Set([
      "authorization",
      "proxy-authorization",
      ...stripHeaders.map((key) => key.toLowerCase()),
    ])
    const token = Redacted.isRedacted(gatewayToken) ? Redacted.value(gatewayToken) : gatewayToken
    if (token !== undefined && (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)))
      return yield* invalid("gatewayToken", "Expected a non-empty HTTP token")
    yield* Effect.try({
      try: () => checkPaths(rpcPath, DEFAULT_HEALTH_PATH, DEFAULT_READY_PATH),
      catch: () => invalid("rpcPath", "Expected a distinct literal RPC path"),
    })
    const lifetime = yield* Scope.fork(yield* Effect.scope, "sequential")
    return yield* Effect.gen(function* () {
      const run = yield* FiberSet.makeRuntime<R>()
      const peers = new Set<WebSocket>()
      const connections = new Set<Duplex>()
      const ws = new WebSocketServer({
        noServer: true,
        perMessageDeflate: false,
        maxPayload: maxRequestSize,
      })
      const server = createServer((request, response) => {
        const path = request.url?.split("?", 1)[0]
        if (path !== DEFAULT_HEALTH_PATH && path !== DEFAULT_READY_PATH)
          return response.writeHead(path === rpcPath ? 426 : 404).end()
        const method = request.method
        if (method !== "GET" && method !== "HEAD") return response.writeHead(405).end()
        const probe = run(
          Effect.promise(async (signal) => {
            const upstream = await fetch(origin + path, {
              method,
              signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
              redirect: "manual",
            })
            const body = await upstream.text()
            if ((upstream.status >= 300 && upstream.status < 400) || (token && body.includes(token))) return
            return { status: upstream.status, body }
          }),
        )
        const stop = () => probe.interruptUnsafe()
        response.once("close", stop)
        probe.addObserver((exit) => {
          response.off("close", stop)
          if (response.destroyed) return
          if (Exit.isFailure(exit) || !exit.value) return response.writeHead(502).end()
          response
            .writeHead(exit.value.status, {
              "content-type": "application/json",
              "cache-control": "no-store",
            })
            .end(exit.value.body)
        })
      })
      server.on("connection", (socket) => {
        connections.add(socket)
        socket.once("close", () => connections.delete(socket))
      })
      yield* Effect.addFinalizer(() =>
        Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              server.close(() => resolve())
              for (const peer of peers) peer.terminate()
              for (const socket of connections) socket.destroy()
              ws.close()
            }),
        ),
      )
      const address = yield* Effect.callback<number, InvalidDeploymentConfigError>((resume) => {
        const failed = () => resume(Effect.fail(invalid("port", "Could not bind the gateway listener")))
        server.once("error", failed)
        server.listen(port, host, () => {
          server.off("error", failed)
          const bound = server.address()
          if (!bound || typeof bound === "string") return failed()
          resume(Effect.succeed(bound.port))
        })
      })
      const local = "http://" + (host.includes(":") ? "[" + host + "]" : host) + ":" + address
      const url = external ?? secureOrigin(local, allowInsecureLoopback)
      if (!url || url === origin)
        return yield* invalid("publicUrl", "Expected the distinct origin visible to browsers")
      const authority = new URL(url).host
      const upstreamUrl = origin.replace(/^http/, "ws") + rpcPath
      server.on("upgrade", (request, socket, head) => {
        socket.on("error", () => socket.destroy())
        if (request.url?.split("?", 1)[0] !== rpcPath) return refuse(socket, 404)
        if (request.method !== "GET" || request.headers.upgrade?.toLowerCase() !== "websocket")
          return refuse(socket, 400)
        if (request.headers.host !== authority || request.headers.origin !== url) return refuse(socket, 403)
        const headers = verifierHeaders(request, strip)
        const auth = run(
          Effect.suspend(() =>
            authenticateSession({ method: "GET", path: rpcPath, origin: url, headers }),
          ).pipe(
            Effect.map((verified) => originHeaders(verified, token)),
            Effect.timeout("10 seconds"),
          ),
        )
        const cancel = () => auth.interruptUnsafe()
        socket.once("close", cancel)
        auth.addObserver((exit) => {
          socket.off("close", cancel)
          if (socket.destroyed) return
          if (Exit.isFailure(exit) || !exit.value) return refuse(socket, 401)
          try {
            bridge(ws, request, socket, head, upstreamUrl, exit.value, token, peers)
          } catch {
            refuse(socket, 502)
          }
        })
      })
      return Object.freeze({
        host,
        port: address,
        url,
        rpcUrl: url.replace(/^http/, "ws") + rpcPath,
        healthUrl: url + DEFAULT_HEALTH_PATH,
        readyUrl: url + DEFAULT_READY_PATH,
      })
    }).pipe(
      Scope.provide(lifetime),
      Effect.onError((cause) => Scope.close(lifetime, Exit.failCause(cause))),
    )
  })
}
