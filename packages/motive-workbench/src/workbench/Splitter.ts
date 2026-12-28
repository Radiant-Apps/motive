import { Command } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import { Html } from "effect/ui/html"
import type { WorkbenchProps } from "../Contracts.js"
import { lostCapture } from "./Html.js"

const minimum = 20
const maximum = 60
export const paneWidth = (width = 30) =>
  Number.isFinite(width) ? Math.max(minimum, Math.min(maximum, width)) : 30

type SplitterProps = Pick<WorkbenchProps, "onCommand"> & {
  readonly widthPercent: number
  readonly controls: string
}
const Grab = Schema.Struct({
  pointerId: Schema.Int,
  x: Schema.Finite,
  width: Schema.Finite,
  initial: Schema.Finite,
})
const Message = Schema.TaggedUnion({
  Down: Grab.fields,
  Move: { pointerId: Schema.Int, x: Schema.Finite },
  Up: { pointerId: Schema.Int, x: Schema.Finite },
  Cancel: { pointerId: Schema.Int },
  Key: { value: Schema.Finite },
})
export const Splitter = Html.component({
  name: "MotiveInspectorSplitter",
  props: Schema.declare<SplitterProps>(
    (v): v is SplitterProps =>
      Predicate.isObject(v) && typeof v.widthPercent === "number" && typeof v.onCommand === "function",
  ),
  model: Schema.NullOr(Grab),
  message: Message,
  restore: false,
}).make({
  init: () => null,
  update: ($, message) => {
    const grab = $.model
    function resize(value: number) {
      const widthPercent = paneWidth(Math.round(value * 10) / 10)
      if (widthPercent !== $.props.widthPercent)
        $.props.onCommand(new Command.ResizeInspector({ widthPercent }))
    }
    if (message._tag === "Key") {
      resize(message.value)
      return null
    }
    if (message._tag === "Down") return grab ?? message
    if (grab === null || message.pointerId !== grab.pointerId) return grab
    if (message._tag !== "Cancel") resize(grab.initial + ((grab.x - message.x) * 100) / grab.width)
    return message._tag === "Move" ? grab : null
  },
  view(h, grab) {
    const width = paneWidth(h.props.widthPercent)
    const id = h.id("splitter")
    return h.div
      .class("mw-splitter")
      .id(id)
      .attrs({
        role: "separator",
        tabindex: "0",
        "aria-label": "Inspector width",
        "aria-orientation": "vertical",
        "aria-controls": h.props.controls,
        "aria-valuemin": String(minimum),
        "aria-valuemax": String(maximum),
        "aria-valuenow": String(width),
        "aria-valuetext": `${width}%`,
        "data-dragging": String(grab !== null),
      })
      .on(
        "keydown",
        (event) => {
          if (event.alt || event.meta || event.ctrl || event.composing) return
          const step = event.shift ? 10 : 2
          const value =
            event.key === "ArrowLeft"
              ? width + step
              : event.key === "ArrowRight"
                ? width - step
                : event.key === "Home"
                  ? minimum
                  : event.key === "End"
                    ? maximum
                    : undefined
          return value === undefined ? undefined : { _tag: "Key", value }
        },
        { preventDefault: true },
      )
      .on(
        "pointerdown",
        ({ pointerId, x, button }) => {
          if (button !== 0 || grab !== null || typeof document === "undefined") return
          const size = document.getElementById(id)?.parentElement?.getBoundingClientRect().width
          if (size && size > 0) return { _tag: "Down", pointerId, x, width: size, initial: width }
        },
        { capturePointer: true, preventDefault: true },
      )
      .on("pointermove", ({ pointerId, x }) => (grab ? { _tag: "Move", pointerId, x } : undefined))
      .on("pointerup", ({ pointerId, x }) => ({ _tag: "Up", pointerId, x }))
      .on("pointercancel", ({ pointerId }) => ({ _tag: "Cancel", pointerId }))
      .prop("onlostpointercapture", lostCapture)
      .children(h.span.attr("aria-hidden", "true"))
  },
})
