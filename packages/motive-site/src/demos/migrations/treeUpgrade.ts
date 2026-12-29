import { Clock, Effect, Queue, type Scope } from "effect"
import { startMigration } from "../migrationRun.js"

type Run = Effect.Success<ReturnType<typeof startMigration>>
type Upgrade = Effect.Success<Run["upgrade"]>
export interface TreeFrame {
  readonly phase: "preview" | "unavailable" | "armed" | "interrupted" | "migrated" | "replayed" | "failed"
  readonly rows?: Effect.Success<Run["inspect"]>
  readonly before?: Run["before"]
  readonly after?: Upgrade["after"]
  readonly commit?: Upgrade["commit"]
  readonly fired?: Effect.Success<Upgrade["fired"]>
  readonly epoch?: string
  readonly remaining?: number
  readonly error?: string
}

// A single scope owns the database, both generations, the clock and any
// replay requests. Reset or leaving the lesson interrupts the entire run.
export function runTree(
  indexedDB: IDBFactory,
  stop: boolean,
  retries: Queue.Dequeue<void>,
  render: (frame: TreeFrame) => void,
  duration = 5000,
): Effect.Effect<
  never,
  Effect.Error<
    | ReturnType<typeof startMigration>
    | Run["interrupt" | "upgrade" | "inspect" | "retainedTimer"]
    | Upgrade["fired" | "retry"]
  >,
  Scope.Scope
> {
  return Effect.gen(function* () {
    const run = yield* startMigration(indexedDB, duration)
    const { before, epoch } = run
    let frame: TreeFrame = { phase: "armed", before, epoch, rows: yield* run.inspect }
    function show(patch: Partial<TreeFrame>) {
      frame = { ...frame, ...patch }
      render(frame)
    }
    show({ remaining: Math.max(0, before.deadline - (yield* Clock.currentTimeMillis)) })
    if (stop) {
      const rows = yield* run.interrupt
      show({ phase: "interrupted", rows, after: yield* run.retainedTimer })
      yield* Queue.take(retries)
    }
    const { commit, after, rows, fired, retry } = yield* run.upgrade
    show({
      phase: "migrated",
      commit,
      after,
      rows,
      remaining: Math.max(0, before.deadline - (yield* Clock.currentTimeMillis)),
    })
    const clock = Effect.gen(function* () {
      while ((yield* Clock.currentTimeMillis) < before.deadline) {
        show({ remaining: Math.max(0, before.deadline - (yield* Clock.currentTimeMillis)) })
        yield* Effect.sleep(100)
      }
      const evidence = yield* fired
      show({ remaining: 0, fired: evidence, rows: yield* run.inspect })
    })
    const replay = Effect.forever(
      Effect.gen(function* () {
        yield* Queue.take(retries)
        const receipt = yield* retry
        show({ phase: "replayed", commit: receipt, rows: yield* run.inspect })
      }),
    )
    return yield* Effect.zipWith(clock, replay, (_, result) => result, { concurrent: true })
  })
}
