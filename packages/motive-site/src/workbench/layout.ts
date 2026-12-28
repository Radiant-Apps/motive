import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { assetFile } from "../client/assetFile.js"

export function workbenchLayout(assetBase: string) {
  return LayoutElkjs.layerWith({
    workerFactory: () =>
      new Worker(assetFile("elk-worker.js", assetBase), { name: "motive-elk-layout", type: "module" }),
  })
}
