import { Cause, Effect, Layer, Queue, Schema, Stream, type Scope } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"

// Keep the button identity stable while carrying its rendered target through the queue.
const Action = Schema.Union([
  Schema.String,
  Schema.Struct({ action: Schema.String, target: Schema.String }),
])
type Message = typeof Action.Type | typeof Updated.Type
export type UI = SiteView<Message>
export type Content = View.Content<Message>
export type Draw = (h: UI) => View.Content<Message, AtomRegistry.AtomRegistry>
type Panel = Pick<Explorable, "title" | "render">
const Result = Schema.Union([
  Schema.String,
  Schema.declare<Draw>((v): v is Draw => typeof v === "function"),
])
const Updated = Schema.Struct({ generation: Schema.Int, command: Schema.Boolean, result: Result })

// A command stream owns the session. Reset replaces that stream and exiting
// the page closes it. The static preview owns no subscriptions or engines.
export function instruments(prefix: string, css: string, first: string, styles: string) {
  return function instrument<E, F>(
    id: string,
    title: string,
    preview: () => Draw,
    open: (
      notify: (event: string) => Effect.Effect<void>,
    ) => Effect.Effect<(action: string, target?: string) => Effect.Effect<Draw, E>, F, Scope.Scope>,
  ): Panel {
    class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>(prefix + "Frame/" + id)({
      generation: Schema.Int,
    }) {
      readonly preview = preview()
      readonly inbox = Effect.runSync(Queue.bounded<{ action: typeof Action.Type; command: boolean }>(3))
    }
    // Start in update, after hydration has chosen the cursor that owns clicks.
    class Start extends Command.Service<Start>()("motive-site/start/" + id, {
      args: {},
      success: Schema.Literal("open"),
    }) {}
    // An editor result and a release can fill the inbox during navigation.
    // Wait for space in click order, without blocking the component update.
    class Send extends Command.Service<Send>()("motive-site/send/" + id, {
      args: { frame: Frame, action: Action },
      mode: "queue",
    }) {}
    class Run extends Command.Service<Run>()("motive-site/" + id, {
      args: { frame: Frame },
      success: Updated,
      stream: true,
      mode: "switch",
    }) {}
    const live = Run.toLayer(({ frame: { inbox, generation } }) =>
      Stream.unwrap(
        Effect.map(
          open((action) => Effect.asVoid(Queue.offer(inbox, { action, command: false }))),
          (dispatch) =>
            Stream.fromQueue(inbox).pipe(
              Stream.prepend([{ action: "start", command: true }]),
              Stream.mapEffect(({ action, command }) =>
                Effect.map(
                  typeof action === "string" ? dispatch(action) : dispatch(action.action, action.target),
                  (result) => ({ generation, command, result }),
                ),
              ),
            ),
        ),
      ).pipe(
        Stream.catchCause((cause) =>
          Stream.succeed({ generation, command: false, result: Cause.pretty(cause) }),
        ),
        Stream.ensuring(Queue.shutdown(inbox)),
      ),
    )
    const Panel = Component.provide(
      Html.component({
        name: prefix + "-" + id,
        props: Schema.Struct({}),
        model: Schema.Struct({ frame: Frame, pending: Schema.Int, result: Schema.optionalKey(Result) }),
        message: Schema.Union([Action, Updated]),
        restore: false,
      }).make({
        init: ($) => $.set({ frame: new Frame({ generation: 0 }), pending: 1 }).run(Start.make({})),
        update($, event) {
          const { frame, pending } = $.model
          if (typeof event !== "string" && "generation" in event) {
            if (event.generation !== frame.generation) return $.model
            const { result } = event
            if (typeof result === "string") return { frame, result, pending: 0 }
            // Publish the draw and acknowledge only the command that produced it.
            return { frame, result, pending: event.command ? pending - 1 : pending }
          }
          if (event === "open") return frame.generation === 0 ? $.run(Run.make({ frame })) : $.model
          if (event === "Reset") {
            // Release waiting sends even if this generation's Run hasn't started.
            Queue.shutdownUnsafe(frame.inbox)
            const next = new Frame({ generation: frame.generation + 1 })
            return $.set({ frame: next, pending: 1 }).run(Run.make({ frame: next }))
          }
          return $.set({ ...$.model, pending: pending + 1 }).run(Send.make({ frame, action: event }))
        },
        head: () => (id === first ? [HtmlHead.style(styles)] : []),
        view(h, { frame, pending, result }) {
          return h.section
            .class(css + "-instrument")
            .attrs({ "data-explorable": id, "aria-label": title })
            .children(
              h.div
                .class(css + "-bar", css + "-heading")
                .children(h.h3(title), button(h, "Reset", "Reset")),
              typeof result === "string"
                ? h.div.attr("role", "alert").children(result)
                : h.div
                    .key(String(frame.generation))
                    .attr("aria-busy", pending > 0 ? "true" : "false")
                    .children((result ?? frame.preview)(h)),
            )
        },
      }),
      Layer.mergeAll(
        AtomRegistry.layer,
        live,
        Start.toLayer(() => Effect.succeed<"open">("open")),
        Send.toLayer(({ frame, action }) =>
          Effect.asVoid(Queue.offer(frame.inbox, { action, command: true })),
        ),
      ),
    )
    return { title, render: (h, key) => Panel(h, { key, props: {} }) }
  }
}
export function button<M>(
  h: SiteView<M>,
  command: M & typeof Action.Type,
  label: string,
  enabled = true,
  pressed?: boolean,
  current?: boolean,
) {
  const id = typeof command === "string" ? command : command.action
  return h.button
    .key(id)
    .attrs({
      type: "button",
      "data-command": id,
      "aria-current": current ? "page" : undefined,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", () => (current ? undefined : command))
    .children(label)
}
