import type { StackServices } from "alchemy"
import type { Output } from "alchemy/Output"
import type { State } from "alchemy/State/State"
import { type Config, type Effect, Layer, type Redacted } from "effect"
import {
  Database,
  MultiWriterDatabase,
  type PostgresDatabaseLayer,
  type SqliteOptions,
} from "../database.js"
import type { HostLayer } from "../platform.js"

export interface RdsOptions {
  readonly database: string
  readonly engineVersion: "18.4"
  readonly instanceClass: string
  readonly allocatedStorageGb: number
  readonly protect: boolean
  readonly dbSubnetGroupName?: string
  readonly vpcSecurityGroupIds?: readonly string[]
}

interface DockerDatabase {
  readonly _tag: "DockerPostgres"
  readonly image: "postgres:18.4"
  readonly volume: string
  readonly mountPath: string
  readonly database: string
  readonly user: string
  readonly port: number
  readonly protect: boolean
  readonly password: Redacted.Redacted<string>
}

export type SecretSource = Output<Redacted.Redacted<string>, State>
export interface DatabaseBinding {
  readonly url: SecretSource
  readonly protectedResources: readonly string[]
}

export type DatabaseShape =
  | ({ readonly _tag: "Sqlite"; readonly ephemeral?: true } & SqliteOptions)
  | ({ readonly _tag: "Rds" } & RdsOptions)
  | DockerDatabase
  | {
      readonly _tag: "Postgres"
      readonly source: "external" | "neon" | "fly"
      readonly connect: (
        id: string,
        fly?: { readonly region: string; readonly appName: string },
      ) => Effect.Effect<DatabaseBinding, Config.ConfigError, StackServices>
    }

export function postgresLayer<E, R>(
  build: Effect.Effect<DatabaseShape, E, R>,
): PostgresDatabaseLayer<R, E> {
  return Layer.merge(Layer.effect(Database, build), Layer.succeed(MultiWriterDatabase, true))
}

// Effect allows a partial provide. If the database was supplied but its
// multi-writer capability is still missing, diagnose the actual provide call.
type Check<B> =
  B extends Layer.Layer<infer _Out, infer _Error, infer R>
    ? MultiWriterDatabase extends R
      ? Database extends R
        ? unknown
        : { readonly RequiresPostgres: true }
      : unknown
    : unknown
type Provide<A, B> = (layer: A) => B & Check<NoInfer<B>>

export interface PostgresHostLayer<R> extends HostLayer<Database | MultiWriterDatabase | R> {
  pipe<A>(this: A): A
  pipe<A, B>(this: A, f: Provide<A, B>): B
  pipe<A, B, C>(this: A, f: Provide<A, B>, g: (b: B) => C): C
  pipe<A, B, C, D>(this: A, f: Provide<A, B>, g: (b: B) => C, h: (c: C) => D): D
  pipe<A, B, C, D, E>(this: A, f: Provide<A, B>, g: (b: B) => C, h: (c: C) => D, i: (d: D) => E): E
  pipe<A, B, C, D, E, F>(
    this: A,
    f: Provide<A, B>,
    g: (b: B) => C,
    h: (c: C) => D,
    i: (d: D) => E,
    j: (e: E) => F,
  ): F
}
