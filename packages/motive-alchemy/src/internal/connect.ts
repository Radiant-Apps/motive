// The Worker service binding supplies an accepted socket, outside the URL constructor API.
// @effect-diagnostics unstableApiUsage:off
import * as Binding from "alchemy/Binding"
import { RuntimeContext, sanitizeKey } from "alchemy/RuntimeContext"
import type { ResourceLike } from "alchemy/Resource"
import { WorkerEnvironment } from "alchemy/Workers/WorkerEnvironment"
import { Effect, Option, Predicate } from "effect"
import { Socket } from "effect/socket"
import type { AppResource } from "../platform.js"

export interface WorkerKeys {
  readonly service: string
  readonly secret: string
}

export type BindWorker = (worker: ResourceLike, keys: WorkerKeys) => Effect.Effect<void>

// The native resource is unique to a stack evaluation. A Worker imports only
// the declaration, so there is no implementation or credential in its bundle.
export const routes = new WeakMap<AppResource, BindWorker>()

interface Upgrade extends Socket.WebSocketLike {
  accept(): void
}
interface WorkerService {
  fetch(request: Request): Promise<{ status: number; webSocket?: Upgrade }>
}
interface SecretBinding {
  get(): Promise<string>
}

function isService(value: unknown): value is WorkerService {
  return Predicate.hasProperty(value, "fetch") && typeof value.fetch === "function"
}
function isSecret(value: unknown): value is SecretBinding {
  return Predicate.hasProperty(value, "get") && typeof value.get === "function"
}

function connectWorker(keys: WorkerKeys, readUrl: Effect.Effect<string | undefined>) {
  const open = Effect.gen(function* () {
    const env = yield* Effect.serviceOption(WorkerEnvironment)
    const url = yield* readUrl
    const service: unknown = Option.isSome(env) ? env.value[keys.service] : undefined
    const secret: unknown = Option.isSome(env) ? env.value[keys.secret] : undefined
    if (!isService(service) || !isSecret(secret) || !url?.startsWith("wss://"))
      return yield* Effect.die(new Error("Missing Motive gateway bindings"))
    return yield* Effect.tryPromise({
      try: async () => {
        const token = await secret.get()
        if (!token) throw new Error("Missing gateway credential")
        const response = await service.fetch(
          new Request(url.replace(/^wss:/, "https:"), {
            headers: { Upgrade: "websocket", "X-Motive-Gateway-Token": token },
            redirect: "manual",
          }),
        )
        if (response.status !== 101 || !response.webSocket) throw new Error("Upgrade refused")
        response.webSocket.accept()
        return response.webSocket
      },
      catch: () =>
        new Socket.SocketError({
          reason: new Socket.SocketOpenError({ kind: "Unknown", cause: "Motive gateway unavailable" }),
        }),
    })
  })
  return Socket.fromWebSocket(Effect.acquireRelease(open, (ws) => Effect.sync(() => ws.close(1000))))
}

interface Connect extends Binding.Service<
  Connect,
  "Motive.Connect",
  (app: AppResource) => Effect.Effect<() => Effect.Effect<Socket.Socket>>
> {}
const Connect = Binding.Service<Connect>("Motive.Connect")

function bind(app: AppResource) {
  return Effect.gen(function* () {
    const current = yield* Effect.serviceOption(RuntimeContext)
    if (Option.isNone(current))
      return yield* Effect.die(new Error(`Use ${app.LogicalId}.resource outside a runtime`))
    const ctx = current.value
    const key = sanitizeKey("MOTIVE_" + app.LogicalId)
    const keys = { service: key + "_SERVICE", secret: key + "_CREDENTIAL" }
    if (!globalThis.__ALCHEMY_RUNTIME__) {
      const worker = yield* Binding.Host
      const install = routes.get(app)
      if (!worker || worker.Type !== "Cloudflare.Worker" || !install)
        return yield* Effect.die(
          new Error("Motive.Connect requires a gateway and a Cloudflare Worker caller"),
        )
      yield* install(worker, keys)
    }
    const rpc = yield* ctx.set(key + "_RPC", app.rpcUrl)
    return () => connectWorker(keys, ctx.get<string>(rpc))
  })
}

export const acquire = (app: AppResource) => Connect(app).pipe(Effect.provideService(Connect, bind))
