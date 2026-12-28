/** Scoped ELK provider for Motive's renderer-independent layout service. */
import * as Layout from "@radiantops/motive-ui/Layout"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { failureReason, makeClient } from "./internal/elk-client.js"
import type { ElkWorkerPort } from "./internal/elk-types.js"
import { chooseCandidate, layoutCandidates } from "./internal/selection.js"
import { fromElkGraph, toElkGraph } from "./internal/translate.js"

export type { ElkWorkerPort } from "./internal/elk-types.js"

export interface Options {
  /** Deadline for both directions together, including worker registration. Defaults to 30 seconds. */
  readonly requestTimeoutMs?: number
  /** Supply a dedicated ELK port on hosts without a browser Worker. Its lifetime belongs to the layer. */
  readonly workerFactory?: () => ElkWorkerPort
}

const browserWorker = (): ElkWorkerPort => {
  if (typeof globalThis.Worker === "undefined")
    throw new Error("The Worker browser primitive is unavailable")
  return new Worker(new URL("./internal/elk-worker.js", import.meta.url), {
    name: "motive-elk-layout",
    type: "module",
  })
}

const decodeRequest = Schema.decodeUnknownEffect(Layout.LayoutRequest)
const decodeGeneration = Schema.decodeUnknownOption(Layout.LayoutGeneration)

const acquire = ({ requestTimeoutMs = 30_000, workerFactory = browserWorker }: Options) =>
  Effect.gen(function* () {
    const start = () =>
      Result.try({
        try: () => {
          if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
            throw new RangeError("requestTimeoutMs must be a positive finite number")
          }
          return makeClient(workerFactory())
        },
        catch: failureReason,
      })
    let client = start()
    let disposed = false
    const dispose = yield* Effect.cached(
      Effect.try({
        try: () => {
          disposed = true
          if (Result.isSuccess(client)) client.success.terminate()
          return new Layout.LayoutDisposed({})
        },
        catch: (error) => new Layout.LayoutDisposalFailed({ reason: failureReason(error) }),
      }),
    )

    return Layout.Layout.of({
      dispose,
      layout: Effect.fn("LayoutElkjs.layout")(function* (request) {
        // Decoding checks the nested fields even on an already constructed class.
        const decoded = yield* decodeRequest(request).pipe(
          Effect.mapError(
            (error) =>
              new Layout.InvalidLayoutInput({
                generation: Option.getOrElse(
                  decodeGeneration(request?.generation),
                  () => new Layout.LayoutGeneration({ value: 0 }),
                ),
                reason: String(error),
              }),
          ),
        )
        const { generation } = decoded
        if (disposed) {
          return yield* new Layout.LayoutUnavailable({
            generation,
            reason: "The ELK layout provider has been disposed",
          })
        }
        // Replace a crashed port once, before either direction yields to another request.
        const current = Result.isSuccess(client) && client.success.crashed ? start() : client
        if (Result.isFailure(current)) {
          return yield* new Layout.LayoutUnavailable({ generation, reason: current.failure })
        }
        client = current
        const active = current.success

        const failed = (error: unknown) =>
          new Layout.LayoutFailed({ generation, reason: failureReason(error) })
        const translated = yield* Effect.try({
          try: () =>
            layoutCandidates.map((candidate) => ({ candidate, ...toElkGraph(decoded, candidate) })),
          catch: failed,
        })
        const results = yield* Effect.forEach(
          translated,
          ({ candidate, graph, index }) =>
            active.layout(graph).pipe(
              Effect.mapError((reason) =>
                active.crashed ? new Layout.LayoutUnavailable({ generation, reason }) : failed(reason),
              ),
              Effect.flatMap((output) =>
                Effect.try({
                  try: () => fromElkGraph(decoded, candidate, output, index),
                  catch: failed,
                }),
              ),
            ),
          { concurrency: 2 },
        ).pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(requestTimeoutMs),
            orElse: () =>
              Effect.fail(failed(`The ELK layout worker did not reply within ${requestTimeoutMs}ms`)),
          }),
        )
        return yield* Effect.try({ try: () => chooseCandidate(decoded, results), catch: failed })
      }),
    })
  })

/** Share one live worker per scope. Explicit and scoped disposal share the same outcome. */
export const layerWith = (options: Options): Layer.Layer<Layout.Layout> =>
  Layer.effect(
    Layout.Layout,
    Effect.acquireRelease(acquire(options), (service) => Effect.ignore(service.dispose)),
  )

/** Default browser provider. Importing it does not create a worker. */
export const layer: Layer.Layer<Layout.Layout> = layerWith({})
