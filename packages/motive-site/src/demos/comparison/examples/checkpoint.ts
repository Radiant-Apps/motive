import { Engine } from "@radiantops/motive/driver"
import {
  BrowserInspect,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "@radiantops/motive-browser"
import { Clock, Effect, Layer, Option } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { TicketChart } from "./ticket.js"

// Keep the virtual clock outside the engine so it survives a restart.
export const clock = TestClock.layer({ warningDelay: Infinity })

export function generation(database: string, indexedDB: IDBFactory, first: boolean) {
  const live = BrowserStatechartEngine.layer(
    TicketChart.toLayer({ timers: { SlaReminder: () => 300_000 } }),
    { beforeReady: Effect.void },
  ).pipe(
    Layer.provide(
      IndexedDbStorage.layer({ database, namespace: "comparison", indexedDB }),
    ),
  )

  return Effect.gen(function* () {
    const services = yield* Layer.build(live)
    const engine = yield* Engine.StatechartEngine.pipe(Effect.provide(services))
    const inspect = yield* BrowserInspect.pipe(Effect.provide(services))
    if (first)
      yield* engine.start(
        "Ticket",
        "42",
        Engine.StartInput.make({ input: { ticketId: "42" } }),
      )

    const read = Effect.gen(function* () {
      const frame = yield* engine.snapshot("Ticket", "42")
      const head = Option.getOrThrow(
        yield* inspect.headCheckpoint({ chartName: "Ticket", instanceId: "42" }),
      )
      return { frame, head, now: yield* Clock.currentTimeMillis }
    })
    const advance = (ms: number) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(ms)
        // Wait for the due reminder's IndexedDB transaction before reading the diary.
        return yield* read.pipe(
          Effect.repeat({
            while: ({ frame, head, now }) =>
              frame.seq !== head.seq ||
              frame.timers.some(
                (timer) => timer.deadline !== undefined && timer.deadline <= now,
              ),
          }),
        )
      })
    return {
      read,
      advance,
      assign: engine
        .send("Ticket", "42", { _tag: "Assign", assignee: "Ada" })
        .pipe(Effect.andThen(read)),
    }
  })
}
