import type { View } from "effect/ui"
import type { SiteView } from "./Html.js"

/** Handoff: an M folded from a single notched-to-pointed transition stroke. */
export function MotiveMark<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  return h.svg
    .attrs({
      class: "ms-mark",
      viewBox: "2 2 28 28",
      width: "24",
      height: "24",
      fill: "currentColor",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr("d", "M2 28V4H10L16 10L22 4V4.3H23V13.7H22V14L16 20L10 14V28L6 24Z"),
      h.path.attrs({
        fill: "var(--ms-accent,currentColor)",
        d: "M22 4H30V24L26 28L22 24Z",
      }),
    )
}
