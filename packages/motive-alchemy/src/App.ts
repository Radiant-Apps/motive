import { Statechart, View } from "@radiantops/motive"
import { isRegistration, type Engine } from "@radiantops/motive/driver"
import type { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import { Effect, Layer, Predicate, type Scope } from "effect"
import {
  AppTypeId,
  DEFAULT_HEALTH_PATH,
  DEFAULT_READY_PATH,
  DEFAULT_RPC_PATH,
  DEFAULT_STORAGE_PREFIX,
  DEFAULT_WORKBENCH_PATH,
  DuplicateRpcExposureError,
  ExposureTypeId,
  InspectConfigTypeId,
  InvalidDeploymentConfigError,
  MissingAuthorizationPolicyError,
  OpsConfigTypeId,
  WorkbenchConfigTypeId,
  type AlchemyConfigError,
  type AppDefinition,
  type ExposedView,
  type Exposures,
  type HostServices,
  type InspectExposure,
  type MigrationSource,
  type OpsExposure,
  type WorkbenchExposure,
} from "./contracts.js"

export interface MakeAppOptions<
  RegE = never,
  RegR = never,
  RpcR = never,
  BeforeE = never,
  BeforeR = never,
  InspectR = never,
  OpsR = never,
  WbR = never,
> {
  readonly name: string
  readonly storagePrefix?: string
  readonly clusterPrefix?: string
  readonly rpcPath?: string
  readonly registrations: Layer.Layer<never, RegE, RegR | Engine.StatechartEngine>
  readonly rpc: ReadonlyArray<ExposedView<View.Descriptor, RpcR>>
  readonly inspect?: InspectExposure<InspectR>
  readonly ops?: OpsExposure<OpsR>
  readonly workbench?: WorkbenchExposure<WbR>
  readonly migrationSources?: ReadonlyArray<MigrationSource<Exclude<RegR, HostServices> | Scope.Scope>>
  readonly beforeServe?: Effect.Effect<void, BeforeE, BeforeR | HostServices>
}

type Definition = AppDefinition<unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown>
type WorkbenchOptions<R> = Pick<WorkbenchExposure<R>, "authorize" | "charts"> &
  Partial<Pick<WorkbenchExposure<R>, "title" | "path">>

// Keep the public descriptor independent of SQL drivers, the HTTP server and provider packages.
export function invalid(field: string, reason: string, target = "app"): never {
  throw new InvalidDeploymentConfigError({ target, field, reason })
}

function missing(surface: string, reason = "Expected an authorize function"): never {
  throw new MissingAuthorizationPolicyError({ surface, reason })
}

export function checkPrefixes(storagePrefix: string, clusterPrefix?: string): void {
  for (const [field, value] of Object.entries({
    storagePrefix,
    ...(clusterPrefix !== undefined && { clusterPrefix }),
  })) {
    if (
      typeof value !== "string" ||
      !/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(value) ||
      new TextEncoder().encode(value).length > 32
    )
      invalid(field, "Expected a SQL identifier of at most 32 UTF-8 bytes")
  }
  if (storagePrefix.toLowerCase() === clusterPrefix?.toLowerCase())
    invalid("clusterPrefix", "Storage and Cluster must have distinct SQL prefixes")
}

// These are literal mounts, not route patterns. Keep the HTTP and WebSocket
// routers in agreement about the exact resource named by each URL.
function checkPath(field: string, path: string): asserts path is `/${string}` {
  if (
    typeof path !== "string" ||
    !/^\/[a-zA-Z0-9_./~-]*$/.test(path) ||
    path.includes("//") ||
    path.split("/").some((part) => part === "." || part === "..")
  )
    invalid(field, "Expected an absolute URL path with literal segments")
}

export function checkPaths(
  rpcPath: string,
  healthPath: string,
  readyPath: string,
  base?: string,
): asserts rpcPath is `/${string}` {
  const seen = new Set<string>()
  if (base !== undefined) checkPath("workbench.path", base)
  const mount = base?.replace(/\/$/, "")
  for (const [field, path] of Object.entries({ healthPath, readyPath, rpcPath })) {
    checkPath(field, path)
    const key = path.replace(/\/$/, "")
    if (seen.has(key) || key === mount || (mount !== undefined && key.startsWith(mount + "/api/")))
      invalid(field, "HTTP paths and Workbench endpoints must be distinct")
    seen.add(key)
  }
}

function checkCharts(charts: readonly Statechart.AnyStatechart[]): void {
  const field = "workbench.charts"
  if (!Array.isArray(charts) || !charts.length) invalid(field, "Expected a list of statecharts")
  const names = new Set<string>()
  for (const chart of charts) {
    if (!Statechart.isStatechart(chart)) invalid(field, "Expected an assembled statechart")
    if (names.has(chart.name)) invalid(field, "Each Workbench chart must have a distinct name")
    names.add(chart.name)
  }
}

// Several releases can share one chart name. Migration tells them apart.
function checkSources(sources: readonly unknown[]): void {
  const field = "migrationSources"
  if (!Array.isArray(sources)) invalid(field, "Expected a list of old releases")
  for (const source of sources)
    if (!Statechart.isStatechart(source) && !isRegistration(source) && !Effect.isEffect(source))
      invalid(field, "Expected an assembled statechart or its registration")
}

type ViewServices<S> = S extends {
  readonly views: infer D extends Readonly<Record<string, View.Spec>>
  readonly send: infer A extends View.Source["accepts"]
}
  ? Exclude<Layer.Services<ViewRpc.Handlers<string, D, A[number]>>, Engine.StatechartEngine>
  : never

export function expose<S extends View.Descriptor, R = never>(
  surface: S,
  policy: ViewRpc.Policy<R>,
): ExposedView<S, R | ViewServices<S>> {
  if (!View.isSurface(surface)) invalid("rpc.surface", "Expected a checked View surface")
  const authorize = policy?.authorize
  if (typeof authorize !== "function") missing(surface.chart.name)
  return Object.freeze({
    [ExposureTypeId]: true as const,
    surface,
    policy: Object.freeze({ authorize }),
  })
}

export function inspect<R = never>(policy: {
  readonly authorize: InspectRpc.Authorize<R>
}): InspectExposure<R> {
  const authorize = policy?.authorize
  if (typeof authorize !== "function") missing("inspect")
  return Object.freeze({ [InspectConfigTypeId]: true as const, authorize })
}

export function ops<R = never, RowR = R, RedactR = R>(
  policy: Pick<OpsRpc.Policy<R>, "authorize"> &
    Pick<OpsRpc.Policy<RowR>, "authorizeRow"> &
    Pick<OpsRpc.Policy<RedactR>, "redactIncident">,
): OpsExposure<R | RowR | RedactR> {
  const authorize = policy?.authorize
  const authorizeRow = policy?.authorizeRow
  const redactIncident = policy?.redactIncident
  if (typeof authorize !== "function") missing("ops")
  if (typeof authorizeRow !== "function") missing("ops", "Expected an authorizeRow function")
  if (redactIncident !== undefined && typeof redactIncident !== "function")
    missing("ops", "Expected a redactIncident function")
  return Object.freeze({
    [OpsConfigTypeId]: true as const,
    policy: Object.freeze({ authorize, authorizeRow, ...(redactIncident && { redactIncident }) }),
  })
}

function checkedWorkbench<R>({
  authorize,
  path,
  title,
  charts,
}: WorkbenchExposure<R>): WorkbenchExposure<R> {
  if (typeof authorize !== "function") missing("workbench")
  checkPath("workbench.path", path)
  if (typeof title !== "string" || !title.trim()) invalid("workbench.title", "Expected a title")
  checkCharts(charts)
  return Object.freeze({
    [WorkbenchConfigTypeId]: true as const,
    authorize,
    charts: Object.freeze([...charts]),
    path,
    title,
  })
}

export function workbench<R = never>(options: WorkbenchOptions<R>): WorkbenchExposure<R> {
  if (typeof options?.authorize !== "function") missing("workbench")
  const { authorize, charts, path = DEFAULT_WORKBENCH_PATH, title = "Motive Workbench" } = options
  return checkedWorkbench({ [WorkbenchConfigTypeId]: true, authorize, charts, path, title })
}

// Validation recreates policies in tuple order and retains each checked surface by identity.
function checkedViews<S extends readonly View.Descriptor[], R>(rpc: Exposures<S, R>): Exposures<S, R>
function checkedViews<R>(rpc: ReadonlyArray<ExposedView<View.Descriptor, R>>) {
  if (!Array.isArray(rpc)) invalid("rpc", "Expected an array of explicit exposures")
  const names = new Set<string>()
  const views: Array<ExposedView<View.Descriptor, R>> = []
  for (const view of rpc) {
    if (view?.[ExposureTypeId] !== true) invalid("rpc", "Use expose to declare each RPC surface")
    const checked = expose<View.Descriptor, R>(view.surface, view.policy)
    const chartName = checked.surface.chart.name
    if (names.has(chartName)) {
      const verb = Object.keys(checked.surface.viewIds).length ? "read" : "send"
      throw new DuplicateRpcExposureError({ chartName, tag: `Statechart/${chartName}/${verb}` })
    }
    names.add(chartName)
    views.push(checked)
  }
  return Object.freeze(views)
}

function checked<
  RegE,
  RegR,
  RpcR,
  BeforeE,
  BeforeR,
  InspectR,
  OpsR,
  WbR,
  S extends readonly View.Descriptor[],
>(
  input: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR, S>,
): AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR, S> {
  const app = { ...input }
  if (app[AppTypeId] !== true) invalid("app", "Expected an application descriptor")
  if (typeof app.name !== "string" || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(app.name))
    invalid("name", "Expected a non-empty application identifier")
  checkPrefixes(app.storagePrefix, app.clusterPrefix)
  if (!Layer.isLayer(app.registrations)) invalid("registrations", "Expected a chart registration Layer")
  if (app.beforeServe !== undefined && !Effect.isEffect(app.beforeServe))
    invalid("beforeServe", "Expected an Effect")
  if (app.inspect !== undefined && app.inspect?.[InspectConfigTypeId] !== true)
    invalid("inspect", "Expected an inspect exposure")
  if (app.ops !== undefined && app.ops?.[OpsConfigTypeId] !== true)
    invalid("ops", "Expected an ops exposure")
  if (app.workbench !== undefined && app.workbench?.[WorkbenchConfigTypeId] !== true)
    invalid("workbench", "Expected a Workbench exposure")
  const wb = app.workbench && checkedWorkbench(app.workbench)
  checkPaths(app.rpcPath, DEFAULT_HEALTH_PATH, DEFAULT_READY_PATH, wb?.path)
  if (app.migrationSources !== undefined) checkSources(app.migrationSources)
  return Object.freeze({
    [AppTypeId]: true as const,
    name: app.name,
    storagePrefix: app.storagePrefix,
    ...(app.clusterPrefix !== undefined && { clusterPrefix: app.clusterPrefix }),
    rpcPath: app.rpcPath,
    registrations: app.registrations,
    rpc: checkedViews<S, RpcR>(app.rpc),
    ...(app.inspect && { inspect: inspect(app.inspect) }),
    ...(app.ops && { ops: ops(app.ops.policy) }),
    ...(wb && { workbench: wb }),
    ...(app.migrationSources && { migrationSources: Object.freeze([...app.migrationSources]) }),
    ...(app.beforeServe && { beforeServe: app.beforeServe }),
  })
}

// Infer each exposure before combining its service channel. Inferring one R
// over a whole array can discard a peer's admission or codec dependencies.
type Endpoints = readonly ExposedView<View.Descriptor, unknown>[]
type RpcServices<E extends Endpoints> = Effect.Services<ReturnType<E[number]["policy"]["authorize"]>>
// The host reads the sources before it has an engine or a storage.
type NeedsNoHost<R, RegR> = [R] extends [Exclude<RegR, HostServices> | Scope.Scope]
  ? unknown
  : [Extract<R, HostServices>] extends [never]
    ? unknown
    : { readonly MigrationSourceCannotRequireHost: Extract<R, HostServices> }
type Surfaces<E extends Endpoints> = { readonly [K in keyof E]: E[K]["surface"] }
export function make<
  RegE = never,
  RegR = never,
  RpcR = never,
  BeforeE = never,
  BeforeR = never,
  InspectR = never,
  OpsR = never,
  WbR = never,
  const E extends Endpoints = readonly ExposedView<View.Descriptor, RpcR>[],
  M extends MigrationSource<unknown> = MigrationSource<Exclude<RegR, HostServices> | Scope.Scope>,
>(
  options: Omit<
    MakeAppOptions<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
    "rpc" | "migrationSources"
  > & {
    readonly rpc: E
    readonly migrationSources?: readonly M[] & NeedsNoHost<Effect.Services<M>, RegR>
  },
): AppDefinition<
  RegE,
  RegR | Exclude<Effect.Services<M>, Scope.Scope>,
  RpcServices<E>,
  BeforeE,
  BeforeR,
  InspectR,
  OpsR,
  WbR,
  Surfaces<E>
>
export function make<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>(
  options: MakeAppOptions<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR>,
): AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR> {
  return checked({
    storagePrefix: DEFAULT_STORAGE_PREFIX,
    rpcPath: DEFAULT_RPC_PATH,
    ...options,
    [AppTypeId]: true,
  })
}

export function isAppDefinition(value: unknown): value is Definition {
  return Predicate.hasProperty(value, AppTypeId) && value[AppTypeId] === true
}

/** Hosts keep the checked snapshot so a mutable input cannot swap policies during startup. */
export function validated<
  RegE,
  RegR,
  RpcR,
  BeforeE,
  BeforeR,
  InspectR,
  OpsR,
  WbR,
  S extends readonly View.Descriptor[],
>(
  app: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR, S>,
): Effect.Effect<
  AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR, S>,
  AlchemyConfigError
> {
  return Effect.try({
    try: () => checked(app),
    catch: (error) => {
      if (
        error instanceof MissingAuthorizationPolicyError ||
        error instanceof DuplicateRpcExposureError ||
        error instanceof InvalidDeploymentConfigError
      )
        return error
      throw error
    },
  })
}

export function validate(app: Definition): Effect.Effect<void, AlchemyConfigError> {
  return Effect.asVoid(validated(app))
}
