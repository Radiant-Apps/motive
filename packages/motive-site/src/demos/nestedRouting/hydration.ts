import { Statechart, StatechartEngine, View } from "@radiantops/motive"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Query as UiQuery, Router } from "effect/ui"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { detailUrl, makeDraftChart, notesUrl, startTicket, ticketLayer } from "./model.js"
import { Routes, TicketSurface } from "./routesAndSurface.js"

type Engine = StatechartEngine.StatechartEngine["Service"]
function ticketPage(engine: Engine, chart: ReturnType<typeof makeDraftChart>) {
  const banner = fromView(TicketSurface, View.bind(TicketSurface, engine, "42"), "banner")
  const Banner = ChartUI.view({
    name: "TicketBanner",
    chart: banner,
    queries: { banner },
    view(h) {
      return h.span.attr("data-ticket-banner", "").children(
        ChartUI.render(h.queries.banner, {
          initial: () => "Loading",
          failure: () => "Unavailable",
          absent: () => "Unassigned",
          present: ({ who }) => who,
        }),
      )
    },
  })
  const Notes = ChartUI.mounted({
    name: "Notes",
    chart,
    layer: chart.toLayer(),
    input: { ticketId: "42" },
    id: Statechart.id("draft-42"),
    reads: { note: chart.select() },
    view: (h) => h.span.attr("data-draft", "").children(h.reads.note._tag),
  })
  return Html.component({
    name: "TicketPage",
    props: Schema.Struct({ route: Routes }),
    model: Schema.Null,
    message: Schema.Never,
    restore: false,
  }).make({
    init: () => null,
    update: () => null,
    view: (h) => {
      const route = h.props.route
      return h.div
        .attr("data-route", route._tag)
        .children(
          Banner(h, { key: "ticket", props: {} }),
          route._tag === "Notes" && Notes(h, { key: "notes-" + route.params.id, props: {} }),
        )
    },
  })
}
const serverUrl = notesUrl("42")
const onServer = Effect.gen(function* () {
  const { view } = yield* startTicket("42")
  const receipt = yield* view.send.Assign({ assignee: "Sam" })
  const frame = yield* view.read("banner", { after: receipt.position, positioned: true })
  const { route } = yield* Router.props(Routes)
  return { view, route, frame }
}).pipe(Effect.provide(Router.static({ routes: Routes, url: serverUrl })))

const renderServer = Effect.gen(function* () {
  const { view, route, frame } = yield* onServer
  const engine = yield* StatechartEngine.StatechartEngine
  let births = 0
  const chart = makeDraftChart(() => {
    births++
  })
  const rendered = yield* HtmlServer.renderToHtml(ticketPage(engine, chart), { route }).pipe(
    Effect.provide(Layer.merge(UiQuery.layer(), AtomRegistry.layer)),
  )
  if (rendered.failures.length) throw new Error("Server render failed")
  const serialized = HtmlServer.serializeState(rendered.state)
  const state: typeof rendered.state = JSON.parse(serialized)
  const server = {
    route,
    position: frame.position,
    who: Option.getOrThrow(frame.value).who,
    html: rendered.html,
    births,
  }
  return { server, state, engine, view, chart, births: () => births }
})
export const initialServer = onServer.pipe(
  Effect.map(({ route, frame }) => ({
    route,
    position: frame.position,
    who: Option.getOrThrow(frame.value).who,
  })),
  Effect.provide(ticketLayer),
)
export const serverPass = renderServer.pipe(
  Effect.map(({ server }) => server),
  Effect.provide(ticketLayer),
)

// Wait for the renderer's two patches. Adoption can finish before either
// the private draft or the resumed View has supplied its first value.
function patched(container: Element, expected: string) {
  return Effect.callback<void>((resume) => {
    const check = () => {
      if (
        container.querySelector("[data-ticket-banner]")?.textContent === expected &&
        container.querySelector("[data-draft]")?.textContent === "Success"
      )
        resume(Effect.void)
    }
    const observer = new MutationObserver(check)
    observer.observe(container, { childList: true, characterData: true, subtree: true })
    check()
    return Effect.sync(() => observer.disconnect())
  })
}

export function hydrateTicket(scenario: string) {
  return Effect.gen(function* () {
    const { server, state, engine, view, chart, births } = yield* renderServer
    // The embedded example must leave the documentation tab's history alone.
    const url = scenario === "mismatch" ? detailUrl : serverUrl
    const route = Option.getOrThrow(Routes.parse(url))
    if (route._tag !== server.route._tag) return { server, route, scenario, browser: undefined }
    const container = document.createElement("main")
    yield* Effect.addFinalizer(() => Effect.sync(() => container.replaceChildren()))
    container.innerHTML = server.html
    const node = container.querySelector("[data-ticket-banner]")
    if (!node) throw new Error("Missing server banner")
    const before = node.textContent
    if (scenario === "advance") yield* view.send.Assign({ assignee: "Ada" })
    let after: number | undefined
    const delivered = yield* Deferred.make<number | undefined>()
    const client = ticketPage(
      {
        ...engine,
        observeView: (surface, id, name, opts) => {
          after = opts?.after?.seq
          if (scenario === "fail")
            return Stream.fail(
              new StatechartEngine.RuntimeStopped({ chartName: "Ticket", instanceId: id }),
            ).pipe(Stream.tapError(() => Deferred.succeed(delivered, undefined)))
          return engine
            .observeView(surface, id, name, opts)
            .pipe(Stream.tap((frame) => Deferred.succeed(delivered, frame.position.seq)))
        },
      },
      chart,
    )
    const root = yield* HtmlHydrate.hydrateEffect(client, Effect.succeed({ route }), container, state)
    yield* root.adopted
    const live = yield* Deferred.await(delivered)
    yield* patched(
      container,
      scenario === "fail" ? "Unavailable" : scenario === "advance" ? "Ada" : server.who,
    )
    const current = container.querySelector("[data-ticket-banner]")
    return {
      server,
      route,
      scenario,
      browser: {
        after,
        live,
        before,
        text: current?.textContent,
        adopted: current === node,
        births: births() - server.births,
      },
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(ticketLayer, UiQuery.layer(), AtomRegistry.layer)),
    Effect.timeout("5 seconds"),
  )
}
