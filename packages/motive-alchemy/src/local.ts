import type { Provider } from "alchemy"
import * as Binding from "alchemy/Binding"
import * as Command from "alchemy/Command"
import * as Output from "alchemy/Output"
import type { State } from "alchemy/State/State"
import { Effect, Layer } from "effect"
import { DEFAULT_PORT, type DeploymentCapabilities } from "./contracts.js"
import { Database } from "./database.js"
import { serviceEntry } from "./internal/entryBootstrap.js"
import { manage } from "./internal/managed.js"
import { databaseValue, sealEnv } from "./internal/secretStore.js"
import {
  asConfigError,
  invalid,
  nonEmpty,
  validateAllowedOrigins,
  validateHost,
  runtimeEnv,
  captures,
} from "./internal/validateTarget.js"
import { Host, type HostLayer, type HostShape } from "./platform.js"

export interface LocalHostOptions {
  readonly port?: number
  readonly replicas?: 1
  readonly cwd?: string
  readonly command?: string
  readonly allowedOrigins?: readonly string[]
}

export function host(options: LocalHostOptions = {}): HostLayer<Database | Provider<Command.Dev>> {
  return Layer.effect(
    Host,
    Effect.gen(function* () {
      const database = yield* Database
      const { port = DEFAULT_PORT, replicas = 1, cwd, command } = options
      yield* validateHost("local", database, port, replicas)
      const allowedOrigins =
        options.allowedOrigins !== undefined
          ? yield* validateAllowedOrigins("local", options.allowedOrigins)
          : undefined
      if (replicas !== 1) return yield* invalid("local", "replicas", "Local runs one development process")
      if (database._tag !== "Sqlite" && (database._tag !== "Postgres" || database.source === "fly"))
        return yield* invalid("local", "database", "Expected SQLite, an external PostgreSQL URL or Neon")
      if (command !== undefined && !nonEmpty(command))
        return yield* invalid("local", "command", "Expected a command")
      if (cwd !== undefined && !nonEmpty(cwd))
        return yield* invalid("local", "cwd", "Expected a working directory")

      const providers = yield* Effect.context<Provider<Command.Dev>>()
      const deploy: HostShape["deploy"] = (request) =>
        Effect.gen(function* () {
          const { id, main, rpcPath } = request
          const file = database._tag === "Sqlite" ? database.filename : undefined
          const binding = database._tag === "Postgres" ? yield* database.connect(id) : undefined
          const runtime = yield* runtimeEnv(port, rpcPath, file, allowedOrigins)
          const path = command === undefined ? (yield* serviceEntry(main)).path : ""
          const slot = id + "App"
          const construct = yield* Effect.cached(
            Effect.gen(function* () {
              const host = yield* Binding.Host
              if (host?.Type !== Command.Dev.Type)
                return yield* Effect.die(new Error("Expected Command.Dev"))
              const built = yield* request.construct(host)
              const values = new Map<string, Output.Output<string, State>>(
                yield* captures("local", built.captures),
              )
              if (binding) values.set("DATABASE_URL", Output.map(binding.url, databaseValue))
              const env = yield* sealEnv(Command.Dev.Type, slot, values)
              return {
                built,
                props: {
                  ...(cwd === undefined ? {} : { cwd }),
                  command: command ?? "node '" + path.replaceAll("'", "'\\''") + "'",
                  shell: command === undefined,
                  env: { ...env, ...runtime, HOST: "127.0.0.1" },
                  port,
                },
              }
            }),
          )
          const dev = yield* Command.Dev(
            slot,
            Effect.map(construct, (row) => row.props),
          )
          yield* manage(dev)
          const { built } = yield* construct
          return {
            ...built,
            url: Output.literal("http://127.0.0.1:" + String(port)),
            capabilities: {
              target: "local",
              storage:
                database._tag === "Sqlite" ? "sqlite" : database.source === "neon" ? "neon" : "postgres",
              persistence: binding ? "managed-postgres" : "persistent-volume",
              wake: "dev-process",
              sharedSqlClient: true,
              websockets: true,
              maxReplicas: 1,
              protectedResources: binding?.protectedResources ?? [],
            } satisfies DeploymentCapabilities,
          }
        }).pipe(Effect.provideContext(providers))
      return Host.of({ deploy })
    }).pipe(Effect.mapError(asConfigError)),
  )
}
