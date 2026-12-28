import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import * as Provider from "@radiantops/motive-layout-elkjs/LayoutElkjs"
import * as Layout from "@radiantops/motive-ui/Layout"
import * as Effect from "effect/Effect"

export const defaultLayer = LayoutElkjs.layer
export const configure = Provider.layerWith
export const usePort = (port: Provider.ElkWorkerPort) => configure({ workerFactory: () => port })

export const request = new Layout.LayoutRequest({
  generation: new Layout.LayoutGeneration({ value: 7 }),
  anatomySignature: "order",
  viewport: new Layout.ViewportConstraint({ width: 800, height: 600, padding: 24 }),
  roots: [
    new Layout.LayoutNode({
      id: new Layout.SemanticId({ value: "order" }),
      role: "State",
      documentOrder: 0,
      size: new Layout.Size({ width: 160, height: 80 }),
      children: [],
      labels: [],
      ports: [],
    }),
  ],
  transitions: [],
})

export const layout = (input: Layout.LayoutRequest) =>
  Effect.flatMap(Layout.Layout, (service) => service.layout(input))
