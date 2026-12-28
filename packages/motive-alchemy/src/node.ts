import { mkdir, readFile } from "node:fs/promises"
import { hostname } from "node:os"
import { dirname } from "node:path"
import { IncomingMessage, Server, ServerResponse } from "node:http"
import { Duplex } from "node:stream"
import { NodeHttpServer } from "@effect/platform-node"
import { PgClient } from "@effect/sql-pg"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Statechart, View, type Address } from "@radiantops/motive"
import { Engine, isRegistration, type Registration } from "@radiantops/motive/driver"
import { ClusterMigration, ClusterStatechartEngine, RecoveryReadiness } from "@radiantops/motive-cluster"
import { Mailbox } from "@radiantops/motive-cluster/internal"
import { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import {
  Purge,
  StatechartInspect,
  StatechartMigration,
  StatechartStorage,
  type Failure,
} from "@radiantops/motive-storage"
import {
  Config,
  Context,
  Effect,
  Exit,
  FiberSet,
  Layer,
  Option,
  Redacted,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { RunnerAddress, ShardingConfig } from "effect/cluster"
import { HttpRouter } from "effect/http"
import { RpcGroup, RpcSerialization, RpcServer } from "effect/rpc"
import { SqlClient, SqlError } from "effect/sql"
import { checkPaths, checkPrefixes, invalid, validated } from "./App.js"
import {
  DEFAULT_HEALTH_PATH,
  DEFAULT_MAX_REQUEST_SIZE,
  DEFAULT_PORT,
  DEFAULT_READY_PATH,
  InvalidDeploymentConfigError,
  type AlchemyConfigError,
  type AppDefinition,
  type ExposedView,
  type HostServices,
  type NodeServerOptions,
  type RuntimeStorageConfig,
  type WorkbenchExposure,
} from "./contracts.js"
import { leaveRoot } from "./internal/leaveRoot.js"
import {
  allowedOriginsMessage,
  isAllowedOrigin,
  isSize,
  parseAllowedOriginsEnv,
  sizeRange,
} from "./internal/limits.js"
import { handleWorkbenchRequest, type WorkbenchHostResponse } from "./workbench.js"

export {
  serveGateway,
  SessionDenied,
  type GatewayOptions,
  type RunningGateway,
  type SessionAuthResult,
  type SessionUpgradeRequest,
} from "./internal/nodeGateway.js"

export interface RunningNodeHost {
  readonly url: string
  readonly host: string
  readonly port: number
  readonly rpcUrl: string
  readonly healthUrl: string
  readonly readyUrl: string
  readonly workbenchUrl?: string
  readonly ready: Effect.Effect<boolean>
}

/** Public name for the services inferred when an application re-exports Node.layer. */
export type RuntimeServices =
  | HostServices
  | Layer.Success<typeof ClusterStatechartEngine.layer>
  | SqlClient.SqlClient
type RuntimeError = AlchemyConfigError | Config.ConfigError | Engine.InvalidRegistrable | Failure
type HostError = RuntimeError | Layer.Error<ReturnType<typeof NodeHttpServer.layer>>
type Definition = AppDefinition<unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown>

const optional = <A>(config: Config.Config<A>) =>
  Config.option(config).pipe(Effect.map(Option.getOrUndefined))

const configFailure = (field: string, reason: string) =>
  new InvalidDeploymentConfigError({ target: "node", field, reason })

// Only the generated process entry point installs application secrets. Load them before
// importing the descriptor so ordinary process.env and Effect Config users see the same values.
// Neither parse errors nor I/O failures should take the file contents into a run log.
const decodeSecrets = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
)
const readSecrets = Effect.gen(function* () {
  const file = yield* optional(Config.String("MOTIVE_SECRETS_FILE"))
  if (file === undefined) return
  const failure = () => configFailure("MOTIVE_SECRETS_FILE", "Cannot read application secrets")
  const secrets = yield* Effect.tryPromise({
    try: () => readFile(file, "utf8"),
    catch: failure,
  }).pipe(Effect.flatMap(decodeSecrets), Effect.mapError(failure))
  for (const [key, value] of Object.entries(secrets)) {
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(key) || key === "__proto__" || value.includes("\0"))
      return yield* failure()
  }
  for (const [key, value] of Object.entries(secrets)) process.env[key] = value
})

const databaseSecret = Effect.gen(function* () {
  const file = yield* optional(Config.String("DATABASE_URL_FILE"))
  if (file === undefined) return yield* optional(Config.Redacted("DATABASE_URL"))
  return yield* Effect.tryPromise({
    try: async () => Redacted.make((await readFile(file, "utf8")).trim()),
    catch: () => configFailure("DATABASE_URL_FILE", "Cannot read the PostgreSQL connection URL"),
  })
})

function resolveStorage(storage?: RuntimeStorageConfig) {
  return Effect.gen(function* () {
    if (storage !== undefined && storage?.kind !== "postgres" && storage?.kind !== "sqlite")
      return yield* configFailure("storage.kind", "Expected postgres or sqlite")
    const kind =
      storage?.kind ?? (yield* optional(Config.Literals(["sqlite", "postgres"], "MOTIVE_STORAGE_KIND")))
    const databaseUrl = kind === "sqlite" ? undefined : (storage?.databaseUrl ?? (yield* databaseSecret))
    if (kind === "postgres" || databaseUrl !== undefined) {
      if (
        !Redacted.isRedacted(databaseUrl) ||
        typeof Redacted.value(databaseUrl) !== "string" ||
        !Redacted.value(databaseUrl).trim()
      )
        return yield* configFailure("storage.databaseUrl", "PostgreSQL requires a redacted database URL")
      const maxMessageSize =
        storage?.maxMessageSize ?? (yield* optional(Config.Int("MOTIVE_POSTGRES_MAX_MESSAGE_SIZE")))
      if (maxMessageSize !== undefined && !isSize(maxMessageSize))
        return yield* configFailure("storage.maxMessageSize", sizeRange)
      return { kind: "postgres", databaseUrl, maxMessageSize } as const
    }
    const sqlitePath =
      storage?.sqlitePath ?? (yield* optional(Config.String("MOTIVE_SQLITE_PATH"))) ?? "./motive.sqlite"
    if (typeof sqlitePath !== "string" || !sqlitePath.trim())
      return yield* configFailure("storage.sqlitePath", "Expected a SQLite filename")
    return { kind: "sqlite", sqlitePath } as const
  })
}

// Only Motive's own Docker image sets MOTIVE_RUN_AS. Its user cannot read the secret files, so the
// storage is read first. It goes to `run`, because the environment would reach every child process.
const dropRoot = Effect.gen(function* () {
  const id = yield* optional(Config.Int("MOTIVE_RUN_AS"))
  if (id === undefined || process.getuid?.() !== 0) return
  const storage = yield* resolveStorage()
  yield* Effect.try({
    try: () => leaveRoot(id, storage.kind === "sqlite" ? storage.sqlitePath : undefined),
    catch: (cause) =>
      configFailure("MOTIVE_RUN_AS", `Cannot run the server as user ${id}. ${String(cause)}`),
  })
  return storage
})

/** Only for the generated entry point. Give the storage that it returns to `run`. */
export const loadSecrets = Effect.andThen(readSecrets, dropRoot)

function settings(app: Definition, options: NodeServerOptions) {
  return Effect.gen(function* () {
    if (typeof options !== "object" || !options || Array.isArray(options))
      return yield* configFailure("options", "Expected Node server options")
    let allowedOrigins = options.allowedOrigins
    if (allowedOrigins !== undefined) {
      if (!Array.isArray(allowedOrigins) || allowedOrigins.some((origin) => !isAllowedOrigin(origin)))
        return yield* configFailure("allowedOrigins", allowedOriginsMessage)
    } else {
      const configured = yield* optional(Config.String("MOTIVE_ALLOWED_ORIGINS"))
      if (configured !== undefined) {
        const parsed = parseAllowedOriginsEnv(configured)
        if (parsed === undefined)
          return yield* configFailure("MOTIVE_ALLOWED_ORIGINS", allowedOriginsMessage)
        allowedOrigins = parsed
      }
    }
    const storage = options.storage
    const resolved = yield* resolveStorage(storage)

    const host = options.host ?? (yield* optional(Config.String("HOST"))) ?? "0.0.0.0"
    const port = options.port ?? (yield* optional(Config.Int("PORT"))) ?? DEFAULT_PORT
    const maxRequestSize =
      options.maxRequestSize ??
      (yield* optional(Config.Int("MOTIVE_MAX_REQUEST_SIZE"))) ??
      DEFAULT_MAX_REQUEST_SIZE
    if (!isSize(maxRequestSize)) return yield* configFailure("maxRequestSize", sizeRange)
    const rpcPath = options.rpcPath ?? (yield* optional(Config.String("MOTIVE_RPC_PATH"))) ?? app.rpcPath
    const healthPath =
      options.healthPath ?? (yield* optional(Config.String("MOTIVE_HEALTH_PATH"))) ?? DEFAULT_HEALTH_PATH
    const readyPath =
      options.readyPath ?? (yield* optional(Config.String("MOTIVE_READY_PATH"))) ?? DEFAULT_READY_PATH
    const workbenchPath = app.workbench
      ? (options.workbenchPath ??
        (yield* optional(Config.String("MOTIVE_WORKBENCH_PATH"))) ??
        app.workbench.path)
      : undefined
    const storagePrefix =
      storage?.storagePrefix ??
      (yield* optional(Config.String("MOTIVE_STORAGE_PREFIX"))) ??
      app.storagePrefix
    const clusterPrefix =
      storage?.clusterPrefix ??
      (yield* optional(Config.String("MOTIVE_CLUSTER_PREFIX"))) ??
      app.clusterPrefix

    const defaults = Option.getOrThrow(ShardingConfig.defaults.runnerAddress)
    const runnerHost =
      options.runnerHost ??
      (yield* optional(Config.String("MOTIVE_RUNNER_HOST"))) ??
      (resolved.kind === "postgres"
        ? ((yield* optional(Config.String("FLY_PRIVATE_IP"))) ??
          (yield* optional(Config.String("FLY_MACHINE_ID"))) ??
          (yield* optional(Config.String("HOSTNAME"))) ??
          hostname())
        : defaults.host)
    const runnerPort =
      options.runnerPort ?? (yield* optional(Config.Int("MOTIVE_RUNNER_PORT"))) ?? defaults.port
    for (const [field, value] of Object.entries({ port, runnerPort })) {
      if (!Number.isInteger(value) || value < 0 || value > 65535)
        return yield* configFailure(field, "Expected an integer between 0 and 65535")
    }
    for (const [field, value] of Object.entries({ host, runnerHost })) {
      if (typeof value !== "string" || !value || /[\s/?#@\\]/.test(value))
        return yield* configFailure(field, "Expected a host name or IP address")
    }
    return yield* Effect.try({
      try: () => {
        checkPaths(rpcPath, healthPath, readyPath, workbenchPath)
        checkPrefixes(storagePrefix, clusterPrefix)
        return {
          host,
          port,
          healthPath,
          readyPath,
          rpcPath,
          maxRequestSize,
          allowedOrigins: allowedOrigins && new Set(allowedOrigins),
          workbenchPath,
          storage: resolved,
          storagePrefix,
          ...(clusterPrefix !== undefined && { clusterPrefix }),
          shardingConfig: { runnerAddress: Option.some(RunnerAddress.make(runnerHost, runnerPort)) },
        }
      },
      catch: (cause) => {
        if (cause instanceof InvalidDeploymentConfigError) return cause
        throw cause
      },
    })
  })
}
type Settings = Effect.Success<ReturnType<typeof settings>>

function configure<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  descriptor: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
  options: NodeServerOptions,
) {
  return Effect.gen(function* () {
    const app = yield* validated(descriptor)
    const config = yield* settings(app, options)
    return { app, config }
  })
}

function isPostgresStarting(error: unknown, depth = 0): boolean {
  if (depth > 6 || !error || typeof error !== "object") return false
  if (SqlError.isSqlError(error)) {
    if (error.reason._tag === "ConnectionError") return true
    return isPostgresStarting(error.reason, depth + 1)
  }
  if ("code" in error && (error.code === "57P03" || error.code === "57P01" || error.code === "57P02"))
    return true
  if ("message" in error && typeof error.message === "string") {
    const message = error.message.toLowerCase()
    if (
      message.includes("database system is starting up") ||
      message.includes("database system is in recovery")
    )
      return true
  }
  return "cause" in error && isPostgresStarting(error.cause, depth + 1)
}

function sqlLayer(
  storage: Settings["storage"],
): Layer.Layer<SqlClient.SqlClient, Failure | InvalidDeploymentConfigError> {
  if (storage.kind === "sqlite") {
    const file = storage.sqlitePath
    if (file === ":memory:" || file.startsWith("file:")) return SqliteClient.layer({ filename: file })
    return Layer.unwrap(
      Effect.tryPromise({
        try: () => mkdir(dirname(file), { recursive: true }),
        catch: () => configFailure("storage.sqlitePath", "Cannot create the SQLite directory"),
      }).pipe(Effect.as(SqliteClient.layer({ filename: file }))),
    )
  }
  // The driver's URL parser can attach the raw input to a nested TypeError.
  // Docker starts the app while the database may still be initializing.
  // Retry connection checkout and read-only startup readiness probes only.
  // Never replay a query, seed or transaction.
  const pgRetry = Schedule.spaced("250 millis").pipe(Schedule.upTo({ duration: "20 seconds", times: 80 }))
  return PgClient.layer({
    url: storage.databaseUrl,
    ...(storage.maxMessageSize !== undefined && { maxMessageSize: storage.maxMessageSize }),
    connectRetrySchedule: pgRetry,
    acquireTimeout: "25 seconds",
  }).pipe(
    Layer.catch(() =>
      Layer.effectContext(
        Effect.fail(configFailure("storage.databaseUrl", "Cannot configure the PostgreSQL connection")),
      ),
    ),
    Layer.tap((context) => {
      const sql = Context.get(context, SqlClient.SqlClient)
      return sql`SELECT 1`.pipe(
        Effect.asVoid,
        Effect.retry({ schedule: pgRetry, while: isPostgresStarting }),
      )
    }),
  )
}

// AnyStatechart erases the binding vocabulary. A genuine assembled chart still
// has the registration factory, which captures codecs from this host's Context.
// This descriptor belongs only to the migration reader, never the live registry.
function hasRegistration(chart: Statechart.AnyStatechart): chart is Statechart.AnyStatechart & {
  readonly registration: (
    build: Effect.Effect<never>,
  ) => Effect.Effect<Registration, Engine.InvalidRegistrable>
} {
  return (
    Statechart.isStatechart(chart) && "registration" in chart && typeof chart.registration === "function"
  )
}

function runtime<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  app: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
  config: Settings,
) {
  return Layer.fromBuildMemo((memo, scope) =>
    Effect.gen(function* () {
      const migrationSources = yield* Effect.forEach(app.migrationSources ?? [], (source) => {
        if (Effect.isEffect(source))
          return source.pipe(
            // Release what a source opened when the server stops, also if a later one fails.
            Scope.provide(scope),
            Effect.filterOrFail(
              isRegistration,
              () => new Engine.InvalidRegistrable({ chartName: "", reason: "UnrecognizedRegistration" }),
            ),
          )
        if (isRegistration(source)) return Effect.succeed(source)
        if (!hasRegistration(source))
          return Effect.fail(
            new Engine.InvalidRegistrable({
              chartName: source.name,
              reason: "UnrecognizedChart",
            }),
          )
        return source.registration(Effect.die(new Error("Cannot activate a migration source")))
      })
      const sql = sqlLayer(config.storage)
      const storage = StatechartStorage.layerWith({ prefix: config.storagePrefix }).pipe(
        Layer.provideMerge(sql),
      )
      const cluster = ClusterStatechartEngine.layerSingle({
        ...(config.clusterPrefix !== undefined && { clusterPrefix: config.clusterPrefix }),
        runnerStorage: "sql",
        shardingConfig: config.shardingConfig,
        migrationSources,
      }).pipe(Layer.provideMerge(storage))
      const services = yield* Layer.buildWithMemoMap(cluster, memo, scope)
      // Scoped acquisitions in beforeServe belong to this runtime too, including
      // when the hook fails while its caller's outer scope is still open.
      const provide = Effect.provideContext<HostServices>(Context.add(services, Scope.Scope, scope))
      yield* Layer.buildWithMemoMap(app.registrations, memo, scope).pipe(provide)
      yield* Context.get(services, RecoveryReadiness).awaitReady
      if (app.beforeServe) yield* app.beforeServe.pipe(provide)
      return services
    }),
  ).pipe(Layer.fresh)
}

export function layer<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  app: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
  options: NodeServerOptions = {},
): Layer.Layer<
  RuntimeServices,
  RegE | BeforeE | RuntimeError,
  Exclude<RegR | RpcR | BeforeR | InspectR | OpsR | WbR, HostServices>
> {
  return Layer.unwrap(
    Effect.map(configure(app, options), (checked) => runtime(checked.app, checked.config)),
  )
}

// View.isSurface checks the private registry. The descriptor has erased each
// vocabulary, but expose has already included its codecs in the RPC requirements.
type Decoder<R> = Schema.Constraint & {
  readonly Type: { readonly _tag: string }
  readonly DecodingServices: R
}
type Encoder<R> = Schema.Constraint & { readonly EncodingServices: R }
type Installed<R> = View.Surface<
  View.Source,
  Readonly<Record<string, View.Spec<Encoder<R>, Encoder<R>>>>,
  Decoder<R> | Address<Decoder<R>>
>
function installed<R>(view: ExposedView<View.Descriptor, R>): view is ExposedView<Installed<R>, R> {
  return View.isSurface(view.surface) && "views" in view.surface && "send" in view.surface
}

function rpcRoutes<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  app: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
  path: `/${string}`,
  context: Context.Context<RpcR | InspectR | OpsR | RuntimeServices>,
) {
  const views = app.rpc.map((entry) => {
    if (!installed(entry)) invalid("rpc.surface", "Expected a checked View surface")
    const endpoint = ViewRpc.make(entry.surface)
    return { group: endpoint.group, handlers: endpoint.toLayer(entry.policy) }
  })
  const group = RpcGroup.make().merge(
    ...views.map((v) => v.group),
    ...(app.inspect ? [InspectRpc.group] : []),
    ...(app.ops ? [OpsRpc.group] : []),
  )
  const handlers = Layer.mergeAll(
    RpcSerialization.layerJson,
    ...views.map((v) => v.handlers),
    ...(app.inspect ? [InspectRpc.toLayer(StatechartInspect, app.inspect.authorize)] : []),
    ...(app.ops ? [OpsRpc.toLayer(app.ops.policy, { inspect: StatechartInspect, mailbox: Mailbox })] : []),
  )
  const bound: Layer.Layer<Layer.Success<typeof handlers>> = handlers.pipe(
    Layer.provide(Layer.succeedContext(context)),
  )
  const routes = RpcServer.layerHttp({ group, path, protocol: "websocket" }).pipe(Layer.provide(bound))
  return HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true })
}

function respond(response: ServerResponse, result: WorkbenchHostResponse) {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(result.status, {
    "content-type": result.contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    ...(result.status === 405 && { allow: "GET" }),
  })
  response.end(result.body)
}
const json = (status: number, data: object): WorkbenchHostResponse => ({
  status,
  contentType: "application/json; charset=utf-8",
  body: JSON.stringify(data),
})

// NodeHttpServer installs request, checkContinue and upgrade handlers together.
// Dispatch before EventEmitter fans out. Only the exact ready WebSocket route
// reaches its upgrade handler (and therefore its scoped connection tracking).
class HostServer extends Server {
  ready = false
  workbench?: (request: IncomingMessage, response: ServerResponse) => void
  constructor(
    readonly config: Settings,
    readonly appName: string,
    readonly base: string | undefined,
  ) {
    super()
  }
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    const [request, target] = args
    if (request instanceof IncomingMessage) {
      const path = request.url?.split("?", 1)[0]
      const { rpcPath, healthPath, readyPath } = this.config
      if (event === "upgrade" && target instanceof Duplex) {
        const { origin, host, upgrade } = request.headers
        const allowed =
          origin === undefined ||
          (this.config.allowedOrigins
            ? this.config.allowedOrigins.has(origin)
            : host !== undefined && origin === "http://" + host)
        const status =
          path !== rpcPath
            ? "404 Not Found"
            : !this.ready
              ? "503 Service Unavailable"
              : upgrade?.toLowerCase() !== "websocket"
                ? "400 Bad Request"
                : !allowed
                  ? "403 Forbidden"
                  : undefined
        if (status) {
          target.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () =>
            target.destroy(),
          )
          return true
        }
      }
      if ((event === "request" || event === "checkContinue") && target instanceof ServerResponse) {
        if (path === healthPath || path === readyPath) {
          const ok = path === healthPath || this.ready
          respond(
            target,
            json(ok ? 200 : 503, {
              status: path === healthPath ? "ok" : ok ? "ready" : "starting",
              name: this.appName,
            }),
          )
        } else if (path === rpcPath) {
          respond(
            target,
            this.ready ? json(426, { error: "WebSocketRequired" }) : json(503, { status: "starting" }),
          )
        } else if (this.base !== undefined && (path === this.base || path?.startsWith(this.base + "/"))) {
          if (this.ready && this.workbench) this.workbench(request, target)
          else respond(target, json(503, { status: "starting" }))
        } else {
          respond(target, json(404, { error: "NotFound" }))
        }
        return true
      }
    }
    return super.emit(event, ...args)
  }
}

function workbenchHandler<R>(config: WorkbenchExposure<R>) {
  return Effect.map(
    FiberSet.makeRuntime<R>(),
    (run) => (request: IncomingMessage, response: ServerResponse) => {
      const headers: Record<string, string> = Object.create(null)
      for (const [name, value] of Object.entries(request.headers))
        if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(", ") : value
      const fiber = run(
        handleWorkbenchRequest(
          config,
          {
            method: request.method ?? "",
            path: request.url ?? "",
          },
          headers,
        ),
      )
      const cancel = () => fiber.interruptUnsafe()
      response.once("close", cancel)
      fiber.addObserver((exit) => {
        response.off("close", cancel)
        respond(response, Exit.isSuccess(exit) ? exit.value : json(500, { error: "InternalServerError" }))
      })
    },
  )
}

export function serve<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  descriptor: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
  options: NodeServerOptions = {},
): Effect.Effect<
  RunningNodeHost,
  RegE | BeforeE | HostError,
  Scope.Scope | Exclude<RegR | RpcR | BeforeR | InspectR | OpsR | WbR, HostServices>
> {
  return Effect.gen(function* () {
    const { app, config } = yield* configure(descriptor, options)
    const { host, port, rpcPath, healthPath, readyPath } = config
    const lifetime = yield* Scope.fork(yield* Effect.scope, "sequential")
    // Bind liveness first, but always close HTTP and its connections before
    // shutting down sharding and finally releasing the shared SQL pool.
    const backend = yield* Scope.fork(lifetime, "sequential")
    const http = yield* Scope.fork(lifetime, "sequential")
    return yield* Effect.gen(function* () {
      const workbench =
        app.workbench && config.workbenchPath ? { ...app.workbench, path: config.workbenchPath } : undefined
      const server = new HostServer(config, app.name, workbench?.path.replace(/\/$/, ""))
      const network = yield* Layer.buildWithScope(
        NodeHttpServer.layer(() => server, {
          host,
          port,
          websocket: { maxPayload: config.maxRequestSize },
        }),
        http,
      )
      const address = server.address()
      if (!address || typeof address === "string")
        return yield* Effect.die(new Error("Expected a TCP listener"))
      const services = yield* Layer.buildWithScope(runtime(app, config), backend)
      const policies = yield* Effect.context<RpcR | InspectR | OpsR | WbR>().pipe(
        Effect.provideContext<HostServices>(services),
      )
      const context = Context.merge(policies, services)
      yield* Layer.buildWithScope(rpcRoutes(app, rpcPath, context), http).pipe(
        Effect.provideContext(network),
      )
      if (workbench)
        server.workbench = yield* workbenchHandler(workbench).pipe(
          Scope.provide(http),
          Effect.provideContext(context),
        )
      yield* Scope.addFinalizer(
        http,
        Effect.sync(() => {
          server.ready = false
        }),
      )
      server.ready = true
      const hostname =
        address.address === "0.0.0.0"
          ? "127.0.0.1"
          : address.address === "::"
            ? "[::1]"
            : address.family === "IPv6"
              ? `[${address.address}]`
              : address.address
      const origin = hostname + ":" + address.port
      const url = "http://" + origin
      return Object.freeze({
        host,
        port: address.port,
        url,
        rpcUrl: "ws://" + origin + rpcPath,
        healthUrl: url + healthPath,
        readyUrl: url + readyPath,
        ...(workbench && { workbenchUrl: url + workbench.path }),
        ready: Effect.sync(() => server.ready),
      })
    }).pipe(Effect.onError((cause) => Scope.close(lifetime, Exit.failCause(cause))))
  })
}

/** Pass this scoped main effect to NodeRuntime.runMain for SIGINT/SIGTERM handling. */
export function run<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  app: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
  options: NodeServerOptions = {},
): Effect.Effect<
  never,
  RegE | BeforeE | HostError,
  Exclude<RegR | RpcR | BeforeR | InspectR | OpsR | WbR, HostServices>
> {
  return Effect.scoped(Effect.andThen(serve(app, options), Effect.never))
}

function callbacks<E, R>(
  options: StatechartMigration.Callbacks<E, R>,
  mailbox: Mailbox["Service"],
): StatechartMigration.Callbacks<E | Engine.Fault, R | StatechartStorage> {
  return {
    ...options,
    cancelChild:
      options.cancelChild ??
      ((child) => ClusterMigration.cancelChild(child).pipe(Effect.provideService(Mailbox, mailbox))),
  }
}

export const migrateTree: typeof StatechartMigration.migrateTree = (request) =>
  Effect.flatMap(Effect.serviceOption(Mailbox), (mailbox) => {
    if (request.cancelChild || Option.isNone(mailbox)) return StatechartMigration.migrateTree(request)
    const { declaration, rootId, child } = request
    return StatechartMigration.migrateTree({
      declaration,
      rootId,
      child,
      ...callbacks(request, mailbox.value),
    })
  })

export function purgeTree(
  request: Purge.PurgeEndedTreeRequest,
): Effect.Effect<Purge.PurgeEndedTreeResult, Failure, StatechartStorage> {
  return Effect.flatMap(StatechartStorage, (storage) => Purge.purgeEndedTree(storage.db, request))
}
