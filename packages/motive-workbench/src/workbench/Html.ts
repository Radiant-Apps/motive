import { Schema } from "effect"
import type { Component, View } from "effect/ui"
import { Html } from "effect/ui/html"

export type Ui<P = unknown, M = "handled"> = Component.ViewHelper<P, M, Html.Elements, {}, never, {}>
export type Content = View.Content<"handled">

/** A read surface gets fresh host props, including its callbacks. Nothing in
 * the instance is a second copy of the chart, or goes into browser history. */
export function surface<const N extends string, P>(
  name: N,
  props: Schema.Codec<P, unknown>,
  view: (h: Ui<P>) => Content,
): Component.Component<N, P, null, "handled", never, never, Html.Elements> {
  return Html.component({
    name,
    props,
    model: Schema.Null,
    message: Schema.Literal("handled"),
    restore: false,
  }).make({ init: () => null, update: () => null, view })
}

export function focusAfterRender(id: string) {
  if (typeof document !== "undefined") {
    const focus = () => document.getElementById(id)?.focus({ preventScroll: true })
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(focus)
    else queueMicrotask(focus)
  }
}

// Lost capture has no separate typed HTML payload. Translate it into the
// ordinary cancellation path. After a release that path is an identity.
export function lostCapture(event: PointerEvent) {
  event.currentTarget?.dispatchEvent(
    new PointerEvent("pointercancel", {
      bubbles: true,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
    }),
  )
}
