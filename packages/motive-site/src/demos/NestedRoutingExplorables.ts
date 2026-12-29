import { Statechart, StatechartEngine } from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { Cause, Effect, Exit, Layer, type Option, Queue, Schema, Stream, type Scope } from "effect"
import { type AsyncResult, AtomRegistry } from "effect/reactivity"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { hydrateTicket, initialServer, serverPass } from "./nestedRouting/hydration.js"
import {
  createRoutingSession,
  DraftChart,
  detailUrl,
  notesUrl,
  spacedJson,
  type RoutingFrame,
} from "./nestedRouting/model.js"
import { Routes, type AppRoute } from "./nestedRouting/routesAndSurface.js"
import { styles } from "./nestedRouting/styles.js"

type UI = SiteView<string>
type Content = View.Content<string>
type Draw = (h: UI) => View.Content<string, AtomRegistry.AtomRegistry>
type Panel = Pick<Explorable, "title" | "render">

// A command stream owns the session. Reset replaces that stream and exiting
// the page closes it. The static preview owns no subscriptions or engines.
function instrument<E, F>(
  id: string,
  title: string,
  preview: () => Draw,
  open: (
    notify: (event: string) => Effect.Effect<void>,
  ) => Effect.Effect<(action: string) => Effect.Effect<Draw, E>, F, Scope.Scope>,
): Panel {
  class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>("RoutingFrame/" + id)({}) {
    draw = preview()
    // One navigation, the editor's send result and its release can coincide.
    readonly inbox = Effect.runSync(Queue.bounded<string>(3))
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
      Effect.map(
        open((event) =>
          Effect.sync(() => {
            Queue.offerUnsafe(frame.inbox, event)
          }),
        ),
        (dispatch) =>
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
    Layer.mergeAll(
      AtomRegistry.layer,
      live,
      Start.toLayer(() => Effect.succeed("open" as const)),
    ),
  )
  return { title, render: (h, key) => Panel(h, { key, props: {} }) }
}
function button(
  h: UI,
  command: string,
  label: string,
  enabled = true,
  pressed?: boolean,
  current?: boolean,
) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-current": current ? "page" : undefined,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", () => (current ? undefined : command))
    .children(label)
}
type Tone = "neutral" | "ok" | "warn" | "error"
function fact<M>(h: SiteView<M>, label: string, value: string | View.Content<M>, tone?: Tone) {
  return h.div.class("nr-fact").children(h.dt(label), h.dd.attr("data-tone", tone).children(value))
}
function lane<M>(
  h: SiteView<M>,
  title: string,
  status: string,
  tone: Tone = "neutral",
  ...content: View.Content<M>[]
) {
  return h.div
    .class("nr-lane")
    .children(
      h.div.class("nr-top").children(h.strong(title), h.span.attr("data-tone", tone).children(status)),
      ...content,
    )
}
const bar = (h: UI, ...items: Content[]) => h.div.class("nr-bar").children(...items)
const summary = (h: UI, text: string) => h.div.class("nr-summary").attr("role", "status").children(text)

function draftLane<M>(
  h: SiteView<M>,
  shared: boolean,
  status: string,
  leaf?: RoutingFrame["leaf"],
  commands?: { type: M; clear: M },
) {
  const type = h.button.attrs({ type: "button", "data-command": "type" })
  const clear = h.button.attrs({ type: "button", "data-command": "clear" })
  return lane(
    h,
    "Unsaved draft",
    status,
    leaf ? "ok" : "neutral",
    h.dl.children(
      fact(
        h,
        "DraftChart · " + (shared ? "shared" : "route scope"),
        leaf?._tag ?? "Released",
        leaf?._tag === "Dirty" ? "warn" : undefined,
      ),
      fact(h, "View subscription", commands ? "Active" : "Unmounted"),
      leaf?._tag === "Dirty" &&
        fact(h, "Note", leaf.text + " · " + leaf.edits + (leaf.edits === 1 ? " edit" : " edits")),
    ),
    h.div
      .class("nr-bar")
      .children(
        (commands ? type.on("click", commands.type) : type.disabled(true)).children("Type note"),
        (commands ? clear.on("click", commands.clear) : clear)
          .disabled(!commands || leaf?._tag !== "Dirty")
          .children("Clear draft"),
      ),
  )
}

const note = DraftChart.select()
function editorView<M>(
  h: SiteView<M>,
  read: AsyncResult.AsyncResult<Option.Option<Statechart.Selected<typeof note>>, unknown>,
  shared: boolean,
  commands: { type: M; clear: M },
) {
  return ChartUI.render(read, {
    initial: () => h.div.class("nr-lane").children("Opening draft…"),
    failure: () => h.div.class("nr-lane").children("Draft unavailable"),
    absent: () => h.div.class("nr-lane").children("Draft absent"),
    present: ({ substate }) => draftLane(h, shared, "Running", substate, commands),
  })
}
function notesPanel(s: RoutingFrame, notify: (event: string) => Effect.Effect<void>): Draw {
  const id = Statechart.id("draft-" + s.id)
  const onResult = (exit: Exit.Exit<unknown, unknown>, message: { address: string }) =>
    notify(Exit.isFailure(exit) ? "failed" : message.address === "TypeNote" ? "typed" : "cleared")
  const fields = { text: "Call customer after deploy" }
  const source = s.draft && fromClient(s.draft)
  // This observer runs after ChartUI's own interrupt finalizer. It never
  // starts or stops a draft, and reports the engine's actual terminal frame.
  const observeRelease = Layer.effectDiscard(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          const last = yield* Effect.orDie(engine.snapshot(DraftChart.name, id))
          yield* notify("released:" + last._tag + " #" + last.seq)
        }),
      )
    }),
  )
  const Notes = source
    ? ChartUI.view({
        name: "ResidentNotes",
        chart: source,
        reads: { note: source.observe(note) },
        onResult,
        view: (h, send) =>
          editorView(h, h.reads.note, true, { type: send.TypeNote(fields), clear: send.ClearDraft() }),
      })
    : ChartUI.mounted({
        name: "RouteNotes",
        chart: DraftChart,
        id,
        input: { ticketId: s.id },
        layer: Layer.merge(DraftChart.toLayer(), observeRelease),
        reads: { note },
        onResult,
        view: (h, send) =>
          editorView(h, h.reads.note, false, { type: send.TypeNote(fields), clear: send.ClearDraft() }),
      })
  return (h) => Notes(h, { key: "notes-" + s.owner + "-" + s.id, props: {} })
}

function delta(s: RoutingFrame, action: string) {
  const url = s.tab.history.at(-1)!
  const ticket = "Ticket #" + s.id
  switch (action) {
    case "start":
      return "Notes #" + s.id + " opened with the resident draft."
    case "typed":
      return "Note added to draft-" + s.id + "."
    case "cleared":
      return "Draft cleared for " + ticket + "."
    case "failed":
      return "Draft update failed for " + ticket + "."
    case "assign":
      return ticket + " assigned to " + s.assignee + "."
    case "pause":
      return ticket + " paused."
    case "resume":
      return ticket + " resumed in " + s.ticketPath.split(".").at(-1) + "."
    case "filter":
      return "Filter changed to " + url + "."
    case "route":
      return "Route scope selected. Leaving Notes releases this draft."
    case "shared":
      return "Resident draft selected for " + ticket + "."
    default: {
      const draft = s.leaf
        ? "resident draft " + s.leaf._tag
        : s.tab.route._tag === "TicketNotes"
          ? "new route draft"
          : "route draft unmounted"
      return (
        (action === "back" ? "Back to " : "Opened ") +
        url +
        " · " +
        draft +
        " · " +
        ticket +
        " " +
        s.ticketPath.split(".").at(-1) +
        "."
      )
    }
  }
}
function lifetimes(s: RoutingFrame, action = "start", editor?: Draw): Draw {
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
    const nav = (href: string, label: string) => button(h, href, label, true, undefined, href === url)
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
            nav(notes && s.id === "42" ? url : notesUrl("42"), "Notes #42"),
            nav(notes && s.id === "99" ? url : notesUrl("99"), "Notes #99"),
            ...(notes ? [button(h, "filter", "Filter: " + route.filter)] : []),
          ),
        ),
      h.div
        .class("nr-owner", "nr-bar")
        .attrs({ role: "group", "aria-label": "Draft owner" })
        .children(
          h.strong("Draft owner"),
          button(h, "shared", "Resident (ChartUI.view)", true, shared),
          button(h, "route", "Route scope (ChartUI.mounted)", true, !shared),
        ),
      h.div
        .class("nr-lanes")
        .children(
          lane(
            h,
            "Tab router",
            s.tab.status,
            "ok",
            h.dl.children(
              fact(h, "NavigationChart", "Navigation → " + route._tag),
              fact(h, "Mounted view", view),
              fact(h, "History", history.join(" → ")),
            ),
          ),
          editor ? editor(h) : draftLane(h, shared, s.draftStatus, s.leaf),
          lane(
            h,
            "Server ticket #" + s.id,
            s.ticketStatus,
            "ok",
            h.dl.children(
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
              button(
                h,
                "assign",
                s.assignee === "Sam" ? "Reassign Ada" : "Assign Sam",
                attached && !paused,
              ),
              button(h, "pause", "Pause", attached && !paused),
              button(h, "resume", "Resume", attached && paused),
            ),
          ),
        ),
      summary(h, delta(s, action)),
      h.div
        .class("nr-caption")
        .children(
          "The resident draft and server ticket run in tab memory here. Reloading resets the demo.",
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
        .children(
          lane(
            h,
            "Server pass",
            "Router.static",
            "neutral",
            h.dl.children(
              fact(h, "SSR route", routeLabel(server.route)),
              fact(
                h,
                "HtmlServer.renderToHtml",
                snippet
                  ? h.span.children(
                      snippet.split(/(?<=>)(?=.)/u).map((part) => h.span.class("nr-html").children(part)),
                    )
                  : "Banner: " + server.who,
              ),
              fact(
                h,
                server.html ? "Serialized View floor" : "Positioned View",
                spacedJson(server.position),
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
            "neutral",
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
                  : fact(h, "Hydration", "Preparing matching URL…"),
            ),
          ),
        ),
      summary(
        h,
        !result
          ? "Preparing hydration…"
          : !browser
            ? "Different route. Hydration skipped."
            : browser.live === undefined
              ? "Stream failed. The server value is hidden."
              : "Adopted #" + browser.after + " · " + browser.text + " live at #" + browser.live + ".",
      ),
    )
  }
}
export const nestedRoutingExplorables = {
  lifetimes: instrument(
    "routing-lifetimes",
    "Navigation, draft, and server lifetimes",
    () =>
      lifetimes(
        Effect.runSync(
          createRoutingSession.pipe(
            Effect.flatMap((session) => session.read),
            Effect.scoped,
          ),
        ),
      ),
    (notify) =>
      Effect.map(createRoutingSession, (session) => {
        // Reuse a definition during filter and ticket updates. Changing the key
        // and the captured client together gives each Notes visit its own scope.
        let editor: Draw | undefined
        let key: string | undefined
        let previousAction = "start"
        let released: string | undefined
        return (action: string) =>
          Effect.map(
            action.startsWith("released:") || ["start", "typed", "cleared", "failed"].includes(action)
              ? session.read
              : session.dispatch(action),
            (s) => {
              const next = s.tab.route._tag === "TicketNotes" ? s.owner + s.id : undefined
              if (action.startsWith("released:")) {
                if (!next && s.owner === "route") released = action.slice("released:".length)
              } else previousAction = action
              if (s.owner === "shared") released = undefined
              if (next !== key) {
                released = undefined
                key = next
                editor = key ? notesPanel(s, notify) : undefined
              }
              return lifetimes(
                released && s.owner === "route" ? { ...s, draftStatus: released } : s,
                previousAction,
                editor,
              )
            },
          )
      }),
  ),
  hydration: instrument(
    "routing-hydration",
    "SSR Snapshot & Hydration Handoff",
    () => hydration(Effect.runSync(initialServer)),
    () =>
      Effect.succeed((action: string) =>
        Effect.map(hydrateTicket(action === "start" ? "match" : action), (result) =>
          hydration(result.server, result),
        ),
      ),
  ),
}
