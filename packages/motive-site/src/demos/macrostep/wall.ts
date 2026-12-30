import { Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { Deferred, Effect, Layer, Logger, Result, Stream } from "effect"
import { PipelineChart } from "../../lessons/wave2f/charts/loop.js"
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

// One engine, subscriber and outbound retry per run. The stream owns this
// scope, so leaving the lesson or switching modes interrupts pending delivery.
export function runWall(mode: Mode, show: (reading: Reading) => void, delay = 850) {
  return Effect.gen(function* () {
    const attempts: Attempt[] = []
    const frames: string[] = []
    const landed = yield* Deferred.make<void>()
    const delivered = yield* Deferred.make<void>()
    if (mode === modes[0]) yield* PipelineChart.register()
    else
      yield* delivery.register(
        {
          emits: {
            PipelineSettled: ({ idempotencyKey, redelivery }) =>
              Effect.gen(function* () {
                // Simulate only the webhook. Let the client and observer record the
                // commit before the first response arrives, regardless of scheduling.
                yield* Deferred.await(landed)
                const status = mode === modes[1] && !attempts.length ? 503 : 200
                attempts.push({ key: idempotencyKey, redelivery, status })
                if (status === 503) {
                  publish()
                  return yield* Effect.die(new Error("HTTP 503"))
                }
                yield* Deferred.succeed(delivered, undefined)
              }),
          },
        },
        { redelivery: { maxAttempts: 2, schedule: () => delay } },
      )
    const id = Statechart.id("drain")
    const client = mode === modes[0] ? (yield* PipelineChart.client)(id) : (yield* delivery.client)(id)
    yield* client.start()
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
    const published = head(yield* client.snapshot)
    if (Result.isFailure(sent)) {
      const error = sent.failure
      if (error._tag !== "StepDefect") return yield* error
      show({
        published,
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
    function publish() {
      show({ published, frames: [...frames], attempts: [...attempts], caller })
    }
    yield* Deferred.await(next)
    yield* Deferred.succeed(landed, undefined)
    yield* Deferred.await(delivered)
    publish()
  }).pipe(
    Effect.timeout("6 seconds"),
    Effect.scoped,
    Effect.provide(Layer.fresh(StatechartEngine.layerMemory)),
    Effect.provideService(Logger.CurrentLoggers, new Set()),
  )
}
