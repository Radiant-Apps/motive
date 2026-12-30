import { Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { Deferred, Effect, Layer, Logger, Result, Stream } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { head } from "./bench.js"
import { delivery } from "./delivery.js"

export const modes = ["In-step loop abort", "Post-commit emit failure", "Healthy commit"] as const
export type Mode = (typeof modes)[number]
interface Attempt {
  readonly key: string
  readonly redelivery: string
  readonly status: number
}
export interface Reading {
  readonly frames: readonly string[]
  readonly attempts: readonly Attempt[]
  readonly caller: string
  readonly published: string
  readonly fault?: string
}

const clock = TestClock.layer({ warningDelay: Infinity })

// One engine, subscriber and outbound retry per run. The stream owns this
// scope, so leaving the lesson or switching modes interrupts pending delivery.
export function runWall(mode: Mode, show: (reading: Reading) => void, retry: Effect.Effect<void>) {
  return Effect.gen(function* () {
    const attempts: Attempt[] = []
    const frames: string[] = []
    const delay = 200
    yield* delivery.register(
      {
        emits: {
          PipelineSettled: ({ idempotencyKey, redelivery }) =>
            Effect.suspend(() => {
              const status = mode === modes[1] && !attempts.length ? 503 : 200
              attempts.push({ key: idempotencyKey, redelivery, status })
              return status === 503 ? Effect.die(new Error("HTTP 503")) : Effect.void
            }),
        },
      },
      { redelivery: { maxAttempts: 2, schedule: () => delay } },
    )
    const client = (yield* delivery.client)(Statechart.id("drain"))
    yield* client.start(mode === modes[0])
    const current = yield* Deferred.make<void>()
    const next = yield* Deferred.make<void>()
    const changes: Stream.Stream<Frame, unknown> = client.changes
    yield* changes.pipe(
      Stream.runForEach((frame) => {
        frames.push(head(frame))
        return Deferred.succeed(frames.length === 1 ? current : next, undefined)
      }),
      Effect.forkScoped,
    )
    yield* Deferred.await(current)
    const sent = yield* Effect.result(client.send.Drain())
    // Collect the independently scheduled observations before drawing the panel.
    yield* TestClock.adjust(0)
    if (Result.isFailure(sent)) {
      const error = sent.failure
      if (error._tag !== "StepDefect") return yield* error
      show({
        published: head(yield* client.snapshot),
        frames,
        attempts,
        caller: error._tag + ' { phase: "' + error.phase + '", law: "' + error.law + '" }',
        fault: error.law ?? error._tag,
      })
      return
    }
    const ack = sent.success
    if (ack.outcome !== "Handled") return yield* Effect.die(new Error(ack.outcome))
    const caller = ack.outcome + " (#" + ack.position.seq + ")"
    function publish(published: string) {
      show({ published, frames: [...frames], attempts: [...attempts], caller })
    }
    yield* Deferred.await(next)
    publish(head(yield* client.snapshot))
    if (attempts[0]?.status === 503) {
      yield* retry
      yield* TestClock.adjust(delay)
      publish(head(yield* client.snapshot))
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.fresh(StatechartEngine.layerMemory.pipe(Layer.provideMerge(clock)))),
    Effect.provideService(Logger.CurrentLoggers, new Set()),
  )
}
