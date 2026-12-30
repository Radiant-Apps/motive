import { Cause, Effect, Layer, Queue, Schema, Stream, type Scope } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
export type UI = SiteView<string>
export type Content = View.Content<string>
export type Draw = (h: UI) => View.Content<string, AtomRegistry.AtomRegistry>
type Panel = Pick<Explorable, "title" | "render">

// A command stream owns the session. Reset replaces that stream and exiting
// the page closes it. The static preview owns no subscriptions or engines.
export function instruments(prefix: string, css: string, first: string, styles: string) {
  return function instrument<E, F>(
    id: string,
    title: string,
    preview: () => Draw,
    open: (
      notify: (event: string) => Effect.Effect<void>,
    ) => Effect.Effect<(action: string) => Effect.Effect<Draw, E>, F, Scope.Scope>,
  ): Panel {
    class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>(prefix + "Frame/" + id)({}) {
      draw = preview()
      generation = 0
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
        name: prefix + "-" + id,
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
            if (event === "Reset") frame.generation = $.model.frame.generation + 1
            Queue.offerUnsafe(frame.inbox, "start")
            return $.set({ frame, busy: true }).run(Run.make({ frame }))
          }
          const { frame, busy } = $.model
          if (busy || !Queue.offerUnsafe(frame.inbox, event)) return $.model
          return { frame, busy: true }
        },
        head: () => (id === first ? [HtmlHead.style(styles)] : []),
        view(h, { frame, busy }) {
          return h.section
            .class(css + "-instrument")
            .attrs({ "data-explorable": id, "aria-label": title })
            .children(
              h.div
                .class(css + "-bar", css + "-heading")
                .children(h.h3(title), button(h, "Reset", "Reset")),
              frame.error
                ? h.div.attr("role", "alert").children(frame.error)
                : h.div
                    .key(String(frame.generation))
                    .attr("aria-busy", busy ? "true" : "false")
                    .children(frame.draw(h)),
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
}
export function button(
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
