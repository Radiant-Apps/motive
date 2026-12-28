import { Effect } from "effect"
import { EntityId, Sharding } from "effect/cluster"
import type { Target } from "@radiantops/motive-storage"
import { entity } from "../src/Transport.js"

/** Store an event as a server of another release does. That one has read it with
 * its own schemas, and the servers of this test may not be able to. */
export const deliver = (
  who: Target,
  raw: object,
  sent: { readonly key?: string; readonly expectedKey?: string | null } = {},
) =>
  Effect.gen(function* () {
    const sharding = yield* Sharding.Sharding
    // A later send could overtake an event that is stored before this server has the shard.
    const shard = sharding.getShardId(EntityId.make(who.instanceId), "default")
    while (!sharding.hasShardId(shard)) yield* Effect.sleep("5 millis")
    const client = yield* sharding.makeClient(entity(who.chartName))
    const body = JSON.stringify({ kind: "Send", raw, ...sent, discard: true })
    yield* client(who.instanceId).Apply({ id: crypto.randomUUID(), body }, { discard: true })
  }).pipe(Effect.orDie)
