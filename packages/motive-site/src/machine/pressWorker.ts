import { Engine } from "@radiantops/motive/driver"
import { BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { IndexedDbStorageService, Protocol } from "@radiantops/motive-browser/internal"
import { Effect, Layer, Option, Queue, Result, Schema } from "effect"
import { checkpoint } from "./checkpoint.js"
import { Impress, Press, PressChart, Stamping } from "./press.js"

const Request = Schema.Union([
  Schema.TaggedStruct("Boot", {
    database: Schema.NonEmptyString,
    instanceId: Schema.NonEmptyString,
    generation: Schema.Int,
  }),
  /** A ball has tripped the press and asks for the next impression. */
  Schema.TaggedStruct("Impress", { impression: Schema.Int }),
  /** The steel head has met the paper. */
  Schema.TaggedStruct("Contact", { impression: Schema.Int }),
])
export type PressRequest = typeof Request.Type

/** What IndexedDB holds after a commit. */
const Journal = Schema.Struct({
  generation: Schema.Int,
  seq: Schema.Int,
  state: Schema.Literals(["Ready", "Stamping"]),
  stamped: Schema.Int,
  /** The Stamp activity in flight, and which delivery of it this is. */
  impression: Schema.NullOr(Schema.Int),
  delivery: Schema.NullOr(Schema.Int),
  /** The latest strikes, read back from the paper's own store. */
  strikes: Schema.Array(Schema.Struct({ impression: Schema.Int, delivery: Schema.Int })),
})
export type Journal = typeof Journal.Type
export const PressResponse = Schema.Union([
  Schema.TaggedStruct("Journal", { journal: Journal }),
  Schema.TaggedStruct("Failure", { message: Schema.String }),
])
export type PressResponse = typeof PressResponse.Type

/**
 * The paper is outside the statechart, so it keeps its own record: one row for each time the
 * head has struck it. A second delivery looks at the paper before it strikes.
 */
export const paperOf = (database: string) => database + "-paper"
/** Rows the paper keeps, so a long visit never fills the disk. */
const kept = 16
function paper(indexedDB: IDBFactory, database: string) {
  const settled = <A>(request: IDBRequest<A>) =>
    new Promise<A>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"))
    })
  const open = Effect.acquireRelease(
    Effect.promise(() => {
      const request = indexedDB.open(paperOf(database), 1)
      request.onupgradeneeded = () =>
        request.result
          .createObjectStore("strikes", { autoIncrement: true })
          .createIndex("impression", "impression")
      return settled(request)
    }),
    (db) => Effect.sync(() => db.close()),
  )
  return Effect.map(open, (db) => ({
    strike: (row: { readonly impression: number; readonly delivery: number }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction("strikes", "readwrite", { durability: "strict" })
            const store = tx.objectStore("strikes")
            const added = store.add(row)
            added.onsuccess = () => store.delete(Number(added.result) - kept)
            tx.oncomplete = () => resolve()
            tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"))
          }),
      ),
    struck: (impression: number) =>
      Effect.map(
        Effect.promise(() =>
          settled(db.transaction("strikes").objectStore("strikes").index("impression").count(impression)),
        ),
        (count) => count > 0,
      ),
    strikes: Effect.promise(() => settled(db.transaction("strikes").objectStore("strikes").getAll())),
  }))
}

function run(indexedDB: IDBFactory, inbox: Queue.Queue<unknown>, post: (response: PressResponse) => void) {
  return Effect.gen(function* () {
    const receive = Queue.take(inbox).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Request)))
    const boot = yield* receive
    if (boot._tag !== "Boot") return yield* Effect.fail("Expected worker boot.")
    const { database, generation, instanceId } = boot
    const db = {
      database,
      indexedDB,
      namespace: "press",
      durability: "strict" as const,
      retention: 32,
    }
    const target = { chartName: PressChart.name, instanceId }
    const roll = yield* paper(indexedDB, database)
    // The Stamp waiting for its arm reads past older contacts, so keep the newest.
    const head = yield* Queue.sliding<number>(64)
    // A journal read after the latest commit covers every commit before it.
    const changed = yield* Queue.sliding<void>(1)

    const observe = Effect.gen(function* () {
      const rows = yield* checkpoint(db, target)
      const snapshot = yield* Protocol.decodeWireSnapshot(PressChart, instanceId, rows)
      const stamping = Option.getOrUndefined(snapshot.at(Stamping))
      return {
        generation,
        seq: rows.seq,
        state: stamping ? ("Stamping" as const) : ("Ready" as const),
        stamped: Option.getOrThrow(snapshot.at(Press)).stamped,
        impression: stamping?.impression ?? null,
        delivery: snapshot.activities[0]?.delivery?.delivery ?? null,
        strikes: yield* roll.strikes.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Journal.fields.strikes)),
        ),
      }
    })
    const registration = PressChart.toLayer({
      activities: {
        Stamp: ({ input }) =>
          Effect.gen(function* () {
            yield* Queue.offer(changed, undefined)
            // The worker before this one may have died between its strike and its commit.
            if (yield* roll.struck(input.impression)) return
            // Wait for the arm. Cut the power here and this fiber dies with its worker.
            for (;;) if ((yield* Queue.take(head)) === input.impression) break
            const { delivery } = yield* observe
            yield* roll.strike({ impression: input.impression, delivery: delivery ?? 1 })
          }).pipe(Effect.orDie),
      },
    })
    // Read the journal again after every commit, and at no other time.
    const storage = Layer.effect(
      IndexedDbStorageService,
      Effect.map(IndexedDbStorageService, (store) => ({
        ...store,
        commitStep: (input) =>
          store.commitStep(input).pipe(Effect.tap(() => Queue.offer(changed, undefined))),
      })),
    ).pipe(Layer.provide(IndexedDbStorage.layer(db)))
    const context = yield* Layer.build(
      BrowserStatechartEngine.layer(registration, { beforeReady: Effect.void }).pipe(
        Layer.provide(storage),
      ),
    )
    const engine = yield* Engine.StatechartEngine.pipe(Effect.provideContext(context))

    if (Result.isFailure(yield* Effect.result(observe)))
      yield* engine.start(PressChart.name, instanceId, Engine.StartInput.make({ input: {} }))
    // Each request carries its own id, so asking twice for one impression commits it once.
    const impress = (impression: number) =>
      engine.send(PressChart.name, instanceId, Schema.encodeSync(Impress)(Impress.make({ impression })), {
        messageId: "impress-" + impression,
      })
    const listen = Effect.gen(function* () {
      for (;;) {
        const message = yield* receive
        if (message._tag === "Contact") yield* Queue.offer(head, message.impression)
        else if (message._tag === "Impress") yield* impress(message.impression)
      }
    })
    const tell = Effect.gen(function* () {
      for (;;) {
        post({ _tag: "Journal", journal: yield* observe })
        yield* Queue.takeAll(changed)
      }
    })
    yield* Effect.all([listen, tell], { concurrency: "unbounded", discard: true })
  })
}

export function pressRuntime(indexedDB: IDBFactory, post: (response: PressResponse) => void) {
  const inbox = Effect.runSync(Queue.bounded<unknown>(1024))
  const controller = new AbortController()
  const done = Effect.runPromise(Effect.scoped(run(indexedDB, inbox, post)), {
    signal: controller.signal,
  }).catch((error: unknown) => {
    if (!controller.signal.aborted) post({ _tag: "Failure", message: String(error) })
  })
  return {
    postMessage(data: PressRequest) {
      if (!Queue.offerUnsafe(inbox, data))
        post({ _tag: "Failure", message: "The press worker fell behind." })
    },
    terminate() {
      controller.abort()
      return done
    },
  }
}

if (typeof self !== "undefined" && typeof document === "undefined" && self.name === "motive-press") {
  const runtime = pressRuntime(self.indexedDB, (response) => self.postMessage(response))
  self.onmessage = (event: MessageEvent<PressRequest>) => runtime.postMessage(event.data)
}
