import * as Fly from "@alchemy.run/fly"
import { RemovalPolicy } from "alchemy"
import * as Binding from "alchemy/Binding"
import type { InputProps } from "alchemy/Input"
import * as Output from "alchemy/Output"
import type { ProviderCollectionShape } from "alchemy/Provider"
import type { State } from "alchemy/State/State"
import { Effect, Layer, Redacted } from "effect"
import { DEFAULT_PORT, type DeploymentCapabilities } from "./contracts.js"
import { Database, type PostgresDatabaseLayer } from "./database.js"
import { postgresLayer, type PostgresHostLayer } from "./internal/database.js"
import { serviceEntry } from "./internal/entryBootstrap.js"
import { directConnection } from "./internal/sanitizeProvider.js"
import { databaseValue, flySecret, protect } from "./internal/secretStore.js"
import {
  asConfigError,
  captures,
  invalid,
  nonEmpty,
  runtimeEnv,
  validateAllowedOrigins,
  validateHost,
} from "./internal/validateTarget.js"
import { Host, type HostShape } from "./platform.js"

export interface FlyPostgresOptions {
  readonly appName?: string
  readonly region?: string
  readonly volumeSizeGb?: number
  readonly pgMajorVersion?: 18
  readonly protect?: boolean
}

export interface FlyServiceOptions {
  readonly appName?: string
  readonly region?: string
  readonly replicas?: number
  readonly port?: number
  readonly image?: string
  readonly allowedOrigins?: readonly string[]
}

function appNameValid(name: string) {
  return nonEmpty(name) && /^[a-z][a-z0-9-]{0,29}$/.test(name) && !name.endsWith("-")
}

const flyId: unique symbol = Symbol.for("@radiantops/motive-alchemy/FlyPostgres")
// The exact service implemented by Fly.Providers. Naming it through Alchemy
// keeps the vendor's private GraphQL builder out of consumers' declarations.
type FlyProviders = ProviderCollectionShape<"Fly">
export interface FlyPostgresLayer extends PostgresDatabaseLayer<FlyProviders> {
  readonly [flyId]: true
}

export function postgres(options: FlyPostgresOptions = {}): FlyPostgresLayer {
  const layer = postgresLayer(
    Effect.gen(function* () {
      const { appName: name, region, volumeSizeGb = 10, pgMajorVersion = 18, protect = true } = options
      if (name !== undefined && !appNameValid(name))
        return yield* invalid("fly", "appName", "Expected a database app name")
      if (region !== undefined && !nonEmpty(region))
        return yield* invalid("fly", "region", "Expected a Fly region")
      if (!Number.isSafeInteger(volumeSizeGb) || volumeSizeGb <= 0)
        return yield* invalid("fly", "volumeSizeGb", "Expected a positive integer")
      if (pgMajorVersion !== 18) return yield* invalid("fly", "pgMajorVersion", "Expected PostgreSQL 18")
      const providers = yield* Effect.context<Fly.Providers>()
      return Database.of({
        _tag: "Postgres",
        source: "fly",
        connect: (id, host) =>
          Effect.gen(function* () {
            if (!host || name === host.appName)
              return yield* Effect.fail(
                asConfigError(invalid("fly", "appName", "Expected a distinct database app name")),
              )
            const db = yield* Fly.Postgres(id + "Postgres", {
              ...(name === undefined ? {} : { name }),
              region: region ?? host.region,
              volumeSizeGb,
              pgMajorVersion,
            }).pipe(RemovalPolicy.protect(protect))
            const url = yield* directConnection<Fly.Postgres>(db, Output.of(db), (attrs) => ({
              name: attrs.name,
              ...(attrs.orgSlug === undefined ? {} : { orgSlug: attrs.orgSlug }),
            }))
            return { url, protectedResources: protect ? [db.LogicalId] : [] }
          }).pipe(Effect.provideContext(providers)),
      })
    }).pipe(Effect.mapError(asConfigError)),
  )
  return Object.assign(layer, { [flyId]: true as const })
}

export function service(options: FlyServiceOptions = {}): PostgresHostLayer<FlyProviders> {
  return Layer.effect(
    Host,
    Effect.gen(function* () {
      const database = yield* Database
      const { region = "iad", replicas = 1, port = DEFAULT_PORT, image } = options
      yield* validateHost("fly", database, port, replicas)
      const explicitOrigins =
        options.allowedOrigins !== undefined
          ? yield* validateAllowedOrigins("fly", options.allowedOrigins)
          : undefined
      if (database._tag !== "Postgres")
        return yield* invalid("fly", "database", "Fly requires managed or external PostgreSQL")
      if (!nonEmpty(region)) return yield* invalid("fly", "region", "Expected a Fly region")
      if (image !== undefined && !nonEmpty(image))
        return yield* invalid("fly", "image", "Expected a Node base image")
      const providers = yield* Effect.context<Fly.Providers>()
      const deploy: HostShape["deploy"] = (request) =>
        Effect.gen(function* () {
          const { id, main } = request
          const appName = options.appName ?? id.toLowerCase().replaceAll("_", "-")
          if (!appNameValid(appName))
            return yield* Effect.fail(asConfigError(invalid("fly", "appName", "Expected a Fly app name")))
          const runtime = yield* runtimeEnv(
            port,
            request.rpcPath,
            undefined,
            explicitOrigins,
            "https://" + appName + ".fly.dev",
          )
          const db = yield* database.connect(id, { appName, region })
          const app = yield* Fly.App(id + "App", { name: appName })
          yield* Fly.IpAssignment(id + "Address", { app, type: "shared_v4" })
          const serviceId = id + "Service"
          const entry = yield* serviceEntry(main, { type: "Fly.OIDC", id: serviceId })

          // Alchemy may inspect effectful props again during onCreate. The real
          // Fly.Service must remain Self for all application binding policies.
          const construct = yield* Effect.cached(
            Effect.gen(function* () {
              const host = yield* Binding.Host
              if (host?.Type !== Fly.Service.Type)
                return yield* Effect.die(new Error("Expected Fly.Service"))
              const built = yield* request.construct(host)
              const values = new Map<string, Output.Output<string, State>>(
                yield* captures("fly", built.captures),
              )
              values.set("DATABASE_URL", Output.map(db.url, databaseValue))
              const versions = []
              for (const name of [...values.keys()].sort()) {
                const slot = id + "Secret_" + name
                const value = yield* protect(flySecret, slot, values.get(name)!, (raw) => {
                  if (typeof raw !== "string") throw new Error("Unresolved Fly secret")
                  return raw
                })
                const secret = yield* Fly.Secret(slot, { app, name, value })
                const revision = Output.isOutput(value) ? value : Output.literal(value)
                versions.push(
                  Output.map(
                    Output.all(secret.version, revision),
                    ([version, marker]) =>
                      name + "=" + String(version ?? "") + "/" + Redacted.value(marker),
                  ),
                )
              }
              const props: InputProps<Fly.ServiceProps> = {
                app,
                region,
                count: replicas,
                port,
                main: entry.path,
                ...(image === undefined ? {} : { image }),
                env: {
                  ...runtime,
                  MOTIVE_SECRETS_VERSION: Output.map(Output.all(...versions), (values) => values.join(",")),
                },
                services: [
                  {
                    protocol: "tcp",
                    internalPort: port,
                    autostart: true,
                    autostop: "off",
                    minMachinesRunning: replicas,
                    ports: [
                      { port: 443, handlers: ["tls", "http"] },
                      { port: 80, handlers: ["http"], forceHttps: true },
                    ],
                    checks: [
                      {
                        type: "http",
                        path: "/readyz",
                        method: "GET",
                        interval: "10s",
                        timeout: "2s",
                        gracePeriod: "30s",
                      },
                    ],
                  },
                ],
              }
              return { built, props }
            }),
          )
          const service = yield* Fly.Service(
            serviceId,
            Effect.map(construct, (row) => row.props),
          )
          const { built } = yield* construct
          return {
            ...built,
            url: Output.map(service.appName, (name) => "https://" + name + ".fly.dev"),
            capabilities: {
              target: "fly",
              storage: database.source === "neon" ? "neon" : "postgres",
              persistence: "managed-postgres",
              wake: "always-running",
              sharedSqlClient: true,
              websockets: true,
              maxReplicas: "unbounded",
              protectedResources: db.protectedResources,
            } satisfies DeploymentCapabilities,
          }
        }).pipe(Effect.provideContext(providers))
      return Host.of({ deploy })
    }).pipe(Effect.mapError(asConfigError)),
  )
}
