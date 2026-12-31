import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  isometric,
  type Flat,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { regionParts } from "./kit.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
interface Bench {
  readonly iso: Isometric<never>
  readonly fit: ReturnType<typeof regionParts<never>>
}

const hx = 4.6
const hz = 3.15
const thick = 0.8
/** A bench and its name. `origin` is the middle of its top. */
const bench = ({ iso }: Bench, [x, y, z]: Spot, name: string): Part => [
  ...iso.shadow({ x, z, hx: hx + 0.05, hz: hz + 0.05 }, y - thick),
  ...iso.solid({ x, z, y: y - thick, hx, hz, h: thick, r: 0.36 }),
  iso.engrave(name, [x - hx + 0.42, y - thick + 0.18, z + hz], 0.66),
]
/** A groove between two wells, in the tuple that the drawing's tools take. */
const track = (from: Flat, to: Flat) => [
  [from, to] as const,
  [from, from, 0.54] as const,
  [to, to, 0.54] as const,
]
const lit = "ps-lead ps-lit"

/** One Freeze, one step. Each region moves on its own track, and neither leaves the other's. */
function simultaneous(tools: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = tools
  const at = (dx: number, dz: number): Spot => [x + dx, y, z + dz]
  const flat = (dx: number, dz: number): Flat => [x + dx, z + dz]
  const rail = -1.16
  const [from, rest] = [-0.6, 3.5]
  const lanes = [
    ["Security", -2.42],
    ["Compliance", 0.1],
  ] as const
  return [
    ...bench(tools, [x, y, z], "Simultaneous"),
    ...lanes.map(([, lane]) =>
      iso
        .score({ x: x + 1.44, z: z + lane + 0.42, hx: 2.92, hz: 1.08, r: 0.24 }, y, "ps-score ps-bay")
        .attr("data-on", ""),
    ),
    iso.rule(lit, at(-hx, rail), at(-1.66, rail)),
    ...lanes.flatMap(([name, lane]) => [
      iso.rule(lit, at(-1.66, rail), at(-1.66, lane), at(from - 0.5, lane)),
      ...iso.groove(name, y, 0.32, track(flat(from, lane), flat(rest, lane))),
      iso.rule(lit, at(from, lane), at(rest, lane)),
      iso.ring(at(from, lane), 0.3, "ps-was"),
      iso.inscribe(name, at(-0.2, lane + 1.14), 0.6, "iso-engraving iso-flat ps-head"),
      iso.ball(at(rest, lane), 0.38),
    ]),
    ...fit.cap(at(-2.86, rail), "Freeze", 1.03),
    ...iso.tape({ from: x - 4.1, to: x + hx, z: z + 2.4, y, hang: 0.6, stamps: [x - 3.3] }),
    iso.inscribe("1 step", at(-2.6, 2.6), 0.6, "iso-ink"),
  ]
}

/** One Pause, two rules. ScanPending is inside what Gate would leave, so its rule runs and Gate's does not. */
function conflict(tools: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = tools
  const deck = y + 0.7
  const at = (dx: number, dz: number, dy = 0.7): Spot => [x + dx, y + dy, z + dz]
  const flat = (dx: number, dz: number): Flat => [x + dx, z + dz]
  const plate = { x: x - 1.2, z: z - 0.3, hx: 2.95, hz: 2.45, r: 0.32 }
  const [from, rest, lane, way] = [-3.2, 0.62, -1.95, 1.02]
  const held = { x: x + 3.42, z: z + way, hx: 0.92, hz: 0.98, r: 0.24 }
  return [
    ...bench(tools, [x, y, z], "Conflict"),
    iso.ghost({ ...held, y, h: 0.7 }),
    iso.score(held, deck, "iso-ghost"),
    iso.inscribe("Held", [held.x - 0.62, deck, held.z + 0.2], 0.56),
    ...iso.shadow({ ...plate, hx: plate.hx + 0.06, hz: plate.hz + 0.06 }, y),
    ...iso.solid({ ...plate, y, h: 0.7 }),
    iso.engrave("Gate", [plate.x - plate.hx + 0.36, y + 0.15, plate.z + plate.hz], 0.58),
    iso
      .score({ x: x - 1.2, z: z - 1.32, hx: 2.72, hz: 1.2, r: 0.22 }, deck, "ps-score ps-bay")
      .attr("data-on", ""),
    // Gate's way out to Held, shut by a latch.
    iso.rule("ps-preempted", at(-2, way), at(1.75, way), at(1.75, way, 0.35), at(2.54, way, 0.35)),
    ...iso.solid({
      x: x + 1.2,
      z: z + way,
      y: deck,
      hx: 0.17,
      hz: 0.52,
      h: 0.42,
      r: 0.05,
      material: "brass",
    }),
    iso.rule(lit, at(from, way), at(from, lane + 0.5)),
    ...iso.groove("local", deck, 0.32, track(flat(from, lane), flat(rest, lane))),
    iso.rule(lit, at(from, lane), at(rest, lane)),
    iso.ring(at(from, lane), 0.3, "ps-was"),
    iso.inscribe("ScanPending", at(-2.86, -0.5), 0.58),
    iso.ball(at(rest, lane), 0.38),
    ...fit.cap(at(-2.92, way), "Pause", 0.92),
  ]
}

/** Security failed and Compliance succeeded. Both have settled, so Gate is done, with an Exit from each. */
function exitJoin(tools: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = tools
  const at = (dx: number, dz: number): Spot => [x + dx, y, z + dz]
  const [failed, signed] = [-1.62, 1.3]
  const plate = { x: x + 2.8, z: z - 0.1, hx: 1.58, hz: 2.55, r: 0.2 }
  const lid = y + 0.3
  const key = (name: "Failure" | "Success", lane: number) => {
    const box = { x: plate.x, z: z + lane, hx: 1.36, hz: 0.62, r: 0.14 }
    const mark: Spot = [box.x - 0.98, lid + 0.52, box.z]
    return fit.exit(name, [
      ...iso.shadow(box, lid),
      ...iso.solid({ ...box, y: lid, h: 0.52, material: "enamel" }),
      iso.score({ ...box, hx: 1.24, hz: 0.5, r: 0.08 }, lid + 0.52, "ps-trim"),
      iso.ring(mark, 0.2, "ps-seal"),
      ...(name === "Failure" ? [iso.ring(mark, 0.1, "ps-seal")] : []),
      iso.inscribe(name, [box.x - 0.68, lid + 0.52, box.z + 0.15], 0.45, "iso-engraving iso-on-enamel"),
    ])
  }
  return [
    ...bench(tools, [x, y, z], "Exit join"),
    iso.rule("ps-lead ps-lit", at(-3.5, failed), at(1.2, failed)).attr("data-tone", "error"),
    iso.rule(lit, at(-3.5, signed), at(1.2, signed)),
    ...fit.fault(at(-3.45, failed), 0.6),
    ...iso.bowl(at(-3.45, signed), 0.7),
    iso.inscribe("ScanFailed", at(-2.35, failed + 0.68), 0.52),
    iso.inscribe("AuditSigned", at(-2.35, signed + 0.68), 0.52),
    iso.ball(at(-3.45, failed), 0.36),
    iso.ball(at(-3.45, signed), 0.36),
    ...iso.shadow(plate, y),
    ...iso.solid({ ...plate, y, h: 0.3, material: "brass" }),
    key("Failure", failed),
    iso.inscribe("done", [plate.x - 0.66, lid, z - 0.2], 0.56, "iso-engraving ps-on-brass"),
    key("Success", signed),
  ]
}

function drawing(
  h: SiteView<never>,
  name: string,
  viewBox: string,
  sheet: Omit<Sheet, "id">,
  draw: (tools: Bench) => Part,
) {
  const id = h.id(name)
  const iso = isometric<never>(h, { ...sheet, id })
  const fit = regionParts<never>(h, iso, id)
  return h.svg
    .class("iso", "ps-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, fit.glaze, ...draw({ iso, fit }))
}

/** Two benches at the back with glass between them, and the join pulled forward of both. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 780 468", { scale: 33, x: 194, y: 151 }, (tools) => [
    ...conflict(tools, [8.4, 0, -8.4]),
    tools.iso.face(
      "iso-glass",
      [1.6, -0.8, -4.25],
      [4.7, -0.8, -4.25],
      [4.7, 1.5, -4.25],
      [1.6, 1.5, -4.25],
    ),
    ...simultaneous(tools, [0, 0, 0]),
    ...exitJoin(tools, [11.5, 0, 2.5]),
  ])

/** Stacked for a narrow page, where the same benches side by side would be too small to read. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 430 840", { scale: 34, x: 215, y: 134 }, (tools) => {
    const [middle, floor, pane] = [-10.7, -20.9, -5.2] as const
    return [
      ...exitJoin(tools, [0, floor, 0]),
      ...conflict(tools, [0, middle, 0]),
      tools.iso.face(
        "iso-glass",
        [-3.6, pane, -2.2],
        [3.6, pane, -2.2],
        [3.6, pane, 2.2],
        [-3.6, pane, 2.2],
      ),
      ...simultaneous(tools, [0, 0, 0]),
    ]
  })

export const DispatchCutaway = Html.component({
  name: "MotiveDispatchCutaway",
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
      .class("ps-cutaway")
      .attrs({ "data-explorable": "dispatch-cutaway", role: "img", "aria-label": h.props.label })
      .children(wide(h), stacked(h)),
})
