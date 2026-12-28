import { Cause, Context, Deferred, Effect, Layer } from "effect"
import { evidence } from "@radiantops/motive/driver"
import { withOriginal } from "@radiantops/motive/internal"
import { IndexedDbStoreAccessError, type Durability } from "./StorageContract.js"

export interface Options {
  readonly database: string
  readonly namespace: string
  readonly indexedDB?: IDBFactory
}

export interface LayerOptions extends Options {
  readonly version: number
  readonly onUpgrade?: (db: IDBDatabase, tx: IDBTransaction, oldVersion: number) => void
}

export interface Service {
  readonly db: IDBDatabase
  readonly namespace: string
  readonly factory: IDBFactory
  readonly closed: boolean
  /** Completes when the browser takes the connection away. */
  readonly awaitClosed: NonNullable<DatabaseService["closed"]>
  readonly close: () => void
}

export class IndexedDbDatabase extends Context.Service<IndexedDbDatabase, Service>()(
  "@radiantops/motive-browser/IndexedDbDatabase",
) {}

export function accessError(options: Options, operation: string, reason: string, cause?: unknown) {
  const original = cause === undefined ? Cause.empty : Cause.fail(cause)
  return withOriginal(
    new IndexedDbStoreAccessError({
      database: options.database || "(empty)",
      namespace: options.namespace || "(empty)",
      operation,
      reason,
      ...(cause === undefined ? {} : { evidence: evidence(original) }),
    }),
    original,
  )
}

// An unversioned probe must never install a schema. A blocked request cannot
// be cancelled, so keep its handlers alive to abort a late upgrade or close
// a late connection after already reporting the failure to the caller.
function open(options: Options | LayerOptions) {
  return Effect.callback<Service, IndexedDbStoreAccessError>((resume) => {
    let settled = false
    function fail(reason: string, cause?: unknown) {
      if (settled) return
      settled = true
      resume(Effect.fail(accessError(options, "open", reason, cause)))
    }
    const { database, namespace } = options
    if (!database || !namespace) return fail(!database ? "InvalidDatabase" : "InvalidNamespace")
    try {
      const factory = options.indexedDB ?? globalThis.indexedDB
      if (typeof factory?.open !== "function") return fail("IndexedDBUnavailable")
      const request =
        "version" in options ? factory.open(database, options.version) : factory.open(database)
      let upgradeFailure: IndexedDbStoreAccessError | undefined
      request.onblocked = () => fail("Blocked")
      request.onerror = () => {
        if (settled) return
        settled = true
        const reason =
          request.error?.name === "VersionError"
            ? "UnsupportedVersion: a later build made this database. Use that build or a new database name"
            : "OpenFailed"
        resume(Effect.fail(upgradeFailure ?? accessError(options, "open", reason, request.error)))
      }
      request.onupgradeneeded = (event) => {
        const tx = request.transaction
        if (!tx) return fail("MissingUpgradeTransaction")
        if (settled || !("version" in options)) {
          upgradeFailure = accessError(options, "open", "DatabaseMissing")
          tx.abort()
          return
        }
        try {
          options.onUpgrade?.(request.result, tx, event.oldVersion)
        } catch (cause) {
          upgradeFailure =
            cause instanceof IndexedDbStoreAccessError
              ? cause
              : accessError(options, "open", "UpgradeFailed", cause)
          tx.abort()
        }
      }
      request.onsuccess = () => {
        const db = request.result
        if (settled) return db.close()
        settled = true
        let closed = false
        const closing = Deferred.makeUnsafe<void>()
        function close() {
          if (closed) return
          closed = true
          db.close()
        }
        // Somebody deletes the database or changes its version, and waits for this connection.
        db.onversionchange = () => {
          close()
          Deferred.doneUnsafe(closing, Effect.void)
        }
        db.onclose = () => {
          closed = true
          Deferred.doneUnsafe(closing, Effect.void)
        }
        resume(
          Effect.succeed({
            db,
            namespace,
            factory,
            close,
            awaitClosed: Deferred.await(closing),
            get closed() {
              return closed
            },
          }),
        )
      }
    } catch (cause) {
      fail("OpenFailed", cause)
    }
  })
}

function acquire(options: Options | LayerOptions) {
  return Effect.acquireRelease(open(options), (handle) => Effect.sync(handle.close))
}

export function make(options: LayerOptions) {
  return acquire(options)
}

export function openExisting({ database, namespace, indexedDB }: Options) {
  return acquire({ database, namespace, ...(indexedDB === undefined ? {} : { indexedDB }) })
}

export function layer(options: LayerOptions) {
  return Layer.effect(IndexedDbDatabase, make(options))
}

/** A yield installs request handlers, never an Effect or Promise continuation.
 * Resuming the generator directly in onsuccess keeps the transaction active. */
export type Program<A> = Generator<(next: () => void, abort: (cause: unknown) => void) => void, A, void>

export function* request<A>(pending: IDBRequest<A>): Program<A> {
  yield (next, abort) => {
    pending.onsuccess = next
    pending.onerror = (event) => {
      event.preventDefault()
      abort(pending.error)
    }
  }
  return pending.result
}

export function transaction<A, E>(
  handle: Service,
  stores: readonly string[],
  mode: "readonly" | "readwrite",
  durability: Durability,
  body: (tx: IDBTransaction) => Program<A>,
  failure: (cause: unknown) => E,
) {
  return Effect.callback<A, E>((resume) => {
    if (handle.closed) return resume(Effect.fail(failure("DatabaseClosed")))
    let tx: IDBTransaction
    try {
      tx = handle.db.transaction([...stores], mode, { durability })
    } catch (cause) {
      return resume(Effect.fail(failure(cause)))
    }
    let result: { value: A } | undefined
    let aborted: { cause: unknown } | undefined
    function abort(cause: unknown) {
      if (aborted) return
      aborted = { cause }
      try {
        tx.abort()
      } catch {
        // The browser can already be committing or aborting. Its terminal
        // event still owns completion, including after interruption.
      }
    }
    tx.onabort = () => resume(Effect.fail(failure(aborted?.cause ?? tx.error ?? "TransactionAborted")))
    tx.onerror = (event) => {
      event.preventDefault()
      abort(tx.error ?? "RequestFailed")
    }
    tx.oncomplete = () => {
      if (result === undefined || aborted)
        return resume(Effect.fail(failure(aborted?.cause ?? "IncompleteTransaction")))
      resume(Effect.succeed(result.value))
    }

    let program: Program<A>
    function advance() {
      if (aborted) return
      try {
        const step = program.next()
        if (step.done) result = { value: step.value }
        else step.value(advance, abort)
      } catch (cause) {
        abort(cause)
      }
    }
    try {
      program = body(tx)
      advance()
    } catch (cause) {
      abort(cause)
    }
    return Effect.sync(() => abort("Interrupted"))
  })
}

type DatabaseService = typeof import("./StorageContract.js").IndexedDbStorageService.Service
