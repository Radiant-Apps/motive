import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import * as Layout from "@radiantops/motive-ui/Layout"
import { Effect, ManagedRuntime } from "effect"
import {
  absoluteFrameRequest,
  initialCycleRequest,
  productionPorts,
  reenteringRequest,
  representativeRequest,
  sameSourceRequest,
} from "./support/request.js"

const requests = {
  representative: representativeRequest,
  nested: () => reenteringRequest(false),
  root: () => reenteringRequest(true),
  nestedPixel: () => productionPorts(reenteringRequest(false)),
  rootPixel: () => productionPorts(reenteringRequest(true)),
  cycle: initialCycleRequest,
  absolute: absoluteFrameRequest,
  sameSource: sameSourceRequest,
}

// Separate import, acquisition and first layout so Chromium can report the
// native worker lifetime at each boundary without replacing the constructor.
async function acquire() {
  const runtime = ManagedRuntime.make(LayoutElkjs.layer)
  const service = await runtime.runPromise(Layout.Layout)
  return {
    async layout(name: keyof typeof requests) {
      const request = requests[name]()
      const result = await runtime.runPromise(service.layout(request))
      return { request, result }
    },
    async dispose() {
      const disposed = await runtime.runPromise(service.dispose)
      const error = await runtime.runPromise(Effect.flip(service.layout(representativeRequest())))
      return { disposed: disposed._tag, afterDispose: error._tag, generation: error.generation.value }
    },
    close: () => runtime.dispose(),
  }
}

Object.assign(window, { acquire })
