import type { View } from "effect/ui"
import type { SiteView } from "./Html.js"
import type { Shapes } from "./isometric.js"

const medianUs = 11.3
const deltaKB = 4.5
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
  // Five checkpoint writes at every size.
  level: (h) => [
    h.path.class("ms-gauge-bars").attr("d", "M17 36V32M120 36V20M223 36V8"),
    h.path.class("ms-gauge-mark").attr("d", "M0 4H240"),
  ],
  // Compare step writes with the unchanged 100 KB field on the same scale.
  delta: (h) => [
    h.path.class("ms-gauge-cells").attr("d", "M0 10H240V30H0Z"),
    h.rect
      .class("ms-gauge-mark")
      .attrs({ x: "0", y: "6", width: String((240 * deltaKB) / 100), height: "28" }),
  ],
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
    "Adding, updating, or finishing one runs the same checkpoint write count as a single activity.",
  ],
  [
    "Written to Postgres per step",
    String(deltaKB),
    "KB",
    "delta",
    "Average WAL per step for a machine holding a 100 KB unchanged field. Unchanged fields and members are written again only when they change.",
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
                ),
            ),
          ),
        ),
    )
}
