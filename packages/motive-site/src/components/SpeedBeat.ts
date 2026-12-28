import type { View } from "effect/ui"
import { repositoryUrl } from "./Header.js"
import type { SiteView } from "./Html.js"
import type { Shapes } from "./isometric.js"

const medianUs = 11.3
const checkpointWrites = 4
const range = (count: number) => Array.from({ length: count }, (_, i) => i)

/** Each gauge draws the sentence beside it to scale, and nothing it cannot support. */
const gauges = {
  // A millisecond in hundredths. Highlight one median transition.
  ruler: (h) => [
    h.rect
      .class("ms-gauge-mark")
      .attrs({ x: "0", y: "4", width: String((240 * medianUs) / 1000), height: "32" }),
    h.path.class("ms-gauge-line").attr(
      "d",
      range(101)
        .map((i) => `M${(i * 2.4).toFixed(1)} 36V${i % 10 ? 26 : i % 50 ? 19 : 11}`)
        .join(""),
    ),
  ],
  // One dot to a thousand machines.
  crowd: (h) => [
    h.path.class("ms-gauge-dots").attr(
      "d",
      range(100)
        .map((i) => `M${3 + (i % 25) * 9.75} ${5 + Math.floor(i / 25) * 10}h.01`)
        .join(""),
    ),
  ],
  // Log scale for the three measured rosters (1, 100, 10,000).
  // Four checkpoint writes at every size.
  level: (h) => [
    h.path.class("ms-gauge-bars").attr("d", "M17 36V32M120 36V20M223 36V8"),
    h.path.class("ms-gauge-mark").attr("d", "M0 4H240"),
  ],
  // One cell per SQL statement in the checkpoint writer.
  writes: (h) =>
    range(checkpointWrites).map((i) =>
      h.rect.class("ms-gauge-mark").attrs({ x: String(i * 63), y: "10", width: "51", height: "20" }),
    ),
} satisfies Record<string, <Msg>(h: SiteView<Msg>) => Shapes<Msg>>

const figures = [
  [
    "Median transition in memory",
    String(medianUs),
    "µs",
    "ruler",
    "About 78,000 transitions a second on one thread, measured on a two-state counter.",
  ],
  [
    "Heap for each live machine",
    "708",
    "B",
    "crowd",
    "100,000 idle two-state counters fit in about 71 MB of heap.",
  ],
  [
    "Keyed activities in one machine",
    "10,000",
    "",
    "level",
    "We raised the limit from 4,096 to 20,000 and tested groups of 1, 100, and 10,000 activities.",
  ],
  [
    "Checkpoint writes per change",
    String(checkpointWrites),
    "",
    "writes",
    "The checkpoint took four SQL writes to add, restart, or finish one activity at every size.",
  ],
] as const

/** Four numbers under the two claims they prove. */
export function SpeedBeat<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  return h.section
    .class("ms-beat", "ms-speed")
    .attr("aria-labelledby", "speed")
    .children(
      h.h2.attr("id", "speed").children(h.span("Fast in memory. "), h.span("Delta writes in Postgres.")),
      h.dl
        .class("ms-metrics")
        .children(
          figures.map(([label, value, unit, gauge, detail]) =>
            h.div.children(
              h.dt(label),
              h.dd.class("ms-metric-value").children(value, unit && h.span(" " + unit)),
              h.dd
                .class("ms-metric-detail")
                .children(
                  h.svg
                    .class("ms-gauge")
                    .attrs({ viewBox: "0 0 241 40", "aria-hidden": "true" })
                    .children(gauges[gauge](h)),
                  detail,
                  gauge === "writes" && " ",
                  gauge === "writes" &&
                    h.a
                      .attr("href", repositoryUrl + "/blob/main/packages/motive-cluster/proof/Scale.ts")
                      .children("See the scale test →"),
                ),
            ),
          ),
        ),
    )
}
