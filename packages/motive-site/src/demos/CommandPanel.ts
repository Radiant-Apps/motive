import { Cause, Effect, Queue, References, Schema, Stream, type Scope } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"

export class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>("LabFrame")({}) {
  draw?: Draw
  inbox?: Queue.Queue<string>
  error?: string
}
export type UI = SiteView<Frame | string>
export type Draw = (h: UI) => View.Content<Frame | string>

export function button(
  h: UI,
  id: string,
  label: string | readonly [string, string],
  {
    pressed,
    disabled = false,
    active = false,
  }: { pressed?: boolean; disabled?: boolean; active?: boolean } = {},
) {
  return h.button
    .key(id)
    .attrs({
      type: "button",
      "data-command": id,
      "data-active": active ? "true" : undefined,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(
      typeof label === "string"
        ? breakIdentifier(h, label, true)
        : [h.span.class("vr-wide").children(label[0]), h.span.class("vr-short").children(label[1])],
    )
}
// Each mounted panel owns one command stream. Reset interrupts it, closing
// the RPC client, observation fiber, engine and any HTTP handler together.
export function commandPanel<E, F>(
  id: string,
  title: string,
  outcome: string,
  open: Effect.Effect<(action: string) => Effect.Effect<Draw, E>, F, Scope.Scope>,
  {
    resettable = true,
    styles,
    loading,
    prefix,
  }: { resettable?: boolean; styles?: string | undefined; loading: string; prefix: string },
): Explorable {
  class Run extends Command.Service<Run>()("@radiantops/motive-site/" + id, {
    args: {},
    success: Frame,
    stream: true,
    mode: "switch",
  }) {}
  const run = Run.toLayer(() =>
    Stream.callback<Frame>((frames) =>
      Effect.gen(function* () {
        const inbox = yield* Queue.bounded<string>(1)
        const dispatch = yield* open
        let action = "Start"
        while (true) {
          const draw = yield* dispatch(action)
          Queue.offerUnsafe(frames, Object.assign(new Frame(), { draw, inbox }))
          action = yield* Queue.take(inbox)
        }
      }).pipe(
        Effect.provideService(References.MinimumLogLevel, "None"),
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!Cause.hasInterruptsOnly(cause))
              Queue.offerUnsafe(frames, Object.assign(new Frame(), { error: String(Cause.squash(cause)) }))
          }),
        ),
      ),
    ),
  )
  const Panel = Component.provide(
    Html.component({
      name: "Lab-" + id,
      props: Schema.Struct({}),
      model: Frame,
      message: Schema.Union([Schema.String, Frame]),
      restore: false,
    }).make({
      init: ($) => $.set(new Frame()).run(Run.make({})),
      update($, action) {
        if (typeof action !== "string") return action
        if (action === "reset") return $.set(new Frame()).run(Run.make({}))
        const { draw, inbox } = $.model
        if (!inbox || !Queue.offerUnsafe(inbox, action)) return $.model
        return Object.assign(new Frame(), { draw })
      },
      head: () => (styles ? [HtmlHead.style(styles)] : []),
      view(h, frame) {
        return h.section
          .class(prefix + "-lab")
          .attrs({ "data-explorable": id, "aria-label": title })
          .children(
            h.div
              .class(prefix + "-head")
              .children(h.h3(title), (resettable || frame.error) && button(h, "reset", "Reset")),
            frame.error
              ? h.div.attr("role", "alert").children(frame.error)
              : h.div
                  .attr("aria-busy", frame.inbox ? "false" : "true")
                  .children(
                    frame.draw ? frame.draw(h) : h.div.class(prefix + "-loading").children(loading),
                  ),
          )
      },
    }),
    run,
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}
