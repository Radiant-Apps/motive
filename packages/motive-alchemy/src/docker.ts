import * as Docker from "@alchemy.run/docker"
import { RemovalPolicy } from "alchemy"
import * as Binding from "alchemy/Binding"
import * as Output from "alchemy/Output"
import { Config, Effect, Layer, Redacted } from "effect"
import {
  DEFAULT_PORT,
  DEFAULT_POSTGRES_18_IMAGE,
  POSTGRES_18_MOUNT_PATH,
  PostgresVolumeMountError,
  type DeploymentCapabilities,
} from "./contracts.js"
import { Database, type MultiWriterDatabase, type PostgresDatabaseLayer } from "./database.js"
import { postgresLayer, type PostgresHostLayer, type SecretSource } from "./internal/database.js"
import { dockerSecret } from "./internal/dockerSecret.js"
import { serviceEntry } from "./internal/entryBootstrap.js"
import { databaseValue } from "./internal/secretStore.js"
import {
  asConfigError,
  captures,
  invalid,
  nonEmpty,
  readyCommand,
  runtimeEnv,
  sqliteFile,
  validPort,
  validateAllowedOrigins,
  validateHost,
} from "./internal/validateTarget.js"
import { Host, type HostLayer, type HostShape } from "./platform.js"

export interface DockerPostgresOptions {
  readonly volume: string
  readonly image?: "postgres:18.4"
  readonly database?: string
  readonly user?: string
  readonly port?: number
  readonly protect?: boolean
  readonly mountPath?: string
  /** Defaults to POSTGRES_PASSWORD. Keep it stable across volume reuse. */
  readonly password?: Config.Config<Redacted.Redacted<string>> | Redacted.Redacted<string>
}

export interface DockerHostOptions {
  readonly replicas?: number
  readonly port?: number
  readonly image?: string
  readonly dockerfile?: string
  readonly context?: string
  readonly network?: string
  readonly allowedOrigins?: readonly string[]
}

const dockerId: unique symbol = Symbol.for("@radiantops/motive-alchemy/DockerPostgres")
export interface DockerPostgresLayer extends PostgresDatabaseLayer {
  readonly [dockerId]: true
}

const validVolume = (value: string) => nonEmpty(value) && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value)

export function postgres(options: DockerPostgresOptions): DockerPostgresLayer {
  const layer = postgresLayer(
    Effect.gen(function* () {
      const {
        image = DEFAULT_POSTGRES_18_IMAGE,
        volume,
        mountPath = POSTGRES_18_MOUNT_PATH,
        database = "motive",
        user = "motive",
        port = 5432,
        protect = true,
      } = options
      const major = typeof image === "string" ? /:(\d+)(?=\.|-|@|$)/.exec(image)?.[1] : undefined
      if (Number(major) >= 18 && mountPath !== POSTGRES_18_MOUNT_PATH)
        return yield* new PostgresVolumeMountError({
          image,
          mountPath,
          expectedMountPath: POSTGRES_18_MOUNT_PATH,
        })
      if (image !== DEFAULT_POSTGRES_18_IMAGE)
        return yield* invalid("docker", "image", "Expected PostgreSQL 18.4")
      if (!validVolume(volume)) return yield* invalid("docker", "volume", "Expected a named Docker volume")
      if (!nonEmpty(user) || !nonEmpty(database))
        return yield* invalid("docker", "database", "Expected a database name and user")
      if (!validPort(port)) return yield* invalid("docker", "port", "Expected a TCP port")
      const source = options.password ?? Config.Redacted("POSTGRES_PASSWORD")
      const password = Config.isConfig(source)
        ? yield* source.pipe(
            Effect.mapError(() => invalid("docker", "password", "Missing PostgreSQL password")),
          )
        : source
      if (
        !Redacted.isRedacted(password) ||
        !nonEmpty(Redacted.value(password)) ||
        /[\r\n]/.test(Redacted.value(password))
      )
        return yield* invalid("docker", "password", "Expected a non-empty, redacted single-line password")
      return Database.of({
        _tag: "DockerPostgres",
        image,
        volume,
        mountPath,
        database,
        user,
        port,
        protect,
        password,
      })
    }).pipe(Effect.mapError(asConfigError)),
  )
  return Object.assign(layer, { [dockerId]: true as const })
}

export function host(
  options?: DockerHostOptions & { readonly replicas?: 1 },
): HostLayer<Database | Docker.Providers>
export function host(options: DockerHostOptions): PostgresHostLayer<Docker.Providers>
export function host(
  options: DockerHostOptions = {},
): HostLayer<Database | MultiWriterDatabase | Docker.Providers> {
  return Layer.effect(
    Host,
    Effect.gen(function* () {
      const storage = yield* Database
      const { port = DEFAULT_PORT, replicas = 1 } = options
      yield* validateHost("docker", storage, port, replicas)
      const allowedOrigins =
        options.allowedOrigins !== undefined
          ? yield* validateAllowedOrigins("docker", options.allowedOrigins)
          : undefined
      if (storage._tag === "Rds" || (storage._tag === "Postgres" && storage.source === "fly"))
        return yield* invalid(
          "docker",
          "database",
          "Expected SQLite, Docker PostgreSQL, an external PostgreSQL URL or Neon",
        )
      for (const key of ["dockerfile", "image", "context", "network"] as const) {
        const value = options[key]
        if (value !== undefined && !nonEmpty(value))
          return yield* invalid("docker", key, "Expected a non-empty string")
      }
      if (storage._tag === "Sqlite" && storage.volume !== undefined && !validVolume(storage.volume))
        return yield* invalid("docker", "volume", "Expected a named Docker volume")
      const external = options.image !== undefined || options.dockerfile !== undefined
      const program = external ? "/opt/motive/server.mjs" : "/app/server.mjs"
      const file =
        storage._tag === "Sqlite" ? yield* sqliteFile("docker", storage.filename, program) : undefined
      const providers = yield* Effect.context<Docker.Providers>()
      const deploy: HostShape["deploy"] = (request) =>
        Effect.gen(function* () {
          const { id } = request
          const runtime = yield* runtimeEnv(port, request.rpcPath, file?.path, allowedOrigins)
          const entry = yield* serviceEntry(request.main)
          const network = yield* Docker.Network(
            id + "Network",
            options.network ? { name: options.network } : {},
          )
          const volumes: Array<{
            hostPath: string | Output.Output<string, never>
            containerPath: string
            readOnly?: boolean
          }> = []
          const protectedResources: string[] = []
          let url: SecretSource | undefined
          if (storage._tag === "Sqlite" && file) {
            const volume = yield* Docker.Volume(
              id + "SqliteVolume",
              storage.volume ? { name: storage.volume } : {},
            ).pipe(RemovalPolicy.protect(storage.protect !== false))
            if (storage.protect !== false) protectedResources.push(volume.LogicalId)
            volumes.push({ hostPath: volume.name, containerPath: file.directory })
          } else if (storage._tag === "DockerPostgres") {
            const volume = yield* Docker.Volume(id + "PgVolume", { name: storage.volume }).pipe(
              RemovalPolicy.protect(storage.protect),
            )
            if (storage.protect) protectedResources.push(volume.LogicalId)
            const credential = yield* dockerSecret(
              id + "PostgresPassword",
              "postgres_password",
              Output.literal(Redacted.value(storage.password)),
            )
            const database = yield* Docker.Container(id + "Postgres", {
              image: storage.image,
              start: true,
              labels: { "motive.password.version": credential.version },
              networks: [{ name: network.name }],
              volumes: [{ hostPath: volume.name, containerPath: storage.mountPath }, credential.mount],
              environment: {
                POSTGRES_DB: storage.database,
                POSTGRES_USER: storage.user,
                POSTGRES_PASSWORD_FILE: credential.mount.containerPath,
              },
              command: ["postgres", "-p", String(storage.port)],
              restart: "unless-stopped",
              healthcheck: {
                cmd: [
                  "CMD",
                  "pg_isready",
                  "-h",
                  "127.0.0.1",
                  "-U",
                  storage.user,
                  "-d",
                  storage.database,
                  "-p",
                  String(storage.port),
                ],
                interval: "5 seconds",
                timeout: "3 seconds",
                retries: 12,
              },
            })
            url = Output.map(database.name, (host) => {
              const value = new URL("postgresql://" + host + ":" + String(storage.port))
              value.username = encodeURIComponent(storage.user)
              value.password = encodeURIComponent(Redacted.value(storage.password))
              value.pathname = "/" + encodeURIComponent(storage.database)
              return Redacted.make(value.href)
            })
          } else if (storage._tag === "Postgres") {
            const db = yield* storage.connect(id)
            url = db.url
            protectedResources.push(...db.protectedResources)
          }
          const labels: Record<string, Output.Output<string, never>> = {}
          if (url) {
            const file = yield* dockerSecret(
              id + "DatabaseUrl",
              "database_url",
              Output.map(url, databaseValue),
            )
            volumes.push(file.mount)
            runtime.DATABASE_URL_FILE = file.mount.containerPath
            labels["motive.database.version"] = file.version
          }

          const image =
            options.dockerfile === undefined && options.image !== undefined
              ? options.image
              : yield* Docker.Image(id + "Image", {
                  ...(options.image === undefined ? {} : { name: options.image }),
                  build:
                    options.dockerfile === undefined
                      ? { context: entry.context, dockerfile: "Dockerfile" }
                      : { context: options.context ?? ".", dockerfile: options.dockerfile },
                  skipPush: true,
                })
          if (external) volumes.push({ hostPath: entry.path, containerPath: program, readOnly: true })

          // All replicas use the first real container's construction and one
          // write per secret file. The runner identity alone is replica-local.
          const construct = yield* Effect.cached(
            Effect.gen(function* () {
              const host = yield* Binding.Host
              if (host?.Type !== Docker.Container.Type)
                return yield* Effect.die(new Error("Expected Docker.Container"))
              const built = yield* request.construct(host)
              const values = yield* captures("docker", built.captures)
              if (values.size > 0) {
                const keys = [...values.keys()].sort()
                const payload = Output.map(Output.all(...keys.map((key) => values.get(key)!)), (resolved) =>
                  JSON.stringify(Object.fromEntries(keys.map((key, index) => [key, resolved[index]]))),
                )
                const file = yield* dockerSecret(id + "AppSecrets", "env.json", payload).pipe(Effect.orDie)
                volumes.push(file.mount)
                runtime.MOTIVE_SECRETS_FILE = file.mount.containerPath
                labels["motive.environment.version"] = file.version
              }
              return built
            }),
          )
          for (let i = 0; i < replicas; i++) {
            const hostname = id.toLowerCase().replaceAll("_", "-") + "-app-" + String(i + 1)
            yield* Docker.Container(
              id + "App" + (i === 0 ? "" : String(i + 1)),
              Effect.map(construct, () => ({
                image,
                start: true,
                hostname,
                labels,
                command: ["node", program],
                environment: { ...runtime, MOTIVE_RUNNER_HOST: hostname },
                volumes,
                networks: [{ name: network.name }],
                // Without a host address Docker listens on every interface, usually past
                // the host firewall. An empty host port asks Docker for a free one.
                ports: [{ internal: port, external: "127.0.0.1:" + (i === 0 ? String(port) : "") }],
                restart: "unless-stopped" as const,
                init: true,
                healthcheck: {
                  cmd: readyCommand,
                  interval: "5 seconds" as const,
                  timeout: "3 seconds" as const,
                  startPeriod: "30 seconds" as const,
                  retries: 6,
                },
              })),
            )
          }
          return {
            ...(yield* construct),
            url: Output.literal("http://127.0.0.1:" + String(port)),
            capabilities: {
              target: "docker",
              storage:
                storage._tag === "Sqlite"
                  ? "sqlite"
                  : storage._tag === "Postgres" && storage.source === "neon"
                    ? "neon"
                    : "postgres",
              persistence: storage._tag === "Postgres" ? "managed-postgres" : "persistent-volume",
              wake: "always-running",
              sharedSqlClient: true,
              websockets: true,
              maxReplicas: storage._tag === "Sqlite" ? 1 : "unbounded",
              protectedResources,
            } satisfies DeploymentCapabilities,
          }
        }).pipe(Effect.provideContext(providers))
      return Host.of({ deploy })
    }).pipe(Effect.mapError(asConfigError)),
  )
}
