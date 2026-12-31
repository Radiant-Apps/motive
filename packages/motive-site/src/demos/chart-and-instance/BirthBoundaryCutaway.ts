import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  isometric,
  type Isometric,
  type Material,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { parts } from "./kit.js"
import { opening } from "./reading.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
interface Bench {
  readonly iso: Isometric<never>
  readonly fit: ReturnType<typeof parts<never>>
}

/** A plate and its name. `origin` is the middle of its top. */
function plate({ iso }: Bench, [x, y, z]: Spot, name: string, hx: number, hz: number, thick: number): Part {
  return [
    ...iso.shadow({ x, z, hx: hx + 0.05, hz: hz + 0.05 }, y - thick),
    ...iso.solid({ x, z, y: y - thick, hx, hz, h: thick, r: 0.36 }),
    iso.engrave(name, [x - hx + 0.42, y - thick + 0.2, z + hz], 0.66),
  ]
}

const commands = ["SwipeBadge", "Latch", "Decommission"] as const
/** One row to each command, the same on both sides of the glass, so every lead runs straight. */
const rows = [-1.32, 0, 1.32] as const
/** Where the leads come up inside, along the edge of Birth. */
const inner = 4.75

const birthplate = { hx: 5.3, hz: 3.4 }
const sunk = 0.24
function birth(bench: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = bench
  const { zone, minLevel, openCount, seq, leaf } = opening.vault
  const key = { x: x - 5.05, z: z - 0.3, hx: 1.9, hz: 0.62, r: 0.14 }
  const [secured, unlocked, track] = [x - 1.55, x + 0.95, z + 0.35]
  const swipe = z + rows[0]
  const tag = { x: x + 2.75, z: z + 0.35, hx: 1.14, hz: 0.42, r: 0.1 }
  return [
    // The id comes in from outside. The end of it that is still over the edge goes behind the plate.
    ...iso.solid({ ...key, y: y - sunk, h: sunk + 0.26, material: "brass" }),
    ...plate(bench, [x, y, z], "Birth", birthplate.hx, birthplate.hz, 0.95),
    ...fit.block([x - 3.7, y, z - 2.45], { name: "zone", value: zone, hx: 1.24 }),
    ...fit.block([x - 0.8, y, z - 2.45], { name: "minLevel", value: String(minLevel), hx: 1.24 }),
    ...fit.block([x + 2.2, y, z - 2.45], {
      name: "openCount",
      value: String(openCount),
      hx: 1.43,
      material: "steel",
    }),
    ...iso.groove("rest", y, 0.34, [
      [
        [secured, track],
        [unlocked, track],
      ],
      [[secured, track], [secured, track], 0.54],
      [[unlocked, track], [unlocked, track], 0.54],
    ]),
    // A swipe raises ClearBolt in here, and nothing outside can reach this loop.
    iso.rule(
      "iso-wire ci-lead",
      [x + inner, y, swipe],
      [unlocked, y, swipe],
      [unlocked, y, track],
      [x + 4.2, y, track],
      [x + 4.2, y, swipe],
    ),
    ...iso.shadow(tag, y),
    ...iso.solid({ ...tag, y, h: 0.22, material: "brass" }),
    iso.score({ ...tag, hx: 1.02, hz: 0.31, r: 0.05 }, y + 0.22, "iso-scribe"),
    iso.inscribe("ClearBolt", [tag.x - 0.96, y + 0.22, tag.z + 0.16], 0.45, "iso-engraving ci-on-brass"),
    ...rows.flatMap((row) => [
      iso.ring([x + inner, y, z + row], 0.24, "iso-bezel"),
      iso.ring([x + inner, y, z + row], 0.13, "ci-pin"),
    ]),
    ...iso.socket("id", { x: x - 4.05, z: key.z, hx: 1.24, hz: 0.72, r: 0.12 }, y, sunk),
    ...iso.solid({ ...key, y, h: 0.26, material: "brass" }),
    iso.score({ ...key, hx: 1.68, hz: 0.42, r: 0.06 }, y + 0.26, "iso-paper-top"),
    iso.inscribe('"server-room"', [key.x - 1.56, y + 0.26, key.z + 0.15], 0.4, "iso-ink"),
    ...iso.tape({ from: x - 4.7, to: x + birthplate.hx, z: z + 2.5, y, hang: 0.6, stamps: [x - 3.75] }),
    iso.inscribe("#" + seq + " " + leaf, [x - 3, y, z + 2.7], 0.6, "iso-ink"),
    iso.ball([secured, y, track], 0.38),
  ]
}

const cap = { hz: 0.56, r: 0.22, h: 0.28 }
/** One outcome or one command. `mark` is fitted at the far end of it. */
function caps(
  { iso }: Bench,
  [x, y, z]: Spot,
  hx: number,
  name: string,
  material: Material,
  mark: (at: Spot) => Part,
): Part {
  const at = { ...cap, x, z, hx }
  return [
    ...iso.shadow(at, y),
    ...iso.solid({ ...at, y, material }),
    iso.inscribe(
      name,
      [x - hx + 0.26, y + cap.h, z + 0.18],
      0.5,
      material === "enamel"
        ? "iso-engraving ci-top-enamel"
        : material === "steel"
          ? "iso-engraving ci-top-steel"
          : "iso-engraving iso-flat",
    ),
    ...mark([x + hx - 0.46, y + cap.h, z]),
  ]
}

function started(bench: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = bench
  const detent = 0.17
  return [
    ...plate(bench, [x, y, z], "start()", 2.95, 2.35, 0.8),
    ...caps(bench, [x, y, z + rows[0]], 2.5, "Started", "enamel", (at) => [
      fit.glow.at(at, 0.5),
      iso.ring(at, 0.24, "iso-bezel"),
      iso.ring(at, 0.15, "ci-lit"),
    ]),
    ...caps(bench, [x, y, z + rows[1]], 2.5, "AlreadyStarted", "body", (at) => [
      iso.ring(at, 0.24, "iso-bezel"),
    ]),
    ...caps(bench, [x, y, z + rows[2]], 2.5, "InputMismatch", "steel", ([cx, cy, cz]) => [
      iso.ring([cx, cy, cz], 0.27, "ci-cross"),
      iso.rule("ci-cross", [cx - detent, cy, cz], [cx + detent, cy, cz]),
      iso.rule("ci-cross", [cx, cy, cz - detent], [cx, cy, cz + detent]),
    ]),
  ]
}

/** `hx` is half the length of a cap, and `leads` are the ends of the leads that go under them. */
function accepts(bench: Bench, [x, y, z]: Spot, hx: number, leads: Part = []): Part {
  return [
    ...plate(bench, [x, y, z], "accepts", hx + 0.45, 2.3, 0.95),
    ...leads,
    ...commands.flatMap((name, i) => caps(bench, [x, y, z + rows[i]!], hx, name, "body", () => [])),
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
    .class("iso", "ci-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, fit.glow.defs, ...draw({ iso, fit }))
}

/** Side by side, with start() pulled forward and the glass standing on its edge. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 722 378", { scale: 34, x: 312, y: 158 }, (bench) => {
    const { iso } = bench
    const level = 0.95
    const seam = 6.35
    const outside = 10.1
    const lead = (from: number, to: number) =>
      rows.map((row) => iso.rule("iso-wire ci-lead", [from, level, row], [to, level, row]))
    return [
      ...birth(bench, [0, level, 0]),
      ...iso.solid({ x: 0.78, z: 4.15, hx: 0.42, hz: 0.8, y: 0.42, h: 0.28, r: 0.06, material: "brass" }),
      ...lead(inner, seam),
      iso.face("iso-glass", [seam, -0.2, 3.4], [seam, -0.2, -3.4], [seam, 2.3, -3.4], [seam, 2.3, 3.4]),
      ...accepts(bench, [outside, level, 0], 2.15, lead(seam + 0.05, outside)),
      ...started(bench, [1.5, 0.7, 7.25]),
    ]
  })

/** Stacked for a narrow page, where the same plates side by side would be too small to read. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 430 714", { scale: 34, x: 215, y: 82 }, (bench) => {
    const { iso } = bench
    // Between the two plates, and high enough that its edge crosses no name on the lower one.
    const [middle, sheet, floor] = [-7.6, -11.5, -17.5] as const
    const rod = (x: number, z: number) => iso.rule("iso-rod", [x, -0.8, z], [x, middle, z])
    // Long enough that no lead comes down across a name.
    const half = 3.4
    const lead = (from: number, to: number) =>
      rows.map((row) => iso.rule("iso-wire ci-lead", [inner, from, row], [inner, to, row]))
    return [
      ...accepts(bench, [inner - half + 0.4, floor, 0], half),
      ...lead(floor + cap.h, sheet),
      iso.face("iso-glass", [-4.8, sheet, -3.4], [5.3, sheet, -3.4], [5.3, sheet, 3.4], [-4.8, sheet, 3.4]),
      ...lead(sheet, middle - 0.95),
      rod(-2.6, 2),
      rod(2.6, -2),
      ...birth(bench, [0, middle, 0]),
      ...started(bench, [0, 0, 0]),
    ]
  })

export const BirthBoundaryCutaway = Html.component({
  name: "MotiveBirthBoundaryCutaway",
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
      .class("ci-cutaway")
      .attrs({ "data-explorable": "birth-boundary", role: "img", "aria-label": h.props.label })
      .children(wide(h), stacked(h)),
})
