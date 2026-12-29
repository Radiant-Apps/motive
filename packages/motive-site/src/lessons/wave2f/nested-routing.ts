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
  opening: [
    "When someone asks how to structure a multi-page app with Motive, the main mistake to avoid is putting the URL, an unsaved form draft, and a server workflow into the same state container. They change at different rates and die at different moments. Split them into three independent owners instead.",
  ],
  proseSections: [
    {
      id: "three-lifetimes",
      heading: "Give each concern its own lifetime",
      blocks: [
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "URL and tab navigation stay per-tab.",
              detail:
                "Motive `0.1.3` does not ship a dedicated router package. URL parsing and browser history live in `effect/ui` and `effect/ui/html`. Define your routes with `Route.union` and `Route.make`, provide one `BrowserRouter.layer` at the document root, and let the URL hold only navigation coordinates like `id` and `filter`. If your tab needs explicit navigation transitions or a local history stack, run a small in-memory navigation state machine inside the tab shell. Pressing Back changes which view component is mounted.",
            },
            {
              lead: "Unsaved drafts live wherever their survival rule requires.",
              detail:
                "In `@radiantops/motive-ui-effect`, you choose a chart's lifetime by how you bind it. If an unsaved note should survive pressing Back out of `/tickets/42/notes`, keep `DraftChart` outside the route component on a tab-level engine (or inside `@radiantops/motive-browser`'s `BrowserStatechartEngine` + `IndexedDbStorage` if it should also survive reloads and sync across tabs), keyed as `Statechart.id(\"draft-42\")`, and bind the Notes page with `ChartUI.view` and `fromClient`. When the user presses Back, the Notes component unmounts and drops its observation stream, while `DraftChart` stays `Running` with the typed text intact. If a panel is deliberately throwaway (like a filter drawer or a reset-on-leave scratchpad), bind it with `ChartUI.mounted` instead. Each mount gets its own private `StatechartEngine.layerMemory` that interrupts on unmount.",
            },
            {
              lead: "Durable server work stays on the server behind `View`.",
              detail:
                "`TicketChart` runs on the server (for example on `ClusterStatechartEngine` or a Node SQL engine). Use `View.make` to choose the projections and commands, and authorize access on the server. The browser borrows a `View` handle via `fromView` and renders it with `ChartUI.view`. Pressing Back from `/tickets/42/notes` to `/tickets/42` or `/tickets` tears down the page's `View` subscription, while `TicketChart` keeps running on the server with its assignee, reminders, and history untouched.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Concern", "Owner", "Motive `0.1.3` API", "On Back navigation", "On page reload"],
          rows: [
            [
              "URL & active view",
              "Browser tab",
              "`Route.union`, `BrowserRouter.layer`, optional tab `NavigationChart`",
              "Pops the history entry and swaps the mounted view",
              "Re-decodes from `window.location`",
            ],
            [
              "Throwaway panel state",
              "Route component scope",
              "`ChartUI.mounted` with open `chart.toLayer()`",
              "Unmount closes scope and calls `client.interrupt`",
              "Starts fresh on client mount (`births: 0` during SSR)",
            ],
            [
              "Active unsaved draft",
              "Tab shell or browser `SharedWorker`",
              "`ChartUI.view` + `fromClient` on tab engine or `BrowserStatechartEngine`",
              "Drops the view subscription. `DraftChart` stays `Running`",
              "Survives reload and shares across tabs with `IndexedDbStorage`",
            ],
            [
              "Durable ticket workflow",
              "Server engine",
              "`View.make` + `fromView` + `ChartUI.view`",
              "Drops the `View` subscription. `TicketChart` stays `Running`",
              "Resumes live `View` stream from SSR `seq` floor",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Try all three engines together below. The example models the shared worker and server with separate in-memory engines, so a reload resets the example. Click `Type note`, assign Ticket 42, and press `Back` with `Draft owner` set to `Shared worker (ChartUI.view)`. The URL pops from `/tickets/42/notes?filter=mine` to `/tickets/42`. Ticket 42 stays `Assigned` and your draft survives when you open Notes again. Switch to `Route scope (ChartUI.mounted)`, type a note, and press `Back` again. The route unmount interrupts the draft. Reopen Notes and it starts at `Clean`.",
        },
        {
          _tag: "Explorable",
          ...nestedRoutingExplorables.lifetimes,
          outcome:
            'Pressing Back pops the real route stack on `NavigationChart` and unmounts the Notes view without touching the server `TicketChart` (`Running #2`, `Assigned("Sam")`). With `ChartUI.view`, `DraftChart` stays `Running` (`Dirty`) across Back. With `ChartUI.mounted`, unmounting the Notes route interrupts the private `DraftChart` instance so reopening Notes starts fresh at `Clean #1`.',
        },
      ],
    },
    {
      id: "wiring-the-routes",
      heading: "Wire routes, views, and lifetimes in 0.1.3",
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
          expand: true,
        },
        {
          _tag: "Paragraph",
          text: "In `@radiantops/motive-ui-effect`, how you bind the draft determines whether it survives Back.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Keep the draft alive across Back.",
              detail:
                "Start `DraftChart` on a resident engine (in the tab shell or in a `SharedWorker` via `BrowserStatechartEngine`), wrap its client with `fromClient(draftClient)`, and pass that source into `ChartUI.view`. Unmounting the Notes view cancels only the observation stream.",
            },
            {
              lead: "Reset on unmount.",
              detail:
                "Pass `DraftChart` and its open `DraftChart.toLayer()` directly into `ChartUI.mounted`. `ChartUI.mounted` creates a private `StatechartEngine.layerMemory` per mount, defers birth on the server (`births: 0`), and calls `client.interrupt` when the route unmounts.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Always key the rendered route panel by the ticket identifier (for example `key: "notes-" + route.params.id`). If the user navigates directly from `/tickets/42/notes` to `/tickets/99/notes`, the key change unmounts ticket 42\'s view scope and opens a fresh subscription bound to `draft-99` and Ticket `99`, leaving `draft-42` untouched in the shared engine.',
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
              lead: "Browser pass (`BrowserRouter.layer` + `HtmlHydrate.hydrateEffect`).",
              detail:
                "Build `BrowserRouter.layer({ routes: Routes, window, restore: false })` once for the document, read the initial route with `Router.props(Routes)`, call `HtmlHydrate.hydrateEffect(app, Effect.succeed({ route }), container, state)`, and `yield* root.adopted`.",
            },
            {
              lead: "Causal resume and immediate failure hiding.",
              detail:
                "When `fromView` decodes the hydrated state, it captures `position.seq` as its session floor and opens `observeView` with `after: { chart, instance, seq }`. If the server committed `#3` while HTML was in flight, the live stream delivers `#3` and patches the adopted DOM node in place without re-reading from `#1`. If that first browser stream fails or authorization is revoked, `ChartUI.render` immediately hides the server's value.",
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
              lead: "Using `ChartUI.mounted` for drafts that should outlive Back.",
              detail:
                "`ChartUI.mounted` owns a private engine scoped to the mounted component and interrupts it on unmount. If a user types half a note, hits Back to check Ticket 42's detail view, and returns, a `ChartUI.mounted` draft is gone. Host persistent drafts on a tab-shell engine or `BrowserStatechartEngine` and connect with `ChartUI.view` + `fromClient`.",
            },
            {
              lead: "Building `BrowserRouter.layer` more than once.",
              detail:
                "Each `BrowserRouter.layer` installs its own `popstate` listener. Build it once in the document's root scope and share it across the app, just as `hydrateSiteApp` does for the Motive site itself.",
            },
            {
              lead: "Trusting SSR HTML after a failed browser stream.",
              detail:
                "A value decoded from `HtmlServer.serializeState` has no client outage grace period. When the first client `observeView` fails or returns `AccessDenied`, `ChartUI.render` switches straight to `failure` so unauthorized or disconnected data never lingers on screen.",
            },
            {
              lead: "Forgetting to key ticket sub-views by `route.params.id`.",
              detail:
                "Navigating from `/tickets/42/notes` to `/tickets/99/notes` stays on the same `Notes` route variant. Key the panel by ticket ID so the leaving view unsubscribes from ticket `42` and opens a clean binding for ticket `99`.",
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
