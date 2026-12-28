import { Context, Deferred, Effect } from "effect"
import { Engine } from "@radiantops/motive/driver"
import type { LockManagerLike } from "./WireContract.js"

/** Hold an exclusive lock until `close`. Closing a request that is still queued
 * aborts its wait. */
export function beginRequest(
  locks: LockManagerLike,
  name: string,
  acquired: Deferred.Deferred<void, Engine.GenerationProtocolFailure>,
  failed: Engine.GenerationProtocolFailure,
) {
  const abort = new AbortController()
  let release!: () => void
  let held = false
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const done = locks
    .request(name, { mode: "exclusive", signal: abort.signal }, (lock) => {
      if (lock === null) {
        Deferred.doneUnsafe(acquired, Effect.fail(failed))
        return Promise.resolve()
      }
      held = true
      Deferred.doneUnsafe(acquired, Effect.void)
      return pending
    })
    .catch(() => {
      Deferred.doneUnsafe(acquired, Effect.fail(failed))
    })
  return {
    close: Effect.promise(() => {
      if (!held) abort.abort()
      release()
      return done
    }),
  }
}

export function takeLock(locks: LockManagerLike, name: string) {
  return Effect.gen(function* () {
    const acquired = yield* Deferred.make<void, Engine.GenerationProtocolFailure>()
    const failed = new Engine.GenerationProtocolFailure({ reason: "ResidentLockUnavailable" })
    yield* Effect.acquireRelease(
      Effect.try({
        try: () => beginRequest(locks, name, acquired, failed),
        catch: () => failed,
      }),
      (request) => request.close,
    )
    yield* Deferred.await(acquired)
  })
}

/** Run this while waiting for a lock. A browser can keep a page that the user
 * left, for its Back button, and that page keeps its worker and its locks.
 * Chromium drops it when somebody requests one of those locks or asks about all
 * of them. A request made before the user left does not count, so keep asking. */
export function dropLeftPages(locks: LockManagerLike) {
  const ask = Effect.tryPromise(async () => locks.query?.())
  return Effect.forever(Effect.andThen(Effect.sleep("2 seconds"), Effect.ignore(ask)))
}

/** A browser releases the locks of a page or worker that ends, however it ends,
 * and tells nobody else. Waiting for one of its locks is how to find out. If the
 * browser refuses to wait, `failed` runs, because nothing else would tell. */
export function onReleased(
  locks: LockManagerLike,
  name: string,
  released: () => void,
  failed: () => void,
): () => void {
  const abort = new AbortController()
  async function wait() {
    try {
      await locks.request(name, { mode: "shared", signal: abort.signal }, async () => released())
    } catch {
      if (!abort.signal.aborted) failed()
    }
  }
  void wait()
  return () => abort.abort()
}

export const nameOf = ({ database, namespace }: { database: string; namespace: string }) =>
  "motive-browser/resident/" + JSON.stringify([database, namespace])

/** A resident generation supplies the acquisition before building its storage
 * layer. The lock belongs to the outer worker scope, beyond all store finalizers. */
export const BeforeOpen = Context.Reference<
  ((name: string) => Effect.Effect<void, Engine.GenerationProtocolFailure>) | undefined
>("@radiantops/motive-browser/BeforeOpen", { defaultValue: () => undefined })
