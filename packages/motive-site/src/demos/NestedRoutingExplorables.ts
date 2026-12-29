import { Cause, Effect, Layer, Queue, Schema, Stream, type Scope } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { hydrateTicket, initialServer, serverPass } from "./nestedRouting/hydration.js"
import { createRoutingSession, detailUrl, notesUrl, type RoutingFrame } from "./nestedRouting/model.js"
import { Routes, type AppRoute } from "./nestedRouting/routesAndSurface.js"
import { styles } from "./nestedRouting/styles.js"

type UI = SiteView<string>
type Content = View.Content<string>
type Draw = (h: UI) => Content
type Panel = Pick<Explorable, "title" | "render">

// A command stream owns the session. Reset replaces that stream and exiting
// the page closes it. The static preview owns no subscriptions or engines.
function instrument<E, F>(
  id: string,
  title: string,
  preview: () => Draw,
  open: Effect.Effect<(action: string) => Effect.Effect<Draw, E>, F, Scope.Scope>,
): Panel {
  class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>("RoutingFrame/" + id)({}) {
    draw = preview()
    readonly inbox = Effect.runSync(Queue.bounded<string>(1))
    error?: string
  }
  // Start in update, after hydration has chosen the cursor that owns clicks.
  class Start extends Command.Service<Start>()("motive-site/start/" + id, {
    args: {},
    success: Schema.Literal("open"),
  }) {}
  class Run extends Command.Service<Run>()("motive-site/" + id, {
    args: { frame: Frame },
    success: Schema.String,
    stream: true,
    mode: "switch",
  }) {}
  const live = Run.toLayer(({ frame }) =>
    Stream.unwrap(
      Effect.map(open, (dispatch) =>
        Stream.fromQueue(frame.inbox).pipe(
          Stream.mapEffect(dispatch),
          Stream.map((draw) => {
            frame.draw = draw
            return "updated"
          }),
        ),
      ),
    ).pipe(
      Stream.catchCause((cause) => {
        frame.error = Cause.pretty(cause)
        return Stream.succeed("updated")
      }),
    ),
  )
  const Panel = Component.provide(
    Html.component({
      name: "NestedRouting-" + id,
      props: Schema.Struct({}),
      model: Schema.Struct({ frame: Frame, busy: Schema.Boolean }),
      message: Schema.String,
      restore: false,
    }).make({
      init: ($) => $.set({ frame: new Frame(), busy: true }).run(Start.make({})),
      update($, event) {
        if (event === "updated") return { ...$.model, busy: false }
        if (event === "open" || event === "Reset") {
          const frame = event === "open" ? $.model.frame : new Frame()
          Queue.offerUnsafe(frame.inbox, "start")
          return $.set({ frame, busy: true }).run(Run.make({ frame }))
        }
        const { frame, busy } = $.model
        if (busy || !Queue.offerUnsafe(frame.inbox, event)) return $.model
        return { frame, busy: true }
      },
      head: () => (id === "routing-lifetimes" ? [HtmlHead.style(styles)] : []),
      view(h, { frame, busy }) {
        return h.section
          .class("nr-instrument")
          .attrs({ "data-explorable": id, "aria-label": title })
          .children(
            h.div.class("nr-bar", "nr-heading").children(h.h3(title), button(h, "Reset", "Reset")),
            frame.error
              ? h.div.attr("role", "alert").children(frame.error)
              : h.div.attr("aria-busy", busy ? "true" : "false").children(frame.draw(h)),
          )
      },
    }),
    Layer.merge(
      live,
      Start.toLayer(() => Effect.succeed("open" as const)),
    ),
  )
  return { title, render: (h, key) => Panel(h, { key, props: {} }) }
}
function button(h: UI, command: string, label: string, enabled = true, pressed?: boolean) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}
function fact(h: UI, label: string, value: string, tone?: "ok" | "warn" | "error") {
  return h.div.class("nr-fact").children(h.dt(label), h.dd.attr("data-tone", tone).children(value))
}
function lane(h: UI, title: string, status: string, ...content: Content[]) {
  return h.div
    .class("nr-lane")
    .children(
      h.div
        .class("nr-top")
        .children(
          h.strong(title),
          h.span.attr("data-tone", status.startsWith("Running") ? "ok" : "warn").children(status),
        ),
      ...content,
    )
}
const bar = (h: UI, ...items: Content[]) => h.div.class("nr-bar").children(...items)
function lifetimes(s: RoutingFrame): Draw {
  return (h) => {
    const { route, history } = s.tab
    const notes = route._tag === "TicketNotes"
    const view = notes
      ? "NotesView(" + s.id + ")"
      : route._tag === "TicketDetail"
        ? "DetailView(" + s.id + ")"
        : "InboxView"
    const shared = s.owner === "shared"
    const url = history.at(-1)!
    const paused = s.ticketPath === "Paused"
    const attached = s.ticketSubscribers > 0
    const nav = (href: string, label: string) => button(h, href, label, href !== url)
    return h.div.children(
      h.div
        .class("nr-controls")
        .children(
          h.div
            .class("nr-bar", "nr-location")
            .children(button(h, "back", "Back", history.length > 1), h.code(url)),
          bar(
            h,
            nav(Routes.Inbox.href(), "Inbox"),
            nav(detailUrl, "Ticket #42"),
            nav(notesUrl("42"), "Notes #42"),
            nav(notesUrl("99"), "Notes #99"),
            notes ? button(h, "filter", "Filter: " + route.filter) : h.span(""),
          ),
        ),
      h.div
        .class("nr-owner", "nr-bar")
        .attrs({ role: "group", "aria-label": "Draft owner" })
        .children(
          h.strong("Draft owner"),
          button(h, "shared", "Shared worker (ChartUI.view)", true, shared),
          button(h, "route", "Route scope (ChartUI.mounted)", true, !shared),
        ),
      h.div
        .class("nr-lanes")
        .children(
          lane(
            h,
            "Tab router",
            s.tab.status,
            h.dl
              .attr("role", "status")
              .children(
                fact(h, "NavigationChart", "Navigation → " + route._tag),
                fact(h, "Mounted view", view),
                fact(h, "History", history.join(" → ")),
              ),
          ),
          lane(
            h,
            "Unsaved draft",
            s.draftStatus,
            h.dl
              .attr("role", "status")
              .children(
                fact(
                  h,
                  "DraftChart · " + (shared ? "shared" : "route scope"),
                  s.leaf?._tag ?? "Released",
                  s.leaf?._tag === "Dirty" ? "warn" : undefined,
                ),
                fact(h, "View subscription", s.draftSubscribers + " · " + (notes ? "active" : "unmounted")),
                s.leaf?._tag === "Dirty" &&
                  fact(
                    h,
                    "Note",
                    s.leaf.text + " · " + s.leaf.edits + (s.leaf.edits === 1 ? " edit" : " edits"),
                  ),
              ),
            bar(
              h,
              button(h, "type", "Type note", notes),
              button(h, "clear", "Clear draft", notes && s.leaf?._tag === "Dirty"),
            ),
          ),
          lane(
            h,
            "Server ticket #" + s.id,
            s.ticketStatus,
            h.dl
              .attr("role", "status")
              .children(
                fact(h, "TicketChart", "Ticket → " + s.ticketPath.replaceAll(".", " → ")),
                fact(
                  h,
                  "View subscription",
                  s.ticketSubscribers + " · " + (attached ? view : "dropped on Inbox"),
                ),
                fact(h, "Last receipt and read", s.receipt ?? "No commands yet"),
              ),
            bar(
              h,
              button(h, "assign", 'Assign("Sam")', attached && !paused),
              button(h, "pause", 'Pause("waiting")', attached && !paused),
              button(h, "resume", "Resume", attached && paused),
            ),
          ),
        ),
    )
  }
}
type Server = Effect.Success<typeof initialServer> & Partial<Effect.Success<typeof serverPass>>
type Handoff = Effect.Success<ReturnType<typeof hydrateTicket>>
function routeLabel(route: AppRoute) {
  return route._tag === "Inbox"
    ? "Inbox"
    : route._tag +
        ' { id: "' +
        route.params.id +
        '"' +
        (route._tag === "Notes" ? ', filter: "' + route.search.filter + '"' : "") +
        " }"
}
function hydration(server: Server, result?: Handoff): Draw {
  return (h) => {
    const browser = result?.browser
    const scenario = (id: string, label: string) => button(h, id, label, true, result?.scenario === id)
    const snippet = server.html?.match(/<span data-ticket-banner[^>]*>[^<]*<\/span>/u)?.[0]
    return h.div.children(
      h.div
        .class("nr-bar", "nr-scenarios")
        .attrs({ role: "group", "aria-label": "Hydration scenario" })
        .children(
          scenario("match", "Hydrate matching URL"),
          scenario("advance", "Advance server to #3 before hydrate"),
          scenario("fail", "Fail first browser stream"),
          scenario("mismatch", "Mismatch client URL (/tickets/42)"),
        ),
      h.div
        .class("nr-pair")
        .attr("role", "status")
        .children(
          lane(
            h,
            "Server pass",
            "Router.static",
            h.dl.children(
              fact(h, "SSR route", routeLabel(server.route)),
              fact(h, "HtmlServer.renderToHtml", snippet ?? "Banner: " + server.who),
              fact(
                h,
                server.html ? "Serialized View floor" : "Positioned View",
                JSON.stringify(server.position),
              ),
              fact(
                h,
                "ChartUI.mounted births",
                server.births === undefined ? "Deferred" : String(server.births),
              ),
            ),
          ),
          lane(
            h,
            "Browser pass",
            "HtmlHydrate.hydrateEffect",
            h.dl.children(
              result ? fact(h, "Client route", routeLabel(result.route)) : fact(h, "URL", notesUrl("42")),
              browser
                ? [
                    fact(h, "DOM node adopted", String(browser.adopted), browser.adopted ? "ok" : "error"),
                    fact(h, "observeView(after)", "seq: " + browser.after),
                    fact(h, "ChartUI.mounted births", String(browser.births)),
                    fact(
                      h,
                      "Rendered text",
                      browser.text === browser.before
                        ? browser.before
                        : browser.before + " → " + browser.text,
                    ),
                    fact(
                      h,
                      "Live stream",
                      browser.live === undefined ? "Error · RuntimeStopped" : "OK · #" + browser.live,
                      browser.live === undefined ? "error" : "ok",
                    ),
                  ]
                : result
                  ? fact(
                      h,
                      "Hydration skipped",
                      "Server: " + server.route._tag + " · Client: " + result.route._tag,
                      "warn",
                    )
                  : fact(h, "Hydration", "Choose a scenario"),
            ),
          ),
        ),
    )
  }
}
export const nestedRoutingExplorables = {
  lifetimes: instrument(
    "routing-lifetimes",
    "Three Lifetimes, One Back Button",
    () =>
      lifetimes(
        Effect.runSync(
          createRoutingSession.pipe(
            Effect.flatMap((session) => session.read),
            Effect.scoped,
          ),
        ),
      ),
    Effect.map(
      createRoutingSession,
      (session) => (action: string) =>
        Effect.map(action === "start" ? session.read : session.dispatch(action), lifetimes),
    ),
  ),
  hydration: instrument(
    "routing-hydration",
    "SSR Snapshot & Hydration Handoff",
    () => hydration(Effect.runSync(initialServer)),
    Effect.succeed((action: string) =>
      action === "start"
        ? Effect.map(serverPass, (server) => hydration(server))
        : Effect.map(hydrateTicket(action), (result) => hydration(result.server, result)),
    ),
  ),
}
