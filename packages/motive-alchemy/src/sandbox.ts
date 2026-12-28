import { createHash, scryptSync } from "node:crypto"
import type * as Daytona from "@alchemy.run/daytona"
import type * as E2B from "@alchemy.run/e2b"
import type * as Modal from "@alchemy.run/modal"
import { Action, RemovalPolicy, Stack } from "alchemy"
import * as Binding from "alchemy/Binding"
import { toFqn } from "alchemy/FQN"
import { CurrentNamespace } from "alchemy/Namespace"
import * as Output from "alchemy/Output"
import type { State } from "alchemy/State/State"
import { Data, Duration, Effect, Layer, Option } from "effect"
import { DEFAULT_PORT, type DeploymentCapabilities } from "./contracts.js"
import { Database, type DatabaseLayer, type ExternalPostgresLayer } from "./database.js"
import { serviceEntry } from "./internal/entryBootstrap.js"
import { manage } from "./internal/managed.js"
import { providerFailure } from "./internal/providerFailure.js"
import { nodeBundle } from "./internal/nodeBundle.js"
import { databaseValue, type Revision, sealEnv } from "./internal/secretStore.js"
import {
  asConfigError,
  captures,
  invalid,
  nonEmpty,
  runtimeEnv,
  validateHost,
} from "./internal/validateTarget.js"
import {
  type E2BVault,
  type ExternalSecretVault,
  readCredential,
  secretAddress,
  validVault,
} from "./internal/vault.js"
import type { NeonDatabaseLayer } from "./neon.js"
import { Host, type HostLayer, type HostShape } from "./platform.js"

export {
  externalVault,
  type ConnectSandbox,
  type E2BVault,
  type ExternalSecretVault,
  type SandboxConnection,
  type SandboxSecret,
  type VaultAdapter,
} from "./internal/vault.js"

const ephemeralId: unique symbol = Symbol.for("@radiantops/motive-alchemy/EphemeralSqlite")
export interface EphemeralSqliteLayer extends DatabaseLayer<never, never> {
  readonly [ephemeralId]: true
}
export function ephemeralSqlite(filename = "motive.sqlite"): EphemeralSqliteLayer {
  return Object.assign(Layer.succeed(Database, { _tag: "Sqlite", filename, ephemeral: true }), {
    [ephemeralId]: true as const,
  })
}

export type SandboxProviderKind = "e2b" | "daytona" | "modal"
export type SandboxDatabase = EphemeralSqliteLayer | ExternalPostgresLayer<object> | NeonDatabaseLayer
interface Options {
  readonly ttl: Duration.Input
  readonly port?: number
  /** E2B template ID, Daytona snapshot name or Modal base image. */
  readonly template?: string
}
export type SandboxTopology<D extends SandboxDatabase> = Options & {
  readonly database: D
  readonly replicas?: Extract<NoInfer<D>, EphemeralSqliteLayer> extends never ? number : 1
  readonly persistentVolume?: Extract<NoInfer<D>, EphemeralSqliteLayer> extends never ? string : never
}
export type E2BOptions<D extends SandboxDatabase> = SandboxTopology<D> & { readonly vault: E2BVault }
export type DaytonaOptions<D extends SandboxDatabase> = SandboxTopology<D> & {
  readonly vault: ExternalSecretVault
}
export type ModalOptions<D extends SandboxDatabase> = SandboxTopology<D>

interface HostOptions<R> extends Options {
  readonly database: DatabaseLayer<R>
  readonly replicas?: number
  readonly persistentVolume?: string
  readonly vault?: ExternalSecretVault
}

export function e2b<D extends SandboxDatabase>(
  options: E2BOptions<D>,
): HostLayer<E2B.Providers | Layer.Services<D>>
export function e2b<R>(options: HostOptions<R> & { readonly vault: E2BVault }) {
  return sandbox("e2b", options)
}

export function daytona<D extends SandboxDatabase>(
  options: DaytonaOptions<D>,
): HostLayer<Daytona.Providers | Layer.Services<D>>
export function daytona<R>(options: HostOptions<R> & { readonly vault: ExternalSecretVault }) {
  return sandbox("daytona", options)
}

export function modal<D extends SandboxDatabase>(
  options: ModalOptions<D>,
): HostLayer<Modal.Providers | Layer.Services<D>>
export function modal<R>(options: HostOptions<R>) {
  return sandbox("modal", options)
}

class SandboxStartError extends Data.TaggedError("SandboxStartError")<{
  readonly sandboxId: string
  readonly reason: "InvalidPid" | "LaunchFailed"
}> {
  override get message() {
    return this.reason === "InvalidPid"
      ? "Sandbox returned an invalid process ID"
      : "Sandbox startup failed"
  }
}

function revisionOf(stack: Stack["Service"], fqn: string, env: Readonly<Record<string, Revision>>) {
  const keys = Object.keys(env).sort()
  const salt = JSON.stringify(["@radiantops/motive-alchemy/sandbox-env/v1", stack.name, stack.stage, fqn])
  const values = keys.map((key) => {
    const value = env[key]!
    return typeof value === "string" ? Output.literal(value) : value
  })
  return Output.map(Output.all(...values), (resolved) =>
    scryptSync(JSON.stringify(keys.map((key, i) => [key, resolved[i]])), salt, 32).toString("hex"),
  )
}

function sandbox<R>(provider: SandboxProviderKind, options: HostOptions<R>) {
  const layer = Layer.effect(
    Host,
    Effect.gen(function* () {
      const database = yield* Database
      const { persistentVolume, template, vault, replicas = 1, port = DEFAULT_PORT } = options
      const target = `sandbox:${provider}` as const
      yield* validateHost(target, database, port, replicas)
      if (
        database._tag === "Sqlite"
          ? !database.ephemeral
          : database._tag !== "Postgres" || database.source === "fly"
      )
        return yield* invalid(
          target,
          "database",
          "Expected ephemeral SQLite, an external PostgreSQL URL or Neon",
        )
      if (database._tag === "Sqlite" && persistentVolume !== undefined)
        return yield* invalid(
          target,
          "persistentVolume",
          "SQLite is unsupported on sandbox persistent volumes",
        )
      if (
        persistentVolume !== undefined &&
        (!nonEmpty(persistentVolume) || !/^[a-zA-Z0-9_-]+$/.test(persistentVolume))
      )
        return yield* invalid(target, "persistentVolume", "Expected a volume name")
      const ttl = Duration.fromInput(options.ttl)
      if (Option.isNone(ttl) || !Duration.isFinite(ttl.value) || !Duration.isPositive(ttl.value))
        return yield* invalid(target, "ttl", "Expected a positive finite duration")
      const millis = Duration.toMillis(ttl.value)
      if (
        !Number.isFinite(millis) ||
        (provider === "modal" && Duration.isGreaterThan(ttl.value, Duration.hours(24)))
      )
        return yield* invalid(target, "ttl", "Duration exceeds the provider's maximum")
      if (template !== undefined && !nonEmpty(template))
        return yield* invalid(target, "template", "Expected a template name")
      if (provider !== "modal" && !validVault(vault, provider === "e2b"))
        return yield* invalid(target, "vault", "Expected an external sandbox secret vault")
      const providers = yield* Effect.context<E2B.Providers | Daytona.Providers | Modal.Providers>()
      const deploy: HostShape["deploy"] = (request) =>
        Effect.gen(function* () {
          const { id, main } = request
          const binding = database._tag === "Postgres" ? yield* database.connect(id) : undefined
          const protectedResources = [...(binding?.protectedResources ?? [])]
          const runtime = yield* runtimeEnv(
            port,
            request.rpcPath,
            database._tag === "Sqlite" ? database.filename : undefined,
          )
          const stack = yield* Stack
          const namespace = yield* CurrentNamespace
          const construct = yield* Effect.cached(
            Effect.gen(function* () {
              const host = yield* Binding.Host
              if (!host || !["E2B.Sandbox", "Daytona.Sandbox", "Modal.Sandbox"].includes(host.Type))
                return yield* Effect.die(new Error("Expected a sandbox host"))
              const built = yield* request.construct(host)
              const values = new Map<string, Output.Output<string, State>>(
                yield* captures(target, built.captures),
              )
              if (binding) values.set("DATABASE_URL", Output.map(binding.url, databaseValue))
              return { built, values }
            }),
          )
          const policy = RemovalPolicy.protect()
          const path = "/data"
          const slot = (i: number) => id + "Sandbox" + (i === 0 ? "" : String(i + 1))
          const runner = (i: number) => id.toLowerCase().replaceAll("_", "-") + "-sandbox-" + String(i + 1)
          const env = (type: "E2B.Sandbox" | "Daytona.Sandbox" | "Modal.Sandbox", i: number) =>
            Effect.gen(function* () {
              const { values } = yield* construct
              return {
                ...runtime,
                ...(yield* sealEnv(type, slot(i), values)),
                MOTIVE_RUNNER_HOST: runner(i),
              }
            })

          if (provider === "e2b") {
            const E2B = yield* Effect.promise(() => import("@alchemy.run/e2b"))
            if (!isE2BVault(vault)) return yield* Effect.die(new Error("Expected an E2B vault"))
            const bundle = yield* nodeBundle(main).pipe(Effect.orDie)
            // Template programs run at image build time, before mounts exist.
            const base =
              template === undefined
                ? yield* E2B.Template(id + "Template", { image: "node:26.15.1-trixie-slim" })
                : { templateId: template }
            const volume =
              persistentVolume === undefined
                ? undefined
                : yield* E2B.Volume(id + "Volume", { name: persistentVolume }).pipe(policy)
            if (volume) protectedResources.push(volume.LogicalId)
            for (let i = 0; i < replicas; i++) {
              const props = yield* Effect.cached(
                Effect.gen(function* () {
                  const variables = yield* env("E2B.Sandbox", i)
                  const motiveEnvRevision = revisionOf(stack, toFqn(namespace, slot(i)), variables)
                  const host = Output.map(motiveEnvRevision, (revision) => {
                    const generation = createHash("sha256")
                      .update(JSON.stringify([bundle.hash, revision, template, persistentVolume]))
                      .digest("hex")
                      .slice(0, 12)
                    return runner(i) + "-" + generation
                  })
                  return {
                    template: base,
                    timeout: millis,
                    autoResume: false,
                    memory: false,
                    network: { allowPublicTraffic: false },
                    metadata: { motiveProgram: bundle.hash, motiveEnvRevision },
                    env: { ...variables, MOTIVE_RUNNER_HOST: host },
                    ...(volume && { mounts: [{ volume, path }] }),
                  }
                }),
              )
              const box = yield* E2B.Sandbox(slot(i), props)
              const owner = yield* manage(box, { vault })
              const start = Action(
                "Motive.E2B.Start",
                ({ sandboxId }: { sandboxId: string; hash: string; envRevision: string }) =>
                  Effect.gen(function* () {
                    // The stock binding mints an E2B.ApiKey. Connect with credentials
                    // obtained outside Alchemy only after the sandbox owns its mounts.
                    const apiKey = yield* readCredential(
                      vault,
                      secretAddress(owner, "e2b", sandboxId, "apiKey"),
                    )
                    const trafficAccessToken = yield* readCredential(
                      vault,
                      secretAddress(owner, "e2b", sandboxId, "trafficAccessToken"),
                    )
                    const client = yield* vault.connect({ sandboxId, apiKey, trafficAccessToken })
                    const dir = "/tmp/motive-" + bundle.hash
                    if (!(yield* client.files.exists(dir))) yield* client.files.makeDir(dir)
                    for (const file of bundle.files)
                      yield* client.files.write(dir + "/" + file.path, file.content)
                    const server = yield* client.start(["node", dir + "/server.mjs"], { tag: "motive" })
                    return { sandboxId, pid: server.pid }
                  }).pipe(
                    Effect.scoped,
                    Effect.catchCause((cause) =>
                      providerFailure(new SandboxStartError({ sandboxId, reason: "LaunchFailed" }), cause),
                    ),
                    Effect.filterOrFail(
                      ({ pid }) => Number.isSafeInteger(pid) && pid > 0,
                      () => new SandboxStartError({ sandboxId, reason: "InvalidPid" }),
                    ),
                  ),
              )
              yield* start(slot(i) + "Start", {
                sandboxId: box.sandboxId,
                hash: bundle.hash,
                envRevision: (yield* props).metadata.motiveEnvRevision,
              })
            }
          } else if (provider === "daytona") {
            const Daytona = yield* Effect.promise(() => import("@alchemy.run/daytona"))
            const entry = yield* serviceEntry(main)
            const volume =
              persistentVolume === undefined
                ? undefined
                : yield* Daytona.Volume(id + "Volume", { name: persistentVolume }).pipe(policy)
            if (volume) protectedResources.push(volume.LogicalId)
            for (let i = 0; i < replicas; i++) {
              const box = yield* Daytona.Sandbox(
                slot(i),
                Effect.map(env("Daytona.Sandbox", i), (env) => ({
                  main: entry.path,
                  port,
                  env,
                  public: false,
                  ttl: Math.ceil(millis / 60_000) * 60_000,
                  ...(template === undefined ? {} : { snapshot: { name: template } }),
                  ...(volume && { mounts: [{ volume, path }] }),
                })),
              )
              yield* manage(box, { ...(vault && { vault }) })
            }
          } else {
            const Modal = yield* Effect.promise(() => import("@alchemy.run/modal"))
            const entry = yield* serviceEntry(main)
            const app = yield* Modal.App(id + "App", {})
            const volume =
              persistentVolume === undefined
                ? undefined
                : yield* Modal.Volume(id + "Volume", { name: persistentVolume }).pipe(policy)
            if (volume) protectedResources.push(volume.LogicalId)
            for (let i = 0; i < replicas; i++) {
              const box = yield* Modal.Sandbox(
                slot(i),
                Effect.map(env("Modal.Sandbox", i), (env) => ({
                  main: entry.path,
                  port,
                  app,
                  env,
                  ...(template === undefined ? {} : { image: template }),
                  ...(volume && { mounts: [{ volume, path }] }),
                })),
              )
              yield* manage(box, { timeoutSeconds: Math.ceil(millis / 1000) })
            }
          }

          const { built } = yield* construct
          return {
            ...built,
            // The service is reachable inside the sandbox. Private preview URLs
            // and credentials belong to the external vault, never public outputs.
            url: Output.literal("http://127.0.0.1:" + String(port)),
            capabilities: {
              target,
              storage:
                database._tag === "Sqlite"
                  ? "sqlite"
                  : database._tag === "Postgres" && database.source === "neon"
                    ? "neon"
                    : "postgres",
              persistence: binding
                ? "managed-postgres"
                : provider === "e2b"
                  ? "paused-sandbox"
                  : "ephemeral-sandbox",
              wake: "bounded-ttl",
              sharedSqlClient: true,
              websockets: true,
              maxReplicas: database._tag === "Sqlite" ? 1 : "unbounded",
              protectedResources,
            } satisfies DeploymentCapabilities,
          }
        }).pipe(Effect.provideContext(providers))
      return Host.of({ deploy })
    }).pipe(Effect.mapError(asConfigError)),
  )
  return layer.pipe(Layer.provide(options.database))
}

function isE2BVault(value: unknown): value is E2BVault {
  return validVault(value, true)
}
