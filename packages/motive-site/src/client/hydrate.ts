import { Effect, Layer } from "effect"
import { type Component, Router } from "effect/ui"
import { BrowserRouter, type Html, HtmlHydrate } from "effect/ui/html"
import { SiteRoute } from "../contracts.js"
import { workbenchLayout } from "../workbench/layout.js"

export interface ClientContext {
  readonly route: SiteRoute
}

export interface HydrateOptions<P extends object, M, Msg, Events> {
  readonly app: Component.Members<string, P, M, Msg, Events, Router.Services, Html.Elements, unknown>
  readonly props: P | ((context: ClientContext) => P)
  readonly assetBase?: string
  readonly prepare?: (route: SiteRoute) => Promise<void>
  readonly container: Element
}

/** Lessons draw with the shared ELK worker, so its layer sits beside the Router.
 * Keep the returned Effect in the document scope. Both the Router and the worker are released when the host closes that scope. */
export function hydrateSiteApp<P extends object, M, Msg, Events>({
  app,
  props,
  assetBase = "/assets",
  container,
  prepare,
}: HydrateOptions<P, M, Msg, Events>) {
  return Effect.gen(function* () {
    const document = container.ownerDocument
    const window = document.defaultView
    const serialized = document.getElementById("state")?.textContent
    if (!window || !serialized) throw new Error("The Motive hydration state is missing.")
    const state: Readonly<Record<string, unknown>> = JSON.parse(serialized)
    const services = yield* Layer.build(
      Layer.merge(
        BrowserRouter.layer({ routes: SiteRoute, restore: false, window }),
        workbenchLayout(assetBase),
      ),
    )
    const { route } = yield* Router.props(SiteRoute).pipe(Effect.provideContext(services))
    if (prepare) yield* Effect.promise(() => prepare(route))
    const initial = Effect.sync(() => (typeof props === "function" ? props({ route }) : props))
    const root = yield* HtmlHydrate.hydrateEffect(app, initial, container, state).pipe(
      Effect.provideContext(services),
    )
    yield* root.adopted
    document.documentElement.dataset.hydrated = "true"
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        delete document.documentElement.dataset.hydrated
      }),
    )
    return root
  })
}
