import { Simulator } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Result, Scope } from "effect"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import { Assign, PageChart, Routes, TicketChart, mountPage, pageLive } from "./charts/routes.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

function mount() {
  const scope = Scope.makeUnsafe()
  const services = Effect.runSync(Layer.buildWithScope(pageLive, scope))
  const page = Effect.runSync(Effect.provide(mountPage, services))
  return { scope, page }
}
function close(local: ReturnType<typeof mount> | undefined) {
  if (local) Effect.runSync(Scope.close(local.scope, Exit.void))
}
function start(): {
  ticket: Simulator.Simulator<typeof TicketChart>
  local: ReturnType<typeof mount> | undefined
} {
  const ticket = Effect.runSync(Simulator.make(TicketChart, { name: "42" }))
  return { ticket, local: mount() }
}
const createRuntime = experiment(
  start,
  ({ ticket, local }) => {
    const url = local ? "/tickets/42/notes?filter=mine" : "/tickets/42"
    const route = Option.getOrThrow(Routes.parse(url))
    const page = local && Effect.runSync(local.page.snapshot)
    const snapshot = evidence(
      ticket,
      [
        action("type", "Type note", "send", !!page?.configuration.includes("Clean")),
        action("assign", "Assign ticket", "send", ticket.snapshot.configuration.includes("Open")),
        action("back", "Back", "preset", !!local),
        action("open", "Open notes", "preset", !local),
      ],
      [
        readout("URL", Routes.print(route)),
        readout("Page", page?.configuration.at(-1) ?? "released"),
        readout("Ticket", ticket.snapshot.configuration.at(-1) + " #" + ticket.snapshot.seq),
      ],
    )
    return { ...snapshot, relatedActivePaths: { [PageChart.name]: page?.configuration ?? [] } }
  },
  (state, id) => {
    if (id === "back") {
      close(state.local)
      return { ...state, local: undefined }
    }
    if (id === "open") return { ...state, local: mount() }
    if (id === "assign")
      return { ...state, ticket: Result.getOrThrow(state.ticket.send(Assign.make({ assignee: "Sam" }))) }
    Effect.runSync(state.local!.page.send.TypeNote())
    return state
  },
  (state) => close(state.local),
)

export const routing = defineLesson({
  id: "recipes/nested-routing",
  title: "Nested Routing",
  examplePrefix: "nested-routing",
  deck: "Scope local page drafts to the active route while keeping durable server state independent across Back navigation and SSR hydration.",
  summary:
    "Type a local note, assign Ticket 42, navigate Back to dispose the notes scope, and verify the ticket stays Assigned.",
  keywords: ["routing", "SSR", "hydration", "Back"],
  symbols: [
    "Route.union",
    "Route.make",
    "BrowserRouter.layer",
    "Router.static",
    "HtmlHydrate.hydrateEffect",
  ],
  diagnostics: [],
  beats: [
    {
      source: sources.routes,
      focus: ['Route.make("/tickets/:id/notes"'],
      title: "Page-scoped draft vs. durable server ticket",
      body: "Click `Type note`, `Assign ticket`, and `Back`, then `Open notes`. Navigating away closes the notes page scope so the draft resets to `Clean`, while Ticket 42 remains `Assigned #2`.",
      chart: TicketChart,
      relatedCharts: [PageChart],
      createRuntime,
    },
  ],
  proseSections: [
    {
      id: "owner",
      heading: "Separating URL routes, page state, and domain instances",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Route.union` and `Route.make` decode the URL path and query params, selecting which page and ticket ID to show without duplicating ticket state in the URL.",
        },
        {
          _tag: "Paragraph",
          text: "Provide one `BrowserRouter.layer` from `effect/ui/html` for the document. When navigating away, the unmounting view closes its local page chart scope and drops its remote `View` subscription while the server keeps running the ticket.",
        },
      ],
    },
    {
      id: "hydrate",
      heading: "Matching SSR output during client hydration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Provide `Router.static` with the request URL on the server and serialize the rendered snapshot. In the browser, build `BrowserRouter.layer` once, read `Router.props` with the same `Route.union`, call `HtmlHydrate.hydrateEffect`, and wait for hydration to complete before treating the page as interactive.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Assign ticket`, then `Back`.",
      expected: "`Page` is `released`, `Ticket` stays `Assigned #2`, and `URL` is `/tickets/42`.",
      check: (s) =>
        valueOf(s, "Page") === "released" &&
        valueOf(s, "Ticket") === "Assigned #2" &&
        valueOf(s, "URL") === "/tickets/42",
    },
  ],
})
