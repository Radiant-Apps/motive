import type { Statechart, View } from "@radiantops/motive"
import type { Engine, Registration } from "@radiantops/motive/driver"
import type { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import type { StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import type { Config, Effect, Layer, Redacted, Scope } from "effect"
import { Schema } from "effect"

export const AppTypeId: unique symbol = Symbol.for("@radiantops/motive-alchemy/App")
export const ExposureTypeId: unique symbol = Symbol.for("@radiantops/motive-alchemy/Exposure")
export const InspectConfigTypeId: unique symbol = Symbol.for("@radiantops/motive-alchemy/InspectConfig")
export const OpsConfigTypeId: unique symbol = Symbol.for("@radiantops/motive-alchemy/OpsConfig")
export const WorkbenchConfigTypeId: unique symbol = Symbol.for("@radiantops/motive-alchemy/WorkbenchConfig")

export type StorageKind = "sqlite" | "postgres" | "neon"

export type TargetKind =
  | "local"
  | "docker"
  | "aws"
  | "fly"
  | "neon"
  | "sandbox:e2b"
  | "sandbox:daytona"
  | "sandbox:modal"
  | "cloudflare:gateway"

export type PersistenceGuarantee =
  | "persistent-volume"
  | "managed-postgres"
  | "ephemeral-sandbox"
  | "paused-sandbox"
  | "proxy-to-external-host"

export type WakeGuarantee = "always-running" | "dev-process" | "bounded-ttl" | "delegated-to-origin"

export class MissingAuthorizationPolicyError extends Schema.TaggedError<
  MissingAuthorizationPolicyError,
  { readonly brand: unique symbol }
>()("MissingAuthorizationPolicyError", {
  surface: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Surface "${this.surface}" requires an explicit authorization policy: ${this.reason}`
  }
}

export class DuplicateRpcExposureError extends Schema.TaggedError<
  DuplicateRpcExposureError,
  { readonly brand: unique symbol }
>()("DuplicateRpcExposureError", {
  chartName: Schema.String,
  tag: Schema.String,
}) {
  override get message(): string {
    return `Duplicate RPC exposure for chart "${this.chartName}" (tag "${this.tag}")`
  }
}

export class UnsupportedReplicaTopologyError extends Schema.TaggedError<
  UnsupportedReplicaTopologyError,
  { readonly brand: unique symbol }
>()("UnsupportedReplicaTopologyError", {
  target: Schema.String,
  storage: Schema.String,
  replicas: Schema.Int,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Target "${this.target}" cannot run ${String(this.replicas)} replicas with "${this.storage}" storage: ${this.reason}`
  }
}

export class InvalidDeploymentConfigError extends Schema.TaggedError<
  InvalidDeploymentConfigError,
  { readonly brand: unique symbol }
>()("InvalidDeploymentConfigError", {
  target: Schema.String,
  field: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Invalid deployment configuration for "${this.target}" (${this.field}): ${this.reason}`
  }
}

export class PostgresVolumeMountError extends Schema.TaggedError<
  PostgresVolumeMountError,
  { readonly brand: unique symbol }
>()("PostgresVolumeMountError", {
  image: Schema.String,
  mountPath: Schema.String,
  expectedMountPath: Schema.String,
}) {
  override get message(): string {
    return `PostgreSQL image "${this.image}" requires volume mount "${this.expectedMountPath}", got "${this.mountPath}"`
  }
}

export type AlchemyConfigError =
  | MissingAuthorizationPolicyError
  | DuplicateRpcExposureError
  | UnsupportedReplicaTopologyError
  | InvalidDeploymentConfigError
  | PostgresVolumeMountError

/** Recover a target validation failure, leaving unrelated Effect configuration errors alone. */
export function unwrapConfigError(error: Config.ConfigError): AlchemyConfigError | undefined {
  if (error.cause._tag !== "SourceError") return
  const cause = error.cause.cause
  if (
    cause instanceof MissingAuthorizationPolicyError ||
    cause instanceof DuplicateRpcExposureError ||
    cause instanceof UnsupportedReplicaTopologyError ||
    cause instanceof InvalidDeploymentConfigError ||
    cause instanceof PostgresVolumeMountError
  )
    return cause
}

export type RequestHeaders = Readonly<Record<string, string>>

export type ViewPolicy<R = never> = ViewRpc.Policy<R>

export interface ExposedView<S extends View.Descriptor = View.Descriptor, R = never> {
  readonly [ExposureTypeId]: true
  readonly surface: S
  readonly policy: ViewPolicy<R>
}

export type Exposures<S extends readonly View.Descriptor[], R> = {
  readonly [K in keyof S]: ExposedView<S[K], R>
}

export interface InspectExposure<R = never> {
  readonly [InspectConfigTypeId]: true
  readonly authorize: InspectRpc.Authorize<R>
}

export interface OpsExposure<R = never> {
  readonly [OpsConfigTypeId]: true
  readonly policy: OpsRpc.Policy<R>
}

export interface WorkbenchExposure<R = never> {
  readonly [WorkbenchConfigTypeId]: true
  /** Fail to refuse a request, and give the reason. `false` refuses it too. */
  readonly authorize: (
    request: { readonly method: string; readonly path: string },
    headers: RequestHeaders,
  ) => Engine.AccessCheck<{ readonly _tag: "AccessDenied"; readonly reason: string }, R>
  readonly charts: ReadonlyArray<Statechart.AnyStatechart>
  readonly path: string
  readonly title: string
}

/** An old release whose saved machines this one can still open and upgrade. The
 * chart alone stands for a release without a version. For one that had a version,
 * give what `OldChart.registration(bindings, options)` returns, with the bindings
 * and options that the release was registered with. */
export type MigrationSource<R = never> =
  | Statechart.AnyStatechart
  | Registration
  | Effect.Effect<Registration, Engine.InvalidRegistrable, R>

/** What the host supplies to an application, once it has read `migrationSources`. */
export type HostServices =
  | Engine.StatechartEngine
  | Engine.StatechartOps
  | StatechartStorage
  | StatechartInspect

export interface AppDefinition<
  RegE = never,
  RegR = never,
  RpcR = never,
  BeforeE = never,
  BeforeR = never,
  InspectR = never,
  OpsR = never,
  WbR = never,
  S extends readonly View.Descriptor[] = readonly View.Descriptor[],
> {
  readonly [AppTypeId]: true
  readonly name: string
  readonly storagePrefix: string
  /** Left out, it is the storage prefix followed by `_cluster`. */
  readonly clusterPrefix?: string
  readonly rpcPath: string
  readonly registrations: Layer.Layer<never, RegE, RegR | Engine.StatechartEngine>
  readonly rpc: Exposures<S, RpcR>
  readonly inspect?: InspectExposure<InspectR>
  readonly ops?: OpsExposure<OpsR>
  readonly workbench?: WorkbenchExposure<WbR>
  readonly migrationSources?: ReadonlyArray<MigrationSource<Exclude<RegR, HostServices> | Scope.Scope>>
  readonly beforeServe?: Effect.Effect<void, BeforeE, BeforeR | HostServices>
}

export interface RuntimeStorageConfig {
  readonly kind: "sqlite" | "postgres"
  readonly sqlitePath?: string
  readonly databaseUrl?: Redacted.Redacted<string>
  readonly storagePrefix?: string
  readonly clusterPrefix?: string
  /** The largest row that the PostgreSQL client reads, in bytes. 16 MiB by default.
   * Motive refuses to save an event, an input, a result or a checkpoint above it.
   * Set the same value on every server. */
  readonly maxMessageSize?: number
}

export interface NodeServerOptions {
  /** Exact HTTP(S) origins for WebSocket upgrades. Defaults to the direct HTTP
   * origin of the request. Clients without an Origin header may always connect. */
  readonly allowedOrigins?: readonly string[]
  readonly host?: string
  readonly port?: number
  readonly rpcPath?: string
  readonly healthPath?: string
  readonly readyPath?: string
  readonly workbenchPath?: string
  readonly storage?: RuntimeStorageConfig
  /** The largest request that a client may send, in bytes. 4 MiB by default. A
   * larger one closes its connection with code 1009. Set the same value for
   * `connect` and for every gateway. */
  readonly maxRequestSize?: number
  readonly runnerHost?: string
  readonly runnerPort?: number
}

export interface DeploymentCapabilities {
  readonly target: TargetKind
  readonly storage: StorageKind
  readonly persistence: PersistenceGuarantee
  readonly wake: WakeGuarantee
  readonly sharedSqlClient: true
  readonly websockets: boolean
  readonly maxReplicas: number | "unbounded"
  readonly protectedResources: ReadonlyArray<string>
}

export const POSTGRES_18_MOUNT_PATH = "/var/lib/postgresql" as const
export const DEFAULT_POSTGRES_18_IMAGE = "postgres:18.4" as const
export const DEFAULT_RPC_PATH = "/rpc" as const
export const DEFAULT_HEALTH_PATH = "/healthz" as const
export const DEFAULT_READY_PATH = "/readyz" as const
export const DEFAULT_WORKBENCH_PATH = "/workbench" as const
export const DEFAULT_PORT = 3000 as const
/** 4 MiB. */
export const DEFAULT_MAX_REQUEST_SIZE = 2 ** 22
export const DEFAULT_STORAGE_PREFIX = "statechart" as const
