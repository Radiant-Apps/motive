import { posix } from "node:path"
import { POLICY_KEY } from "alchemy/CapabilityGraph"
import * as Output from "alchemy/Output"
import { packEnvValue } from "alchemy/RuntimeContext"
import { StackContext } from "alchemy/StackContext"
import { Config, ConfigProvider, Effect, Option } from "effect"
import {
  type AlchemyConfigError,
  InvalidDeploymentConfigError,
  UnsupportedReplicaTopologyError,
  type TargetKind,
} from "../contracts.js"
import type { DatabaseShape } from "../database.js"
import {
  allowedOriginsMessage,
  isAllowedOrigin,
  isSize,
  parseAllowedOriginsEnv,
  sizeRange,
} from "./limits.js"
import type { Captured } from "./platformRuntime.js"

// Alchemy.Stack accepts ConfigError. Preserve the domain error for unwrapConfigError,
// including when a composed target (such as Neon) already wrapped it.
export function asConfigError(error: AlchemyConfigError | Config.ConfigError): Config.ConfigError {
  return error instanceof Config.ConfigError
    ? error
    : new Config.ConfigError(new ConfigProvider.SourceError({ message: error.message, cause: error }))
}

export const invalid = (target: TargetKind | "postgres", field: string, reason: string) =>
  new InvalidDeploymentConfigError({ target, field, reason })

export function nonEmpty(value: string): boolean {
  return typeof value === "string" && value.length > 0 && value.trim() === value && !value.includes("\0")
}

export function identifier(value: string): boolean {
  return nonEmpty(value) && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)
}

export function validPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65535
}

export function validId(id: string): boolean {
  return nonEmpty(id) && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)
}

/** Endpoints in a summary are public. Never carry credentials or query parameters through them. */
export function publicOrigin(value: string): string | undefined {
  if (!nonEmpty(value) || !URL.canParse(value) || !/^https?:\/\//i.test(value)) return
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return
  return url.origin
}

export function validateAllowedOrigins(
  target: TargetKind | "servers",
  origins: unknown,
  field = "allowedOrigins",
): Effect.Effect<readonly string[], InvalidDeploymentConfigError> {
  if (!Array.isArray(origins) || origins.some((origin) => !isAllowedOrigin(origin)))
    return Effect.fail(new InvalidDeploymentConfigError({ target, field, reason: allowedOriginsMessage }))
  return Effect.succeed(origins)
}

const system = /^\/(?:bin|boot|dev|etc|lib(?:32|64|x32)?|proc|sbin|sys|usr|(?:var\/)?run\/secrets)(?:\/|$)/

/** Never mount over the filesystem root or let a relative path escape its volume. */
export function sqliteFile(target: TargetKind, filename: string, program: string) {
  const path = posix.resolve("/data", filename)
  const directory = posix.dirname(path)
  if (
    directory === "/" ||
    filename.endsWith("/") ||
    filename.endsWith("/.") ||
    filename.split("/").includes("..")
  )
    return Effect.fail(invalid(target, "storage.filename", "expected a file inside a volume directory"))
  // Docker fills a new volume from the image, so it would also hide the program of every later image.
  if (
    system.test(directory) ||
    directory === program ||
    directory.startsWith(program + "/") ||
    [program, "/run/secrets/", "/var/run/secrets/"].some((path) => path.startsWith(directory + "/"))
  )
    return Effect.fail(
      invalid(
        target,
        "storage.filename",
        "A volume at " +
          directory +
          " would hide files that the server needs. Give the database a directory of its own, such as /data",
      ),
    )
  return Effect.succeed({ path, directory })
}

export const readyCommand = [
  "CMD",
  "node",
  "-e",
  "fetch('http://127.0.0.1:' + process.env.PORT + (process.env.MOTIVE_READY_PATH || '/readyz')).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))",
]

export function validateHost(target: TargetKind, database: DatabaseShape, port: number, replicas: number) {
  return Effect.gen(function* () {
    if (!validPort(port)) return yield* invalid(target, "port", "Expected an integer from 1 to 65535")
    if (!Number.isSafeInteger(replicas) || replicas < 1)
      return yield* invalid(target, "replicas", "Expected a positive integer")
    if (database._tag === "Sqlite") {
      if (replicas > 1)
        return yield* new UnsupportedReplicaTopologyError({
          target,
          storage: "sqlite",
          replicas,
          reason: "SQLite requires a single writer",
        })
      if (!nonEmpty(database.filename) || database.filename === ":memory:")
        return yield* invalid(target, "filename", "Expected a SQLite file path")
    }
  })
}

/** What the deployer has set for the servers. A wrong value stops the deployment. */
const tuning = (name: string) =>
  Effect.gen(function* () {
    const bytes = Option.getOrUndefined(yield* Config.option(Config.Int(name)))
    if (bytes === undefined) return {}
    if (!isSize(bytes))
      return yield* Effect.fail(
        asConfigError(
          new InvalidDeploymentConfigError({ target: "servers", field: name, reason: sizeRange }),
        ),
      )
    return { [name]: String(bytes) }
  })

export function runtimeEnv(
  port: number,
  rpcPath: string,
  sqlite?: string,
  allowedOrigins?: readonly string[],
) {
  return Effect.gen(function* () {
    const stack = yield* StackContext
    const envOrigins = Option.getOrUndefined(yield* Config.option(Config.String("MOTIVE_ALLOWED_ORIGINS")))
    let originsEnv: { readonly MOTIVE_ALLOWED_ORIGINS?: string } = {}
    if (allowedOrigins !== undefined) {
      originsEnv = { MOTIVE_ALLOWED_ORIGINS: allowedOrigins.join(",") }
    } else if (envOrigins !== undefined) {
      const parsed = parseAllowedOriginsEnv(envOrigins)
      if (parsed === undefined)
        return yield* Effect.fail(
          asConfigError(
            new InvalidDeploymentConfigError({
              target: "servers",
              field: "MOTIVE_ALLOWED_ORIGINS",
              reason: allowedOriginsMessage,
            }),
          ),
        )
      originsEnv = { MOTIVE_ALLOWED_ORIGINS: parsed.join(",") }
    }
    const env: Record<string, string> = {
      PORT: String(port),
      ALCHEMY_STACK_NAME: stack.name,
      ALCHEMY_STAGE: stack.stage,
      MOTIVE_RPC_PATH: rpcPath,
      ...originsEnv,
      ...(yield* tuning("MOTIVE_MAX_REQUEST_SIZE")),
      ...(sqlite === undefined
        ? { MOTIVE_STORAGE_KIND: "postgres", ...(yield* tuning("MOTIVE_POSTGRES_MAX_MESSAGE_SIZE")) }
        : { MOTIVE_STORAGE_KIND: "sqlite", MOTIVE_SQLITE_PATH: sqlite }),
    }
    return env
  })
}

export function validateCapture(target: TargetKind, key: string) {
  return !identifier(key) ||
    key === "__proto__" ||
    /^(?:AWS_|ALCHEMY_|MOTIVE_|LD_|NODE_|FLY_|DATABASE_URL(?:_FILE)?$|POSTGRES_PASSWORD(?:_FILE)?$|HOST(?:NAME)?$|PORT$)/.test(
      key,
    )
    ? Effect.die(asConfigError(invalid(target, "env", "Reserved or invalid capture name: " + key)))
    : Effect.void
}

export function captures(target: TargetKind, values: Captured) {
  return Effect.gen(function* () {
    const result = new Map<string, Output.Output<string, never>>()
    for (const [key, value] of values) {
      if (key !== POLICY_KEY) yield* validateCapture(target, key)
      result.set(key, Output.map(value, packEnvValue))
    }
    return result
  })
}
