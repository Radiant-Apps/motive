import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Shapes, Spot } from "../../components/isometric.js"
import { type Bench, islands } from "./stage.js"
import { pageStyles } from "./styles.js"

type Part = Shapes<never>

/** An arrowhead lying on a surface, with its point at `tip`, facing along x or back along z. */
const head = ({ iso }: Bench<never>, [x, y, z]: Spot, along: "x" | "z") =>
  along === "x"
    ? iso.face("hc-head", [x, y, z], [x - 0.36, y, z - 0.22], [x - 0.36, y, z + 0.22])
    : iso.face("hc-head", [x, y, z], [x - 0.22, y, z + 0.36], [x + 0.22, y, z + 0.36])

/** Steps in the order they run, and the journal under them with a stamp for each one it has kept. */
function workflow(bench: Bench<never>, top: number): Part {
  const { iso, fit } = bench
  const row = -0.85
  const journal = 1.0
  const steps = [
    ["Charge", -5.3, 1.2],
    ["Reserve", -1.75, 1.3],
    ["Ship", 5.6, 0.95],
  ] as const
  const clock = { x: 2.2, z: row, hx: 1.72, hz: 0.7, r: 0.2 }
  const lid = top + 0.56
  const dial = clock.x - 0.78
  const on = (turn: number, r: number): Spot => [dial + r * Math.cos(turn), lid, row + r * Math.sin(turn)]
  // A step hides the floor just behind its near side, so its arrow stops where the eye loses it.
  const lane = row + 0.42
  const run = (from: number, to: number): Part => {
    const tip = to - (row + 0.66 - lane)
    return [
      iso.rule("iso-wire", [from, top, lane], [tip - 0.2, top, lane]),
      head(bench, [tip, top, lane], "x"),
    ]
  }
  return [
    ...iso.tape({
      from: -6.3,
      to: 6.85,
      z: journal,
      y: top,
      hang: 0.6,
      stamps: steps.map(([, x]) => x),
    }),
    iso.inscribe("journal", [0.85, top, journal + 0.18], 0.5, "iso-ink"),
    ...steps.flatMap(([name, x, hx]) => {
      const box = { x, z: row, hx, hz: 0.66, r: 0.18, y: top, h: 0.8 }
      return [
        ...iso.shadow(box, top),
        ...iso.solid({ ...box, material: "enamel" }),
        iso.engrave(name, [x - hx + 0.28, top + 0.24, row + box.hz], 0.56, "iso-engraving iso-on-enamel"),
      ]
    }),
    ...iso.shadow(clock, top),
    ...iso.solid({ ...clock, y: top, h: 0.56, material: "steel" }),
    iso.engrave(
      "DurableClock",
      [clock.x - clock.hx + 0.27, top + 0.16, row + clock.hz],
      0.44,
      "iso-engraving iso-on-steel",
    ),
    iso.ring([dial, lid, row], 0.52, "cc-dial"),
    ...Array.from({ length: 12 }, (_, hour) => (hour * Math.PI) / 6).map((turn) =>
      iso.rule("cc-tick", on(turn, 0.39), on(turn, 0.45)),
    ),
    iso.rule("cc-hand", on(-Math.PI / 2, 0.32), [dial, lid, row], on(Math.PI / 6, 0.2)),
    fit.glow([clock.x + 0.95, lid, row], 0.46),
    iso.ring([clock.x + 0.95, lid, row], 0.19, "iso-bezel"),
    iso.ring([clock.x + 0.95, lid, row], 0.125, "iso-lamp"),
    ...run(-4.1, -3.05),
    ...run(-0.45, 0.48),
    ...run(3.92, 4.65),
  ]
}

function reactive(h: SiteView<never>, bench: Bench<never>, floor: number): Part {
  const { iso, fit } = bench
  const deck = { x: -2.1, z: -0.95, hx: 3.65, hz: 1.4, r: 0.34 }
  const top = floor + 0.62
  const front = deck.z + deck.hz
  const paused = { x: 4.7, z: -0.95, hx: 1.2, hz: 1.05, r: 0.28 }
  const bridge = { x: 2.5, z: -0.95, hx: 1.1, hz: 0.46, r: 0.06 }
  const bays = [
    { name: "Legal", x: -3.86, event: "Legal.Approve", at: -3.86, hx: 1.72, wire: -2.75 },
    { name: "Editorial", x: -0.34, event: "Editorial.Approve", at: 0.45, hx: 2.2, wire: 0.9 },
  ] as const
  const bay = { z: -1.15, hz: 0.96, h: 0.5, r: 0.24 }
  const edge = bay.z + bay.hz
  const check = { x: bays[0].x, z: bay.z, hx: 1.24, hz: 0.7, r: 0.2, y: top + bay.h, h: 0.56 }
  const lamp: Spot = [check.x, check.y + check.h, check.z]
  return [
    ...iso.shadow(deck, floor),
    ...iso.solid({ ...deck, y: floor, h: 0.62 }),
    iso.engrave("Working", [deck.x - deck.hx + 0.36, floor + 0.13, front], 0.56),
    iso
      .score({ ...deck, hx: deck.hx - 0.12, hz: deck.hz - 0.12, r: 0.24 }, top, "cc-score")
      .attr("data-on", ""),
    ...bays.flatMap(({ name, x }) => [
      ...iso.shadow({ ...bay, x, hx: 1.6 }, top),
      ...iso.solid({ ...bay, x, hx: 1.6, y: top }),
      iso.engrave(name, [x - 1.32, top + 0.12, edge], 0.44),
    ]),
    h.g
      .class("hc-nested")
      .children(
        ...iso.shadow(check, check.y),
        ...iso.solid({ ...check, material: "steel" }),
        iso.engrave(
          "Check",
          [check.x - 0.97, check.y + 0.16, check.z + check.hz],
          0.44,
          "iso-engraving iso-on-steel",
        ),
        iso.ring(lamp, 0.52, "iso-seam"),
        fit.glow(lamp, 0.8),
        iso.ring(lamp, 0.3, "iso-bezel"),
        iso.ring(lamp, 0.2, "iso-lamp"),
        fit.timer([bays[1].x, top + bay.h, bay.z], "Reminder", true),
      ),
    ...iso.shadow(paused, floor),
    ...iso.solid({ ...paused, y: floor, h: 0.62 }),
    iso.engrave("Paused", [paused.x - paused.hx + 0.28, floor + 0.13, paused.z + paused.hz], 0.52),
    h.g
      .class("hc-pause")
      .children(
        ...iso.solid({ ...bridge, y: floor + 0.3, h: 0.32, material: "brass" }),
        iso.inscribe("Pause", [bridge.x - 0.97, top, bridge.z + 0.17], 0.48, "iso-engraving cc-on-brass"),
        iso.rule("iso-wire", [bridge.x + 0.68, top, bridge.z], [paused.x - 0.3, top, bridge.z]),
        head(bench, [paused.x - 0.1, top, bridge.z], "x"),
      ),
    ...bays.flatMap(({ event, at, hx, wire }) => {
      const slip = { x: at, z: 1.75, hx, hz: 0.48, r: 0.08 }
      return [
        iso.rule(
          "iso-wire",
          [wire, floor, slip.z - slip.hz],
          [wire, floor, front],
          [wire, top, front],
          [wire, top, edge + 0.2],
        ),
        head(bench, [wire, top, edge], "z"),
        ...iso.shadow(slip, floor),
        ...iso.solid({ ...slip, y: floor, h: 0.1, material: "paper" }),
        iso.inscribe(event, [at - hx + 0.18, floor + 0.1, slip.z + 0.15], 0.4, "iso-ink"),
      ]
    }),
  ]
}

export const ControlFlowPlate = Html.component({
  name: "MotiveControlFlowPlate",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  head: () => [HtmlHead.style(pageStyles)],
  view: (h) =>
    h.div
      .class("cc-cutaway", "hc-plate")
      .attrs({ "data-explorable": "control-flow", role: "img", "aria-label": h.props.label })
      .children(
        islands(
          h,
          [3.7, -8.2],
          [
            { name: "Linear workflow", hx: 6.85, hz: 1.95, thick: 0.85, rise: 1.25, draw: workflow },
            {
              name: "Reactive tree",
              hx: 6.2,
              hz: 2.6,
              thick: 0.85,
              rise: 1.65,
              draw: (bench, floor) => reactive(h, bench, floor),
            },
          ],
        ),
      ),
})
