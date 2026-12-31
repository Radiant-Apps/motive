import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  cartridge,
  type Flat,
  isometric,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { type Parts, parts } from "./kit.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
interface Bench {
  readonly h: SiteView<never>
  readonly iso: Isometric<never>
  readonly fit: Parts<never>
}
const text = 0.62

/** The one definition. Each runtime below is wired to it, and none of them keeps a copy. */
const crown = { size: 0.84, thick: 0.92, hx: 2.95 * 0.84, hz: 2.3 * 0.84 }
function definition({ h, iso }: Bench, [x, y, z]: Spot): Part {
  const { size, thick, hx, hz } = crown
  return [
    ...iso.shadow({ x, z, hx, hz }, y),
    cartridge(h, iso, "definition", { x, y, z, size, thick }, "first"),
    iso.engrave("Statechart", [x - hx + 0.4, y + 0.24, z + hz], text),
  ]
}

/** One tier, with nothing under it to outlive the process. */
const memory = { hx: 2.35, hz: 1.95, top: 0.95, lamp: 1.35 }
function memoryBench({ iso, fit }: Bench, [x, y, z]: Spot): Part {
  const top = y + memory.top
  const state = { x, z: z + 0.55, hx: 1.76, hz: 0.7, r: 0.16 }
  return [
    ...fit.plate(
      "Memory",
      { x, z, hx: memory.hx, hz: memory.hz, r: 0.36, y: top, thick: memory.top },
      text,
    ),
    ...iso.socket("process", { ...state, hx: 1.79, hz: 0.73 }, top, 0.24),
    ...fit.block({ ...state, y: top, h: 0.4, material: "enamel" }),
    iso
      .inscribe("in-process", [x, top + 0.4, state.z + 0.2], 0.52, "iso-ink pr-value")
      .attr("text-anchor", "middle"),
    ...fit.lamp([x, top, z - memory.lamp], 0.2),
  ]
}

/** One worker for every tab, locked to one database. */
const browser = { hx: 2.95, hz: 1.95, slab: 0.95, worker: 2.15, top: 3.05 }
/** `fed` runs a wire to the worker's lamp from the lead that comes down between the tabs. */
function browserBench({ iso, fit }: Bench, [x, y, z]: Spot, fed = false): Part {
  const { hx, hz, slab, worker, top } = browser
  const lid = y + top
  const lamp: Spot = [x + 0.1, lid, z + 0.95]
  const lock = { x, z: z + 1.05, hx: 1.6, hz: 0.72, r: 0.08 }
  const front = lock.z + lock.hz
  const tab = (name: string, left: number): Part => {
    const pane = iso.pane({ x: left, y: lid, z: z - 0.75, w: 2.1, h: 1.55 })
    const foot = left + 1.05
    return [
      iso.rule("iso-wire", [foot, lid, z - 0.75], [foot, lid, lamp[2]], lamp),
      ...pane.body,
      pane.mark({ x: 1.05, z: 0.62, hx: 0.92, hz: 0.46, r: 0.1 }, "iso-screen"),
      ...[0.28, 0.5, 0.72].map((u) => pane.mark({ x: u, z: 1.32, hx: 0.06, hz: 0.06, r: 0.06 }, "iso-dot")),
      iso.engrave(name, [left + 0.36, lid + 0.42, z - 0.75], 0.52, "iso-engraving pr-tab"),
    ]
  }
  return [
    ...fit.plate("IndexedDB", { x, z, hx, hz, r: 0.36, y: y + slab, thick: slab }, text),
    ...iso.shadow(lock, y + slab),
    ...iso.solid({ ...lock, y: y + slab, h: worker - slab, material: "brass" }),
    // The same paper label that a key wears, let into the side that faces left.
    iso.face(
      "iso-paper-top",
      [x - 1.4, y + slab + 0.2, front],
      [x + 1.3, y + slab + 0.2, front],
      [x + 1.3, y + slab + 1.04, front],
      [x - 1.4, y + slab + 1.04, front],
    ),
    iso.engrave("Web Lock", [x - 1.22, y + slab + 0.44, front], 0.5, "iso-engraving pr-printed"),
    ...iso.solid({ x, z, hx, hz, r: 0.3, y: y + worker, h: top - worker, material: "steel" }),
    iso.engrave(
      "SharedWorker",
      [x - hx + 0.4, y + worker + 0.24, z + hz],
      0.58,
      "iso-engraving iso-on-steel",
    ),
    ...(fed ? [iso.rule("iso-wire", [lamp[0], lid, z - 0.9], lamp)] : []),
    ...tab("Tab 1", x - 2.65),
    ...tab("Tab 2", x + 0.45),
    ...fit.lamp(lamp, 0.24),
  ]
}

/** Two runners over one database, and a View on the far side of the glass. */
const cluster = { hx: 3.75, hz: 2.1, slab: 1.05, tall: 1.05 }
const houses = [-1.88, 1.7] as const
function clusterBench({ iso, fit }: Bench, [x, y, z]: Spot): Part {
  const { hx, hz, slab, tall } = cluster
  const top = y + slab
  const back = z - 0.92
  const link = back + 0.95
  const roof = houses.map((at): Spot => [x + at, top + tall, back])
  return [
    ...fit.plate("SQLite / PG 18.4", { x, z, hx, hz, r: 0.36, y: top, thick: slab }, text),
    ...houses.flatMap((at, i) => [
      ...fit.housing(
        "Runner " + (i + 1),
        { x: x + at, z: back, hx: 1.52, hz: 0.95, r: 0.22, y: top, h: tall },
        0.58,
      ),
      iso.rule("iso-wire", [x + at, top, link], [x + at, top, z + 0.55]),
    ]),
    iso.rule("iso-wire", ...roof),
    ...roof.flatMap((at) => fit.lamp(at, 0.24)),
    ...iso.tape({
      from: x - hx + 0.75,
      to: x + hx,
      z: z + 1.18,
      y: top,
      hang: 0.7,
      stamps: [x - hx + 1.6],
    }),
    iso.inscribe("#2", [x - hx + 2.2, top, z + 1.4], 0.62, "iso-ink pr-printed"),
  ]
}
const view = { hx: 1.75, hz: 1.7, thick: 1.05, lamp: 1.15 }
/** `lead` is how far to the left the wire to its lamp begins. */
function viewPlate({ iso, fit }: Bench, [x, y, z]: Spot, lead = 0): Part {
  const top = y + view.thick
  const lamp: Spot = [x, top, z - view.lamp]
  return [
    ...fit.plate("ViewRpc", { x, z, hx: view.hx, hz: view.hz, r: 0.34, y: top, thick: view.thick }, text),
    ...(lead ? [iso.rule("iso-wire", [x - lead, top, lamp[2]], lamp)] : []),
    ...fit.lamp(lamp, 0.2),
    ...fit.tag("after: #2", { x, z: z + 0.55, hx: 1.56, hz: 0.68, r: 0.12, y: top, h: 0.32 }, 0.48),
  ]
}

function drawing(
  h: SiteView<never>,
  name: string,
  viewBox: string,
  sheet: Omit<Sheet, "id">,
  draw: (bench: Bench) => Part,
) {
  const id = h.id(name)
  const iso = isometric<never>(h, { ...sheet, id })
  const fit = parts<never>(h, iso, id)
  return h.svg
    .class("iso", "pr-" + name)
    .attrs({ viewBox, "aria-hidden": "true" })
    .children(iso.defs, fit.defs, ...draw({ h, iso, fit }))
}

/** Side by side. Two leads leave the definition along its own edges and the third drops straight down. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 780 460", { scale: 29.5, x: 317, y: 312 }, (bench) => {
    const { iso } = bench
    /** Benches standing in one row across the page. */
    const row = (across: number): Spot => [across / 2, 0, -across / 2]
    const [left, middle, right] = [row(-10.4), row(0), row(11.5)]
    const over: Spot = [1.2, 7.9, -1.2]
    const wire = over[1] + crown.thick / 2
    /** Runs along one edge until it is straight above its bench. */
    const lead = (to: Spot, along: "x" | "z") => {
      const column = to[0] - to[2]
      const start: Spot =
        along === "z" ? [over[0], wire, over[2] + crown.hz] : [over[0] + crown.hx, wire, over[2]]
      const turn: Spot =
        along === "z" ? [start[0], wire, start[0] - column] : [start[2] + column, wire, start[2]]
      return iso.rule("iso-wire", start, turn, to)
    }
    const glass = right[0] + cluster.hx + 0.62
    const seam = (y: number, z: number): Spot => [glass, y, right[2] + z]
    const remote: Spot = [glass + 0.6 + view.hx, 0, right[2] + 0.1]
    const link = remote[2] - view.lamp
    return [
      ...memoryBench(bench, left),
      ...browserBench(bench, middle, true),
      ...clusterBench(bench, right),
      iso.rule("iso-wire", [right[0] + houses[1] + 1.52, cluster.slab, link], [glass, cluster.slab, link]),
      iso.face("iso-glass", seam(-0.2, 2.5), seam(-0.2, -2.5), seam(2.7, -2.5), seam(2.7, 2.5)),
      ...viewPlate(bench, remote, 0.6 + view.hx),
      lead([left[0], memory.top, left[2] - memory.lamp], "z"),
      lead([middle[0] + 0.1, browser.top, middle[2] - 0.9], "x"),
      lead([right[0] + houses[0], cluster.slab + cluster.tall, right[2] - 0.92], "x"),
      ...definition(bench, over),
    ]
  })

/** One above another for a narrow page, held apart by the same thin rods. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 430 820", { scale: 33, x: 215, y: 116 }, (bench) => {
    const { iso } = bench
    const [first, second, third, last] = [-4.42, -11.79, -17.2, -22.6] as const
    const glass = third - 0.5
    /** One rod near the left corner and one near the right, from the floor of a plate to the one below. */
    const rods = (y: number, to: number, ...feet: readonly Flat[]) =>
      feet.map(([x, z]) => iso.rule("iso-rod", [x, y, z], [x, to, z]))
    const corners: readonly Flat[] = [
      [-2.1, 1.5],
      [2.1, -1.5],
    ]
    return [
      ...viewPlate(bench, [0, last, 0]),
      ...rods(third, last + view.thick, [-1.5, 1.5], [1.5, -1.45]),
      iso.face(
        "iso-glass",
        [-4.2, glass, -2.55],
        [4.2, glass, -2.55],
        [4.2, glass, 2.55],
        [-4.2, glass, 2.55],
      ),
      ...clusterBench(bench, [0, third, 0]),
      ...rods(second, third + cluster.slab + cluster.tall, [-2.8, -0.2], [2.8, -1.2]),
      ...browserBench(bench, [0, second, 0]),
      ...rods(first, second + browser.top, ...corners),
      ...memoryBench(bench, [0, first, 0]),
      ...rods(0, first + memory.top, ...corners),
      ...definition(bench, [0, 0, 0]),
    ]
  })

export const ThreeRuntimesPlate = Html.component({
  name: "MotiveThreeRuntimesPlate",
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
      .class("pr-runtimes")
      .attrs({ "data-explorable": "three-runtimes", role: "img", "aria-label": h.props.label })
      .children(wide(h), stacked(h)),
})
