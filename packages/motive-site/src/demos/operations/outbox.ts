import { Engine } from "@radiantops/motive/driver"
import { BrowserInspect, BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { Context, Effect, Layer, Option, Schedule } from "effect"
import { FulfillmentChart } from "./charts.js"

// Memory drops exhausted deliveries and its redriveOutbox is a no-op. Use
// the browser driver for this target, with a fresh, scoped store per panel.
export function startOutbox(indexedDB: IDBFactory) {
  return Effect.gen(function* () {
    const database = "motive-operations-" + crypto.randomUUID()
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        indexedDB.deleteDatabase(database)
      }),
    )
    let repaired = false
    const deliveries: string[] = []
    const live = BrowserStatechartEngine.layer(
      FulfillmentChart.toLayer(
        {
          activities: { VerifyCustoms: () => Effect.void },
          emits: {
            OrderConfirmed: ({ redelivery }) => {
              deliveries.push(redelivery)
              return repaired ? Effect.void : Effect.die(new Error("webhook 502"))
            },
          },
        },
        { redelivery: { maxAttempts: 1 } },
      ),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(IndexedDbStorage.layer({ database, namespace: "demo", indexedDB })))
    const context = yield* Layer.build(live)
    const inspect = Context.get(context, BrowserInspect)
    const ops: Engine.Ops = Context.get(context, Engine.StatechartOps)
    const target = { chartName: FulfillmentChart.name, instanceId: "order-43" }
    const engine = Context.get(context, Engine.StatechartEngine)
    yield* engine.start(target.chartName, target.instanceId)
    const rows = inspect.outboxPending(target)
    const [failed] = yield* rows.pipe(
      Effect.repeat({ until: ([row]) => row?.status === "exhausted", schedule: Schedule.spaced(5) }),
      Effect.timeout("5 seconds"),
    )
    if (!failed) return yield* Effect.die("OrderConfirmed")
    const snapshot = engine.snapshot(target.chartName, target.instanceId).pipe(
      Effect.repeat({
        until: (head) => head.configuration.includes("ReadyToShip"),
        schedule: Schedule.spaced(5),
      }),
      Effect.timeout("5 seconds"),
    )
    const read = Effect.gen(function* () {
      const frame = yield* snapshot
      const head = Option.getOrThrow(yield* inspect.headCheckpoint(target))
      const parked = yield* ops.listParked(target.chartName)
      const pending = yield* rows
      return { head, parked, pending, snapshot: frame, deliveries: [...deliveries] }
    })
    const settled = rows.pipe(
      Effect.repeat({ until: (pending) => pending.length === 0, schedule: Schedule.spaced(5) }),
      Effect.timeout("5 seconds"),
      Effect.andThen(read),
    )
    const repair = Effect.gen(function* () {
      repaired = true
      yield* ops.redriveOutbox(target.chartName, target.instanceId, [failed.id])
      return yield* settled
    })
    return { ops, target, rowId: failed.id, read, repair }
  })
}
