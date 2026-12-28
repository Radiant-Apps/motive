import {
  BrowserStatechartEngine,
  IndexedDbStorage,
  type LockManagerLike,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Cause, Deferred, Effect, Exit, Layer } from "effect"
import { recordings, type Make, type Recorded } from "./cases.js"
import { read } from "./database.js"
import { record } from "./record.js"

// The worker of `real-browsers.mjs`. Its name says what it does, and with which database.
declare const self: SharedWorkerHostLike & {
  readonly name: string
  readonly navigator: { readonly locks: LockManagerLike }
  close(): void
}
export interface Job {
  readonly database: string
  readonly file: keyof typeof recordings
  /** `record` writes the history. The others finish what was recorded. */
  readonly run: string
  readonly recorded: string
}
const { database, file, run, recorded }: Job = JSON.parse(self.name)
const page = new BroadcastChannel(self.name)
const go = Deferred.makeUnsafe<void>()
// The page says "go" when it has read what it wants, and "stop" when it no longer waits for this worker.
page.onmessage = ({ data }) => (data === "go" ? Deferred.doneUnsafe(go, Effect.void) : self.close())
/** The worker ends here in the middle of its work, as if the browser had stopped it. */
const answer = <A, E>(exit: Exit.Exit<A, E>) =>
  Effect.sync(() => {
    page.postMessage(
      Exit.isSuccess(exit) ? { value: JSON.stringify(exit.value) } : { fault: Cause.pretty(exit.cause) },
    )
    self.close()
  })

const finish = (make: Make) =>
  BrowserStatechartEngine.runResident(
    Layer.unwrap(
      Effect.gen(function* () {
        const saved: Recorded = yield* Effect.promise(() => fetch(recorded).then((r) => r.json()))
        const rows = (store: string) => Effect.promise(() => read(indexedDB, database, store))
        const { charts, finish } = yield* make({ recorded: saved, rows })
        return BrowserStatechartEngine.layer(Layer.effectDiscard(charts), {
          beforeReady: Effect.asVoid(
            Effect.forkScoped(
              Effect.sync(() => page.postMessage({ ready: true })).pipe(
                Effect.andThen(Deferred.await(go)),
                Effect.andThen(finish),
                Effect.onExit(answer),
              ),
            ),
          ),
        }).pipe(Layer.provide(IndexedDbStorage.layer({ database, namespace: "stored" })))
      }),
    ),
    { worker: self, locks: self.navigator.locks, lockName: database },
  )

const work =
  run === "record"
    ? // Its scope stays open, so nothing is tidied up, as when a browser stops a worker.
      Effect.scoped(
        Effect.flatMap(record[file](indexedDB, database), (recorded) =>
          Effect.andThen(answer(Exit.succeed(recorded)), Effect.never),
        ),
      )
    : finish(recordings[file][run]!)
Effect.runFork(Effect.onError(work, (cause) => answer(Exit.failCause(cause))))
