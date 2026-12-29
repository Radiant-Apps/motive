export const publishSource = `import { PrimaryKey, Schema } from "effect"

type PublishBrand = { readonly brand: unique symbol }

export class Publish extends
  Schema.TaggedClass<Publish, PublishBrand>()("Publish", {
    request: Schema.String,
    edition: Schema.Int,
  }) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}`

export const fenceSource = `import type { ProviderFence } from "@radiantops/motive-storage"
import type { Effect } from "effect"

// Use the same SQL client for the fence and the index.
// The index records the key and writes the row together.
export function indexEdition<A, E>(
  fence: ProviderFence,
  upsertOnce: (edition: number, key: string) => Effect.Effect<A, E>,
  edition: number,
  idempotencyKey: string,
) {
  return fence.current(upsertOnce(edition, idempotencyKey))
}`

export const storageSource = `import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"
import { Layer } from "effect"

const storage = StatechartStorage.layerSqlite(
  { filename: "thread.sqlite" },
  { stepRetention: 100, receiptTtlMs: 60_000 },
)
export const live = ClusterStatechartEngine.layerSingle().pipe(
  Layer.provideMerge(storage),
)`

export const browserSource = `import { IndexedDbStorage } from "@radiantops/motive-browser"

export const storage = IndexedDbStorage.layer({
  database: "inbox",
  namespace: "drafts",
  durability: "strict",
  retention: 100,
})`

export const clusterSource = `import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import type { ProviderFence } from "@radiantops/motive-storage"

export const cluster = (fence: ProviderFence) =>
  ClusterStatechartEngine.layerSingle({
    runnerStorage: "sql",
    fence,
  })`
