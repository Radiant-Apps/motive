import { StatechartEngine, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { type Component, Route, Router } from "effect/ui"
import { BrowserRouter, type Html, HtmlHydrate } from "effect/ui/html"
export const Routes = Route.union({
  Inbox: Route.make("/tickets"),
  Detail: Route.make("/tickets/:id", { params: { id: Schema.String } }),
  Notes: Route.make("/tickets/:id/notes", {
    params: { id: Schema.String },
    search: { filter: Schema.optionalKey(Schema.String) },
  }),
})
export const server = (url: string) => Router.static({ routes: Routes, url })
export const browser = (host: Window) =>
  BrowserRouter.layer({ routes: Routes, window: host, restore: false })

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const TypeNote = Schema.TaggedStruct("TypeNote", {})
const rules = Rules.of<typeof Page>()
export class Page extends State.Compound<Page>()("Page") {
  static states = States.make(() => [Clean, Dirty])
}
export class Clean extends State.Atomic<Clean>()("Clean") {
  static rules = rules(this, ({ on }) => [on(TypeNote, Dirty)])
}
export class Dirty extends State.Atomic<Dirty>()("Dirty") {}
export const PageChart = Statechart.make(Page, { accepts: [TypeNote] })
export const pageLive = PageChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const mountPage = Effect.gen(function* () {
  const page = (yield* PageChart.client)(Statechart.id("notes"))
  yield* page.start()
  return page
})
const ticketRules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Open, Assigned])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = ticketRules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })

export function hydrate<M, Msg, Events>(
  app: Component.Members<
    string,
    { route: typeof Routes.Type },
    M,
    Msg,
    Events,
    Router.Services,
    Html.Elements,
    unknown
  >,
  container: Element,
  host: Window,
  state: Readonly<Record<string, unknown>>,
) {
  return Effect.gen(function* () {
    const services = yield* Layer.build(browser(host))
    const { route } = yield* Router.props(Routes).pipe(Effect.provideContext(services))
    const root = yield* HtmlHydrate.hydrateEffect(app, Effect.succeed({ route }), container, state).pipe(
      Effect.provideContext(services),
    )
    yield* root.adopted
    return root
  })
}

export default TicketChart
