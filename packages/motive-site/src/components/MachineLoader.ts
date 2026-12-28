import type { View } from "effect/ui"
import { pulsarTiles } from "../machine/pulsar.js"
import type { SiteView } from "./Html.js"

const tiles = pulsarTiles()

/**
 * What stands in the first window until the machine's first frame. It is markup and CSS alone, so it
 * moves while the page is still compiling shaders, and it leaves when `data-renderer` appears.
 */
export function MachineLoader<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  return h.div
    .class("ms-loader")
    .attr("aria-hidden", "true")
    .children(
      h.div.class("ms-loader-scene").children(
        h.div.class("ms-loader-deck").children(
          h.span.class("ms-loader-left"),
          h.span.class("ms-loader-right"),
          h.span.class("ms-loader-bed"),
          h.span.class("ms-loader-wells"),
          tiles.map(({ x, z, lives, phase, rest, ring }) =>
            h.i.attrs({
              "data-lives": String(lives),
              "data-rest": rest ? "" : undefined,
              style: `--x:${x};--z:${z};--phase:${phase};--ring:${ring}`,
            }),
          ),
        ),
      ),
      h.div
        .class("ms-loader-plate")
        .children(h.span.class("ms-beacon"), h.span("Loading machine"), h.span.class("ms-loader-track")),
    )
}
