import { Command } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import { timelineKey } from "../scrubber/ScrubberEngine.js"
import { Html } from "effect/ui/html"

export interface ShortcutState {
  readonly shortcuts: boolean
  readonly controls: boolean
  readonly anatomyId: string | null
  readonly pinned: boolean
  readonly selectedSeq: number
}

export function shortcutFor(key: string, state: ShortcutState, editable = false) {
  if (key === "Escape") {
    if (state.shortcuts) return "close-shortcuts"
    if (state.controls) return "close-controls"
    if (state.anatomyId !== null) return new Command.CloseAnatomy()
    if (state.pinned) return new Command.ReturnToLive()
    return
  }
  if (editable) return
  if (key === "?") return "shortcuts"
  if (state.shortcuts) return
  if (key === "s") return "controls"
  if (!state.controls && key !== " " && key !== "Enter") return timelineKey(key, state.selectedSeq)
}

const keys = [
  ["j / ↓", "Next step"],
  ["k / ↑", "Previous step"],
  ["Home", "Oldest retained step"],
  ["End", "Follow live"],
  ["Enter", "Select a step"],
  ["s", "Send a live event"],
  ["?", "Show shortcuts"],
  ["Esc", "Close the front panel, then return to live"],
]

interface ShortcutProps {
  readonly closeId: string
}
export const ShortcutOverlay = Html.component({
  name: "MotiveShortcuts",
  model: Schema.Null,
  message: Schema.Literal("close"),
  events: Schema.Literal("close"),
  restore: false,
  props: Schema.declare<ShortcutProps>(
    (v): v is ShortcutProps => Predicate.isObject(v) && typeof v.closeId === "string",
  ),
}).make({
  init: () => null,
  update: ($) => $.emit("close"),
  view: (h) =>
    h.section
      .class("mw-overlay mw-keys")
      .attrs({ role: "dialog", "aria-label": "Keyboard shortcuts" })
      .children(
        h.div
          .class("mw-bar")
          .children(
            h.strong.children("Keyboard shortcuts"),
            h.button
              .class("mw-close")
              .id(h.props.closeId)
              .attr("aria-label", "Close shortcuts")
              .on("click", "close")
              .children("×"),
          ),
        h.dl
          .class("mw-key-list")
          .children(
            keys.map(([key, label]) =>
              h.div.children(h.dt.children(h.kbd.children(key)), h.dd.children(label)),
            ),
          ),
      ),
})
