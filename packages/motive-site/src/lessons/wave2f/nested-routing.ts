import { nestedRoutingExplorables } from "../../demos/NestedRoutingExplorables.js"
import { defineLesson } from "../authoring.js"

export const routing = defineLesson({
  id: "recipes/nested-routing",
  title: "Nested Routing",
  pageLayout: "hub",
  examplePrefix: "nested-routing",
  deck: "Give URL navigation, unsaved drafts, and durable server state separate lifetimes so pressing Back swaps the view without cancelling the ticket or losing active work.",
  summary:
    "Structure multi-page Motive apps using effect/ui routes, ChartUI.view vs. ChartUI.mounted draft lifetimes, authorized server Views, and SSR hydration handoff.",
  keywords: [
    "routing",
    "nested routing",
    "lifetimes",
    "drafts",
    "View",
    "ChartUI",
    "SSR",
    "hydration",
    "Back",
  ],
  symbols: [
    "Route.union",
    "Route.make",
    "Router.static",
    "Router.props",
    "Router.subscription",
    "BrowserRouter.layer",
    "View.make",
    "View.bind",
    "ChartUI.view",
    "ChartUI.mounted",
    "ChartUI.render",
    "fromClient",
    "fromView",
    "HtmlServer.renderToHtml",
    "HtmlHydrate.hydrateEffect",
  ],
  diagnostics: ["AccessDenied", "PositionMismatch"],
  beats: [],
  exercises: [],
  opening: [],
  proseSections: [
    {
      id: "three-lifetimes",
      heading: "Give each concern its own lifetime",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep URL navigation, unsaved form drafts, and durable server workflows in separate owners so pressing Back swaps the mounted view without cancelling the ticket or dropping work you meant to keep. Type a note, assign Ticket 42, and press Back below to compare a resident `ChartUI.view` draft against a route-scoped `ChartUI.mounted` draft.",
        },
        {
          _tag: "Explorable",
          ...nestedRoutingExplorables.lifetimes,
          outcome:
            "Back leaves Ticket 42 assigned. Reopening Notes restores the resident draft and starts a fresh route-scoped draft.",
        },
        {
          _tag: "Table",
          headers: ["Concern", "Owner & API", "On Back navigation", "On page reload"],
          rows: [
            [
              "URL",
              "Tab · `BrowserRouter.layer`",
              "Restores the previous route",
              "Decodes the current URL",
            ],
            [
              "Scratchpad",
              "Route · `ChartUI.mounted`",
              "Interrupts the draft on exit",
              "Starts fresh on mount",
            ],
            [
              "Resident draft",
              "Tab · `ChartUI.view` + `fromClient`",
              "Keeps the draft",
              "Resets unless backed by storage such as `IndexedDbStorage`",
            ],
            [
              "Ticket",
              "Server · `View.make` + `fromView`",
              "Keeps the workflow running",
              "Resumes the View from the SSR position",
            ],
          ],
        },
      ],
    },
    {
      id: "wiring-the-routes",
      heading: "Wire routes, views, and lifetimes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep the route definition pure. Decode path segments and optional query parameters with `Route.union` and `Route.make`, and never mirror mutable ticket fields into the URL.",
        },
        {
          _tag: "Code",
          filename: "routing-routes-and-surface.ts",
          language: "ts",
          code: `import { HistoryDefault, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Schema } from "effect"
import { Route } from "effect/ui"

export const Routes = Route.union({
  Inbox: Route.make("/tickets"),
  Detail: Route.make("/tickets/:id", {
    params: { id: Schema.NonEmptyString },
  }),
  Notes: Route.make("/tickets/:id/notes", {
    params: { id: Schema.NonEmptyString },
    search: { filter: Schema.optionalKey(Schema.String) },
  }),
})
export type AppRoute = typeof Routes.Type

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})

const ticketRules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", {
  ticketId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Working, Paused])
}
export class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = ticketRules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
  ])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = ticketRules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = ticketRules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
export class Paused extends State.Atomic<Paused>()("Paused", {
  reason: Schema.NonEmptyString,
}) {
  static rules = ticketRules(this, ({ on }) => [on(Resume, LastWorking)])
}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  init: ({ input }) => [new Ticket(input)],
  accepts: [Assign, Pause, Resume],
})

const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)
const phase = TicketChart.select(Query.map(Query.substate(Ticket), (child) => child._tag))

export const TicketSurface = View.make(TicketChart)
  .withView("banner", banner, {
    schema: Schema.Struct({ id: Schema.NonEmptyString, who: Schema.NonEmptyString }),
    error: Schema.Never,
  })
  .withView("phase", phase, {
    schema: Schema.Literals(["Working", "Paused"]),
    error: Schema.Never,
  })
  .withSend([Assign, Pause, Resume])`,
          expand: false,
        },
        {
          _tag: "Paragraph",
          text: "In `@radiantops/motive-ui-effect`, how you bind the draft determines whether it survives Back.",
        },
        {
          _tag: "Code",
          filename: "routing-chartui-wiring.ts",
          language: "ts",
          expand: true,
          code: `import { Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { ChartUI, fromClient, fromView } from "@radiantops/motive-ui-effect"
import { Effect, Schema } from "effect"
import { Router } from "effect/ui"
import { Html } from "effect/ui/html"
import { Routes, TicketSurface } from "./routing-routes-and-surface.js"

const Edit = Schema.TaggedStruct("Edit", { text: Schema.String })
const rules = Rules.of<typeof Draft>()
class Draft extends State.Atomic<Draft>()("Draft", { text: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Edit).update(Draft, ({ event }) => ({ text: event.text })),
  ])
}
export const DraftChart = Statechart.make(Draft, {
  input: Schema.Void, init: () => [new Draft({ text: "" })], accepts: [Edit],
})
const note = DraftChart.select()
const text = {
  initial: () => "Loading", failure: () => "Unavailable", absent: () => "",
  present: (draft: Draft) => draft.text,
}

// Provide DraftChart.toLayer() on the resident engine. The ticket engine
// here stands in for the server that exposes the authorized View.
export const makeApp = (tickets: StatechartEngine.StatechartEngine["Service"],
  owner: "shared" | "route") => Effect.gen(function* () {
  const client = yield* DraftChart.client
  const bind = Effect.fnUntraced(function* (id: string) {
    const banner = fromView(TicketSurface, View.bind(TicketSurface, tickets, id), "banner")
    const Ticket = ChartUI.view({
      name: "TicketBanner", chart: banner, queries: { banner },
      view: h => h.span(ChartUI.render(h.queries.banner, {
        initial: () => "Loading", failure: () => "Unavailable",
        absent: () => "No active assignment", present: ({ who }) => who,
      })),
    })
    const key = Statechart.id("draft-" + id)
    if (owner === "route") {
      const Notes = ChartUI.mounted({
        name: "Scratchpad", chart: DraftChart, layer: DraftChart.toLayer(),
        id: key, input: undefined, reads: { note },
        view: (h, send) => h.button.on("click", send.Edit({ text: "Call back" }))
          .children(ChartUI.render(h.reads.note, text) || "Add note"),
      })
      return { Ticket, Notes }
    }
    const draft = client(key)
    yield* draft.start(undefined)
    const source = fromClient(draft)
    const Notes = ChartUI.view({
      name: "ResidentNotes", chart: source, reads: { note: source.observe(note) },
      view: (h, send) => h.button.on("click", send.Edit({ text: "Call back" }))
        .children(ChartUI.render(h.reads.note, text) || "Add note"),
    })
    return { Ticket, Notes }
  })
  const panels = new Map([
    ["42", yield* bind("42")], ["99", yield* bind("99")],
  ])
  return Html.component({
    name: "Tickets", props: Schema.Struct({ route: Routes }),
    model: Routes, message: Routes, restore: false,
  }).make({
    init: $ => $.props.route,
    subscriptions: ({ model }) => [
      Router.subscription(Routes, model, route => route),
    ],
    update: (_, route) => route,
    view(h, route) {
      if (route._tag === "Inbox") return h.main("Inbox")
      const panel = panels.get(route.params.id)
      if (!panel) return h.main("Unknown ticket")
      return h.main(
        panel.Ticket(h, { key: "ticket-" + route.params.id, props: {} }),
        route._tag === "Notes" &&
          panel.Notes(h, { key: "notes-" + route.params.id, props: {} }),
      )
    },
  })
})`,
        },
        {
          _tag: "Paragraph",
          text: "Because `ChartUI.view` captures its source at definition time, changing a component `key` alone cannot retarget a bound client. When navigating directly from `/tickets/42/notes` to `/tickets/99/notes`, both bind the view source for `route.params.id` (Ticket `99` and `draft-99`) and key the panel by `notes-${route.params.id}` so the leaving view unmounts its ticket `42` subscription cleanly while `draft-42` stays intact in the shared engine.",
        },
        {
          _tag: "Paragraph",
          text: "See [Effect UI & ChartUI](/docs/effect-ui/overview) for the full `ChartUI.mounted` vs. `ChartUI.view` contract and [Views & RPC](/docs/views-and-rpc/overview) for serving `TicketSurface` over WebSocket or HTTP.",
        },
      ],
    },
    {
      id: "ssr-and-hydration",
      heading: "Match SSR output and resume live Views on hydration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Server rendering and client hydration stay consistent when both ends decode the URL through the same `Route.union` and hand off only authorized `View` frames.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Server pass (`Router.static` + `HtmlServer.renderToHtml`).",
              detail:
                "Provide `Router.static({ routes: Routes, url })` for the incoming request URL and render with `HtmlServer.renderToHtml(app, props)`. Each `fromView` query reads the first positioned frame (`{ position: { chart, instance, seq }, value }`) and closes the stream. Serialize the rendered state with `HtmlServer.serializeState`. Any `ChartUI.mounted` child defers startup on the server (`births: 0`), so ephemeral tab-local charts never run during SSR.",
            },
            {
              lead: "Browser pass (`BrowserRouter.layer` + `Router.subscription` + `HtmlHydrate.hydrateEffect`).",
              detail:
                "Build `BrowserRouter.layer({ routes: Routes, window, restore: false })` once for the document, read the initial route with `Router.props(Routes)`, subscribe to subsequent navigations with `Router.subscription` so Back and link clicks update your rendered model, call `HtmlHydrate.hydrateEffect(app, Effect.succeed({ route }), container, state)`, and `yield* root.adopted`.",
            },
            {
              lead: "Causal resume and immediate failure hiding.",
              detail:
                "When `fromView` decodes the hydrated state, it captures `position.seq` as its session floor and opens `observeView` with `after: { chart, instance, seq }`. If the server committed `#3` while HTML was in flight, the live stream delivers `#3` and patches the adopted DOM node in place without re-reading from `#1`. When the first browser stream fails or a live stream delivers an authorization refusal (`AccessDenied`), `ChartUI.render` immediately hides the previous value rather than leaving stale HTML on screen.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Run the SSR and hydration pipeline below. Each scenario renders Ticket 42 in your browser. When the URLs match, `HtmlHydrate.hydrateEffect` adopts the HTML in a detached container. The example decodes the client URL with `Routes.parse` so you can change the URL without leaving this page.",
        },
        {
          _tag: "Explorable",
          ...nestedRoutingExplorables.hydration,
          outcome:
            "`HtmlServer.renderToHtml` renders `/tickets/42/notes?filter=mine` with `ChartUI.mounted` server births at `0` and serializes the `View` frame at `seq: 2`. `HtmlHydrate.hydrateEffect` adopts the same DOM node, resumes `observeView` with `after.seq = 2` (picking up an in-flight `#3` commit in place), boots the `ChartUI.mounted` draft once on the client (`births: 1`), and hides stale SSR values immediately if the first browser stream fails.",
        },
      ],
    },
    {
      id: "common-mistakes",
      heading: "Common mistakes when mixing routing and charts",
      blocks: [
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Mirroring workflow state into URL search params.",
              detail:
                "Query parameters belong to navigation and view filters (`?filter=mine`), not authoritative ticket status. Putting `assignee` or `status` in the URL can make Back show an outdated assignment. Keep `TicketChart` as the single owner behind `View.make`.",
            },
            {
              lead: "Building `BrowserRouter.layer` more than once.",
              detail:
                "Each `BrowserRouter.layer` installs its own `popstate` listener. Build it once in the document's root scope and share it across the app.",
            },
            {
              lead: "Trusting SSR HTML after a failed browser stream.",
              detail:
                "A value decoded from `HtmlServer.serializeState` has no client outage grace period. When the first browser stream fails or a stream delivers `AccessDenied`, `ChartUI.render` switches straight to `failure` so unverified or refused data never lingers on screen.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "For choosing the right backing engine for each lifetime, see [Choose an Engine](/docs/run-and-observe/choose-an-engine) and [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery).",
        },
      ],
    },
  ],
})
