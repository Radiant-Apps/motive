import { InvalidDeploymentConfigError } from "../contracts.js"
import { browserFrame, secureOrigin } from "./gateway.js"
import { isSize, workerMax, workerRange } from "./limits.js"

export interface GatewayHandlerOptions {
  readonly originUrl: string
  readonly rpcPath?: string
  readonly gatewaySecret: string | { get(): Promise<string> }
  /** Verify a GET to /session containing only Cookie and Origin. Return 204
   * with an optional X-Motive-Forward-Authorization. Every other response,
   * including a redirect, denies the upgrade. */
  readonly authenticateSession?: (request: Request) => Response | Promise<Response>
  readonly fetch?: (request: Request, init: RequestInit) => Promise<Response>
  readonly allowInsecureLoopback?: boolean
  /** The largest request that a browser may send, in bytes. 4 MiB by default and
   * 32 MiB at most. A larger one closes its connection with code 1009. Set the
   * same value on the origin and for `connect`. */
  readonly maxRequestSize?: number
}

interface WorkerSocket extends WebSocket {
  accept(): void
}
declare const WebSocketPair: new () => { 0: WorkerSocket; 1: WorkerSocket }

// This factory is the source of the standalone Worker and of the public fetch
// handler. Its only dependencies are its arguments and the Worker Web APIs.
function gateway(
  options: GatewayHandlerOptions,
  originOf: typeof secureOrigin,
  sanitize: typeof browserFrame,
) {
  const {
    originUrl,
    rpcPath = "/rpc",
    gatewaySecret,
    allowInsecureLoopback,
    authenticateSession,
    maxRequestSize = 2 ** 22,
  } = options
  const target = originOf(originUrl, allowInsecureLoopback)
  const failure = (status: number) => new Response(null, { status })
  const credentialName = "X-Motive-Gateway-Token"
  async function matches(token: string, secret: string) {
    if (!token || typeof secret !== "string" || !secret.trim()) return false
    const digest = (value: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
    const [left, right] = await Promise.all([digest(token), digest(secret)])
    const subtle = crypto.subtle as SubtleCrypto & {
      timingSafeEqual?(a: ArrayBuffer, b: ArrayBuffer): boolean
    }
    if (typeof subtle.timingSafeEqual === "function") return subtle.timingSafeEqual(left, right)
    const a = new Uint8Array(left),
      b = new Uint8Array(right)
    let difference = 0
    for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!
    return difference === 0
  }

  function sessionSocket(upstream: WorkerSocket, protocol: string | null) {
    const { 0: browser, 1: edge } = new WebSocketPair()
    const close = (code = 1000) => {
      if (edge.readyState < 2) {
        try {
          edge.close(code)
        } catch {
          // A Worker with the flag pedantic_wpt may not send 1009.
          edge.close(1000)
        }
      }
      if (upstream.readyState < 2) upstream.close(1000)
    }
    for (const socket of [edge, upstream]) {
      socket.binaryType = "arraybuffer"
      // A client tells a request that is too large from a connection that is lost.
      socket.addEventListener("close", ({ code }) => close(code === 1009 ? code : 1000))
      socket.addEventListener("error", () => close())
    }
    edge.addEventListener("message", ({ data }) => {
      try {
        if (typeof data !== "string" && !(data instanceof ArrayBuffer)) return close()
        const size = typeof data === "string" ? new TextEncoder().encode(data).length : data.byteLength
        if (size > maxRequestSize) return close(1009)
        upstream.send(sanitize(data))
      } catch {
        close()
      }
    })
    upstream.addEventListener("message", ({ data }) => {
      try {
        edge.send(data)
      } catch {
        close()
      }
    })
    upstream.accept()
    edge.accept()
    const init = {
      status: 101,
      webSocket: browser,
      ...(protocol && { headers: { "Sec-WebSocket-Protocol": protocol } }),
    }
    return new Response(null, init)
  }

  return async (request: Request): Promise<Response> => {
    try {
      const incoming = new URL(request.url)
      if (
        !target ||
        !originOf(incoming.origin, allowInsecureLoopback) ||
        target === incoming.origin ||
        !/^\/[a-zA-Z0-9_./~-]*$/.test(rpcPath) ||
        rpcPath.includes("//") ||
        new URL(rpcPath, target).pathname !== rpcPath ||
        /^\/(?:healthz|readyz)\/?$/.test(rpcPath)
      )
        return failure(400)
      const { pathname } = incoming
      const probe = pathname === "/healthz" || pathname === "/readyz"
      const upgrade = request.headers.get("Upgrade")
      const isSocket = upgrade?.toLowerCase() === "websocket"
      const origin = request.headers.get("Origin")
      const cookie = request.headers.get("Cookie")
      const browser = !probe && (origin !== null || cookie !== null)
      const separate = request.headers.get(credentialName)
      const authorization = request.headers.get("Authorization")
      const bearer = /^Bearer ([^ ,]+)$/i.exec(authorization ?? "")?.[1]
      const headers = new Headers()
      if (upgrade !== null && (!isSocket || probe || request.method !== "GET")) return failure(400)
      if (probe) {
        if (request.method !== "GET" && request.method !== "HEAD") return failure(405)
      } else if (browser) {
        if (!isSocket) return failure(401)
        if (pathname !== rpcPath) return failure(404)
        if (origin !== incoming.origin) return failure(403)
        if (!cookie || !authenticateSession) return failure(401)
        let decision: Response
        try {
          decision = await authenticateSession(
            new Request(incoming.origin + "/session", {
              headers: { Cookie: cookie, Origin: origin },
              redirect: "manual",
            }),
          )
        } catch {
          return failure(401)
        }
        if (decision?.status !== 204 || decision.redirected) return failure(401)
        const auth = decision.headers.get("X-Motive-Forward-Authorization")
        if (auth) headers.set("Authorization", auth)
      } else {
        const supplied = separate ?? bearer
        if (!supplied || !gatewaySecret) return failure(401)
        const secret = typeof gatewaySecret === "string" ? gatewaySecret : await gatewaySecret.get()
        if (!(await matches(supplied, secret))) return failure(401)
        // A machine may authenticate the gateway separately from its end user.
        if (separate !== null && authorization && bearer !== secret)
          headers.set("Authorization", authorization)
        if (isSocket && pathname !== rpcPath) return failure(400)
        for (const key of ["Content-Type", "Accept", "X-Motive-Event-Primary-Key"]) {
          const value = request.headers.get(key)
          if (value !== null) headers.set(key, value)
        }
      }
      if (isSocket) {
        headers.set("Upgrade", "websocket")
        const protocol = request.headers.get("Sec-WebSocket-Protocol")
        if (protocol) headers.set("Sec-WebSocket-Protocol", protocol)
      }
      // Assign pathname on the fixed destination. A leading // in a request
      // must never be interpreted as a network-path reference.
      const url = new URL(target)
      url.pathname = pathname
      if (!browser && !probe) url.search = incoming.search
      const upstream = new Request(url, {
        method: request.method,
        headers,
        redirect: "manual",
        ...(request.body && { body: request.body, duplex: "half" }),
      })
      const response: Response & { webSocket?: WorkerSocket } = await (options.fetch ?? fetch)(upstream, {
        redirect: "manual",
      })
      if (response.redirected || (response.status >= 300 && response.status < 400)) return failure(502)
      if (browser) {
        if (response.status !== 101 || !response.webSocket)
          return failure(response.status === 401 || response.status === 403 ? response.status : 502)
        return sessionSocket(response.webSocket, response.headers.get("Sec-WebSocket-Protocol"))
      }
      if (response.status === 101) return response
      const safe = new Response(response.body, { status: response.status, headers: response.headers })
      safe.headers.delete(credentialName)
      safe.headers.delete("X-Motive-Forward-Authorization")
      safe.headers.delete("X-Motive-Forward-User")
      return safe
    } catch {
      return failure(502)
    }
  }
}

/** The caller supplies the private session verifier. Without one, only
 * authenticated machine requests and public liveness/readiness probes pass. */
export function createGatewayHandler(
  options: GatewayHandlerOptions,
): (request: Request) => Promise<Response> {
  const { maxRequestSize } = options
  if (maxRequestSize !== undefined && !isSize(maxRequestSize, workerMax))
    throw new InvalidDeploymentConfigError({
      target: "cloudflare:gateway",
      field: "maxRequestSize",
      reason: workerRange,
    })
  return gateway(options, secureOrigin, browserFrame)
}

export const workerScript = `
const gateway = ${gateway.toString()}
const originOf = ${secureOrigin.toString()}
const sanitize = ${browserFrame.toString()}
export default {
  fetch(request, env) {
    return gateway({
      originUrl: env.MOTIVE_ORIGIN,
      rpcPath: env.MOTIVE_RPC_PATH,
      gatewaySecret: env.MOTIVE_GATEWAY_SECRET,
      maxRequestSize: env.MOTIVE_MAX_REQUEST_SIZE ? Number(env.MOTIVE_MAX_REQUEST_SIZE) : undefined,
      authenticateSession: env.MOTIVE_SESSION_AUTH
        ? request => env.MOTIVE_SESSION_AUTH.fetch(request)
        : undefined
    }, originOf, sanitize)(request)
  }
}`
