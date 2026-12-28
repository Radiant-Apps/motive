import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import * as Layout from "@radiantops/motive-ui/Layout"
import * as Effect from "effect/Effect"
import type * as Layer from "effect/Layer"
import { configure, defaultLayer, layout, request, usePort } from "./exporter.js"

export const fromWorker: (worker: Worker) => Layer.Layer<Layout.Layout> = usePort
export const options: LayoutElkjs.Options = { requestTimeoutMs: 250 }
export const diagram: Effect.Effect<Layout.LayoutResult, Layout.LayoutFailure, Layout.Layout> =
  layout(request)

for (const layer of [defaultLayer, configure(options)]) {
  const error = await Effect.runPromise(diagram.pipe(Effect.provide(layer), Effect.flip))
  if (
    !(error instanceof Layout.LayoutUnavailable) ||
    error.generation.value !== 7 ||
    !error.reason.includes("Worker")
  )
    throw new Error("Expected LayoutUnavailable for the missing Worker")
}
