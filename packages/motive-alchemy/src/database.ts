import * as Output from "alchemy/Output"
import { Config, Context, Effect, Layer, Redacted } from "effect"
import type { DatabaseShape } from "./internal/database.js"
import { postgresLayer } from "./internal/database.js"
import { mapPrivate } from "./internal/secretStore.js"
import { asConfigError, invalid } from "./internal/validateTarget.js"

export type { DatabaseShape, RdsOptions } from "./internal/database.js"
export interface SqliteOptions {
  readonly filename: string
  readonly volume?: string
  readonly protect?: boolean
}

export class Database extends Context.Service<Database, DatabaseShape>()("Motive.Database") {}
export class MultiWriterDatabase extends Context.Service<MultiWriterDatabase, true>()(
  "Motive.MultiWriterDatabase",
) {}

export type DatabaseLayer<R = never, E = Config.ConfigError> = Layer.Layer<Database, E, R>
export type PostgresDatabaseLayer<R = never, E = Config.ConfigError> = Layer.Layer<
  Database | MultiWriterDatabase,
  E,
  R
>

const sqliteId: unique symbol = Symbol.for("@radiantops/motive-alchemy/Sqlite")
const externalId: unique symbol = Symbol.for("@radiantops/motive-alchemy/ExternalPostgres")
export interface SqliteDatabaseLayer extends DatabaseLayer<never, never> {
  readonly [sqliteId]: true
}
export interface ExternalPostgresLayer<R = never> extends PostgresDatabaseLayer<R> {
  readonly [externalId]: true
}

export function sqlite(options: SqliteOptions): SqliteDatabaseLayer {
  return Object.assign(
    Layer.succeed(
      Database,
      Object.freeze({
        _tag: "Sqlite" as const,
        filename: options.filename,
        ...(options.volume !== undefined && { volume: options.volume }),
        ...(options.protect !== undefined && { protect: options.protect }),
      }),
    ),
    { [sqliteId]: true as const },
  )
}

type Connection<R> =
  | Config.Config<Redacted.Redacted<string>>
  | Redacted.Redacted<string>
  | Output.Output<Redacted.Redacted<string> | string, R>

function postgresUrl(input: unknown, ssl: boolean) {
  const value = Redacted.isRedacted(input) ? Redacted.value(input) : input
  if (typeof value === "string" && /^postgres(ql)?:\/\//i.test(value) && URL.canParse(value)) {
    const parsed = new URL(value)
    if (parsed.hostname) {
      if (ssl && !parsed.searchParams.has("sslmode")) parsed.searchParams.set("sslmode", "require")
      return Redacted.make(ssl ? parsed.href : value)
    }
  }
  throw invalid("postgres", "url", "Expected a PostgreSQL connection URL")
}

/** Keep the expression private. Only its upstream dependencies may enter a plan. */
export function fromUrl<R = never>(
  input: Connection<R> | { readonly url: Connection<R>; readonly ssl?: boolean },
): ExternalPostgresLayer<R> {
  const layer = postgresLayer(
    Effect.gen(function* () {
      const options =
        Output.isOutput(input) || Config.isConfig(input) || Redacted.isRedacted(input)
          ? { url: input }
          : input
      const source = options?.url
      const value = Config.isConfig(source) ? yield* source : source
      const decode = (value: unknown) => postgresUrl(value, options.ssl === true)
      if (!Output.isOutput(value) && !Redacted.isRedacted(value))
        return yield* Effect.fail(
          asConfigError(invalid("postgres", "url", "Expected a redacted value, Config or Output")),
        )
      const url =
        Output.isOutput(value) && !Output.isLiteralExpr<unknown>(value)
          ? yield* mapPrivate<R, Redacted.Redacted<string>>(value, decode)
          : Output.literal(
              yield* Effect.try({
                try: () => decode(Output.isLiteralExpr<unknown>(value) ? value.value : value),
                catch: () =>
                  asConfigError(invalid("postgres", "url", "Expected a PostgreSQL connection URL")),
              }),
            )
      return Database.of({
        _tag: "Postgres",
        source: "external",
        connect: () => Effect.succeed({ url, protectedResources: [] }),
      })
    }),
  )
  return Object.assign(layer, { [externalId]: true as const })
}
