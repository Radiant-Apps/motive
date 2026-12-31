import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  type Flat,
  isometric,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { parts } from "./kit.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
interface Bench {
  readonly iso: Isometric<never>
  readonly fit: ReturnType<typeof parts<never>>
}
type Draw = (bench: Bench) => Part

const thick = 0.85
/** Online, cut off at its own edge, with its name on the wall that faces the reader. */
const slab = ({ iso }: Bench, [x, y, z]: Spot, hx: number, hz: number): Part => [
  ...iso.shadow({ x, z, hx: hx + 0.05, hz: hz + 0.05 }, y - thick),
  ...iso.solid({ x, z, y: y - thick, hx, hz, h: thick, r: 0.34 }),
  iso.engrave("Online", [x - hx + 0.42, y - thick + 0.2, z + hz], 0.66),
]
/** Brass at the slab's own height, for whatever crosses its edge. */
const landing = ({ iso }: Bench, y: number, from: Flat, to: Flat): Part =>
  iso.solid({
    x: (from[0] + to[0]) / 2,
    z: (from[1] + to[1]) / 2,
    hx: (to[0] - from[0]) / 2,
    hz: (to[1] - from[1]) / 2,
    y: y - 0.26,
    h: 0.26,
    r: 0.05,
    material: "brass",
  })
/** The end of a line that runs along the plane, pointing where the line goes. */
const tip = ({ iso }: Bench, name: string, [x, y, z]: Spot, [dx, dz]: Flat) =>
  iso.rule(
    name,
    [x - dx * 0.3 - dz * 0.24, y, z - dz * 0.3 - dx * 0.24],
    [x, y, z],
    [x - dx * 0.3 + dz * 0.24, y, z - dz * 0.3 + dx * 0.24],
  )

/** How Online is entered, and how an event leaves it. Channel is walled, so what crosses it can be seen to. */
const path: Draw = (bench) => {
  const { iso } = bench
  const [hx, hz] = [5, 3.15]
  const run = -2.35
  const [skipped, first, other] = [-3.15, 0.45, 3.95]
  const well = -0.4
  const box = { left: -4.7, right: 1.45, back: -2.85, front: 2.85 }
  const w = 0.2
  const gate = 0.34
  const wall = (x1: number, x2: number, z1: number, z2: number) =>
    iso.solid({
      x: (x1 + x2) / 2,
      z: (z1 + z2) / 2,
      hx: (x2 - x1) / 2,
      hz: (z2 - z1) / 2,
      h: 0.26,
      r: 0.04,
    })
  const sill = (x: number, z: number, along: "x" | "z") => {
    const [thin, wide] = [w / 2 + 0.06, gate - 0.02]
    return iso.solid({
      x,
      z,
      hx: along === "x" ? thin : wide,
      hz: along === "x" ? wide : thin,
      h: 0.05,
      r: 0.03,
      material: "brass",
    })
  }
  const zone = (x1: number, x2: number, z1: number, z2: number, on = false, name = "cs-score") =>
    iso
      .score({ x: (x1 + x2) / 2, z: (z1 + z2) / 2, hx: (x2 - x1) / 2, hz: (z2 - z1) / 2, r: 0.2 }, 0, name)
      .attr("data-on", on ? "" : undefined)
  const stop = well + 1.68
  return [
    ...landing(bench, 0, [-hx - 1.8, run - 0.42], [-hx + 0.12, run + 0.84]),
    ...slab(bench, [0, 0, 0], hx, hz),
    ...landing(bench, 0, [first - 1.5, hz - 0.1], [first + 1.5, hz + 1.55]),
    zone(box.left + w, box.right - w, box.back + w, box.front - w, true, "cs-score cs-outer"),
    ...wall(box.left, box.right, box.back, box.back + w),
    ...wall(box.left, box.left + w, run + gate, box.front),
    ...sill(box.left + w / 2, run, "x"),
    zone(-4.32, -1.98, -1.95, 1.42),
    zone(-1.8, 1.06, -1.95, 1.42, true),
    zone(1.75, 4.7, box.back, box.front),
    ...[skipped, first, other].flatMap((x, i) =>
      iso.groove("well-" + i, 0, 0.5, [
        [
          [x, well],
          [x, well],
        ],
      ]),
    ),
    iso.inscribe("Probing", [-4.17, 0, 1.24], 0.48),
    iso.inscribe("Standby", [-1.66, 0, 1.24], 0.48),
    iso.inscribe("Channel", [-4.17, 0, 2.18], 0.52),
    iso.inscribe("Draining", [1.92, 0, 2.62], 0.52),
    ...sill(first, box.front - w / 2, "z"),
    ...wall(box.right - w, box.right, box.back + w, box.front),
    ...wall(box.left + w, first - gate, box.front - w, box.front),
    ...wall(first + gate, box.right - w, box.front - w, box.front),
    // Entry runs past the back of Probing, and turns into Standby.
    iso.rule("cs-line cs-on-brass-line", [-hx - 1.6, 0, run], [-hx, 0, run]),
    iso.rule("cs-line", [-hx, 0, run], [first, 0, run], [first, 0, well - 0.72]),
    tip(bench, "cs-line", [first, 0, well - 0.72], [0, 1]),
    iso.inscribe("initial", [-hx - 1.6, 0, run + 0.62], 0.48, "iso-engraving iso-flat cs-on-brass"),
    iso.ball([first, 0, well], 0.4),
    // Disconnect starts at the leaf, and climbs until something takes it.
    iso.rule("cs-line cs-dotted", [first, 0, well + 0.68], [first, 0, hz]),
    iso.rule("cs-line cs-dotted cs-on-brass-line", [first, 0, hz], [first, 0, hz + 0.62]),
    tip(bench, "cs-line cs-on-brass-line", [first, 0, hz + 0.74], [0, 1]),
    iso
      .inscribe("Disconnect", [first, 0, hz + 1.28], 0.48, "iso-engraving iso-flat cs-on-brass")
      .attr("text-anchor", "middle"),
    iso.rule("cs-line cs-dotted", [other, 0, well + 0.62], [other, 0, stop - 0.5]),
    ...iso.solid({ x: other, z: stop, hx: 0.54, hz: 0.54, r: 0.54, h: 0.14, material: "brass" }, true),
    iso.ring([other, 0.14, stop], 0.45, "cs-stop"),
    iso
      .inscribe("stop", [other, 0.14, stop + 0.12], 0.36, "iso-engraving cs-on-brass")
      .attr("text-anchor", "middle"),
  ]
}

const plinth = { hx: 4.4, hz: 2.45 }
/** One Online that handles an event about itself. `rebuilt` is the one that left and came back. */
const domain = (bench: Bench, [ox, oz]: Flat, rebuilt: boolean): Part => {
  const { iso, fit } = bench
  const { hx, hz } = plinth
  const spot = (x: number, z: number): Spot => [ox + x, 0, oz + z]
  const flat = (x: number, z: number): Flat => [ox + x, oz + z]
  const id = rebuilt ? "rebuilt" : "kept"
  const [first, child] = [-0.85, 3.05]
  const lane = 0.35
  const edge = hz + 0.62
  const [middle, reach] = [(first + child) / 2, (child - first) / 2]
  const inside = Array.from({ length: 25 }, (_, i) => (i / 24) * Math.PI).map((turn): Spot =>
    spot(middle + Math.cos(turn) * reach, lane + 0.68 + Math.sin(turn) * 0.62),
  )
  const well = (x: number): readonly [Flat, Flat, number] => [flat(x, lane), flat(x, lane), 0.52]
  const brass = "iso-engraving iso-flat cs-on-brass"
  return [
    ...slab(bench, [ox, 0, oz], hx, hz),
    ...(rebuilt ? landing(bench, 0, flat(first - 0.45, hz - 0.1), flat(child + 0.55, hz + 1.65)) : []),
    ...fit.field(spot(-2.75, -1.4), {
      id: id + "-lease",
      name: "leaseId",
      hx: 1.24,
      lift: rebuilt ? 1.1 : 0,
    }),
    fit.timer(spot(0.75, -1.4), "Heartbeat", !rebuilt),
    ...iso.groove(id, 0, 0.34, [
      ...(rebuilt ? [] : [[flat(first, lane), flat(child, lane)] as const]),
      well(first),
      well(child),
    ]),
    ...(rebuilt
      ? [
          iso.rule("cs-line", spot(child, lane + 0.62), spot(child, hz)),
          iso.rule(
            "cs-line cs-on-brass-line",
            spot(child, hz),
            spot(child, edge),
            spot(first, edge),
            spot(first, hz),
          ),
          iso.rule("cs-line", spot(first, hz), spot(first, lane + 0.7)),
          tip(bench, "cs-line", spot(first, lane + 0.7), [0, -1]),
          iso.inscribe("Renew", spot(first - 0.1, hz + 1.32), 0.48, brass),
          iso.inscribe(".reenter()", spot(first + 1.75, hz + 1.32), 0.48, brass),
        ]
      : [
          iso.rule("cs-line", ...inside),
          tip(bench, "cs-line", inside.at(-1)!, [0, -1]),
          iso.inscribe("Reset", spot(middle, hz - 0.18), 0.52).attr("text-anchor", "middle"),
        ]),
    iso.ball(spot(first, lane), 0.38),
  ]
}

/** The Online that stayed stands behind, and the one that was rebuilt in front, across a hairline of brass. */
const pair: Draw = (bench) => {
  const step = 6.9
  return [
    ...domain(bench, [0, 0], false),
    bench.iso.rule(
      "cs-hairline",
      [-plinth.hx + 0.2, -thick, plinth.hz + 0.62],
      [step + plinth.hx - 0.9, -thick, plinth.hz + 0.62],
    ),
    ...domain(bench, [step, step], true),
  ]
}

function drawing(
  h: SiteView<never>,
  name: string,
  viewBox: string,
  cuts: readonly (readonly [Omit<Sheet, "id">, Draw])[],
) {
  return h.svg
    .class("iso", "cs-" + name)
    .attr("viewBox", viewBox)
    .children(
      ...cuts.flatMap(([sheet, draw], i) => {
        const id = h.id(name + i)
        const iso = isometric<never>(h, { ...sheet, id })
        const fit = parts<never>(h, iso, id)
        return [iso.defs, fit.defs, ...draw({ iso, fit })]
      }),
    )
}

export const CompoundCutaway = Html.component({
  name: "MotiveCompoundCutaway",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  head: () => [HtmlHead.style(plateStyles)],
  view: (h) =>
    h.div
      .class("cs-cutaway")
      .attrs({ "data-explorable": "compound-cutaway", role: "img", "aria-label": h.props.label })
      .children(
        drawing(h, "wide", "0 0 740 410", [
          [{ scale: 31, x: 182, y: 184 }, path],
          [{ scale: 33, x: 560, y: 108 }, pair],
        ]),
        drawing(h, "stacked", "0 0 430 760", [
          [{ scale: 34.5, x: 212, y: 142 }, path],
          [{ scale: 37.5, x: 215, y: 424 }, pair],
        ]),
      ),
})
