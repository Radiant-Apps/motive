import { Effect } from "effect"
import { createBrowserCatalog } from "../data/browserCatalog.js"
import { SiteApp } from "../pages/SiteApp.js"
import type { SiteRoute, WorkbenchSlotRenderer } from "../contracts.js"
import { assetFile } from "./assetFile.js"
import { hydrateSiteApp } from "./hydrate.js"

const container = document.getElementById("app")
if (!container) throw new Error("Missing #app")
const { assetBase = "/assets" } = document.documentElement.dataset
const diagnostics = Reflect.get(window, "__motiveEnableWorkbenchProof") === true
const { catalog, loader: loadLesson } = createBrowserCatalog()
let renderWorkbench: WorkbenchSlotRenderer | undefined
function loader(route: SiteRoute) {
  if (route._tag !== "Workbench") return loadLesson(route)
  if (renderWorkbench) return
  return async () => {
    const { makeWorkbenchSlotRenderer } = await import("../workbench/LiveWorkbench.js")
    renderWorkbench = makeWorkbenchSlotRenderer({
      workerUrl: assetFile("workbench-worker.js"),
      diagnostics,
    })
  }
}
const application = hydrateSiteApp({
  app: SiteApp,
  prepare: async (route) => {
    await loader(route)?.()
  },
  props: (context) => ({
    catalog,
    loader,
    assetBase,
    initialRoute: context.route,
    renderWorkbench: (props) => renderWorkbench!(props),
    workbenchOwnsBar: true,
  }),
  assetBase,
  container,
})
const lifetime = Effect.callback<void>((resume) => {
  const leave = (event: PageTransitionEvent) => {
    if (!event.persisted) resume(Effect.void)
  }
  window.addEventListener("pagehide", leave)
  return Effect.sync(() => window.removeEventListener("pagehide", leave))
})
void Effect.runPromise(Effect.scoped(Effect.andThen(application, lifetime))).catch((error: unknown) =>
  console.error(error),
)
