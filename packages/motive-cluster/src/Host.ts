import { Context, Effect } from "effect"
import { Snowflake, type MessageStorage, type Sharding } from "effect/cluster"
import type { SqlClient } from "effect/sql"
import type { Database } from "@radiantops/motive-storage/internal"
import type { RuntimeOptions } from "./TimelySqlMessageStorage.js"

/** What the engine has to know about the Cluster that runs it. If it took a Cluster
 * without leases for one with leases, it could leave a message to another runner
 * that does not exist.
 *
 * This belongs to `Sharding`, which decides who holds a shard. A storage can outlive
 * its Cluster, and a host can build a `Sharding` of its own on our message service. */
export interface Host {
  readonly client: SqlClient.SqlClient
  /** The prefix of the Cluster tables. */
  readonly tables: string
  readonly runnerStorage: NonNullable<RuntimeOptions["runnerStorage"]>
  readonly clientOnly: boolean
}
/** A `Sharding` that Motive did not make, or that somebody wrapped, is not here. */
export const hosts = new WeakMap<Sharding.Sharding["Service"], Host>()

/** Check before claiming the tables. A second engine can share this Cluster
 * only if its steps and messages will commit in the same transaction. */
export function checkHost(db: Database, host: Host, prefix = db.clusterPrefix) {
  if (!db.shares(host.client)) return Effect.die(new TypeError("JointTransactionRequiresSharedSqlClient"))
  if (prefix !== undefined && prefix !== host.tables)
    return Effect.die(new TypeError("StorageAlreadyUsesAnotherClusterPrefix"))
  return Effect.void
}

// Effect 4.2.1 shares Sharding.layer within a layer graph. Sharding exposes
// neither its storage nor its construction context. Its guarded reset forwards
// both IDs to clearReplies. No generated request or reply has this ID.
// @effect-diagnostics-next-line unstableApiUsage:off
const probe = Snowflake.Snowflake(-1n)
const Identify = Context.Reference<((host: Host) => void) | undefined>(
  "@radiantops/motive-cluster/IdentifyStorage",
  { defaultValue: () => undefined },
)

/** Ask the resolved service once. The answer travels in this fiber, so copying
 * the reset options or building two independent Clusters cannot mix them up. */
export const hostOf = (sharding: Sharding.Sharding["Service"]) =>
  Effect.suspend(() => {
    const known = hosts.get(sharding)
    if (known) return Effect.succeed(known)
    let found: Host | undefined
    return sharding.reset(probe, { expectedReplyId: probe }).pipe(
      Effect.provideService(Identify, (host) => {
        found = host
      }),
      Effect.map((ok) => (ok ? found : undefined)),
    )
  })

export const tellsHost =
  (
    host: Host,
    clear: MessageStorage.MessageStorage["Service"]["clearReplies"],
  ): MessageStorage.MessageStorage["Service"]["clearReplies"] =>
  (id, options) =>
    id === probe && options?.expectedReplyId === probe
      ? Effect.flatMap(Identify, (identify) =>
          identify ? Effect.sync(() => identify(host)) : clear(id, options),
        )
      : clear(id, options)
