import { type IndexedDbStorage, type Target } from "@radiantops/motive-browser"
import { IndexedDbDatabase, IndexedDbStore } from "@radiantops/motive-browser/internal"
import { Effect } from "effect"

type Tx = IndexedDbStore.Transaction
function* checkpointIn(tx: Tx, target: Target) {
  const head = yield* tx.head(target)
  const members = yield* tx.members(target)
  const providers = yield* tx.ledgers(target)
  if (!head) throw new Error("Missing IndexedDB checkpoint.")
  return {
    seq: head.seq,
    headJson: head.headJson,
    members: members.map(({ memberKey, mountId, memberJson }) => ({ memberKey, mountId, memberJson })),
    providers: providers.map(({ providerId, revision, ledgerJson }) => ({
      providerId,
      revision,
      ledgerJson,
    })),
  }
}

// Read only the last committed checkpoint. Its cost does not grow with the instance's age.
export function checkpoint(db: IndexedDbStorage.LayerOptions, target: Target) {
  return Effect.scoped(
    Effect.gen(function* () {
      const store = new IndexedDbStore.Store(yield* IndexedDbDatabase.openExisting(db), "strict")
      return yield* store.run(
        target,
        "pressCheckpoint",
        "readonly",
        [...IndexedDbStore.headStores, ...IndexedDbStore.memberStores, ...IndexedDbStore.ledgerStores],
        (tx) => checkpointIn(tx, target),
      )
    }),
  )
}
