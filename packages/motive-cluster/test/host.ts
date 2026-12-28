import { Effect, Scope } from "effect"
import { ClusterSchema, Entity, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"

/** Run this while an entity of the host's own answers a request. What it opens
 * or registers lives as long as the app, not as long as the request. */
export const inRequest = (body: Effect.Effect<void>, transaction = false) =>
  Effect.gen(function* () {
    const Boot = Rpc.make("Boot")
      .annotate(ClusterSchema.Persisted, transaction)
      .annotate(ClusterSchema.WithTransaction, transaction)
    const host = Entity.make("Bootstrap", [Boot])
    const app = yield* Effect.scope
    const { registerEntity } = yield* Sharding.Sharding
    yield* registerEntity(host, Effect.succeed(host.of({ Boot: () => Scope.provide(body, app) })))
    yield* (yield* host.client)("one").Boot()
  }).pipe(Effect.orDie)
