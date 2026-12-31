import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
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
const thick = 0.95
/** Words set on the middle of a cap. */
const middle = (text: ReturnType<Bench["iso"]["inscribe"]>) => text.attr("text-anchor", "middle")

/** A plate and its name. `origin` is the middle of its top. */
function plate({ iso }: Bench, [x, y, z]: Spot, name: string, hx: number, hz: number): Part {
  return [
    ...iso.shadow({ x, z, hx: hx + 0.05, hz: hz + 0.05 }, y - thick),
    ...iso.solid({ x, z, y: y - thick, hx, hz, h: thick, r: 0.36 }),
    iso.engrave(name, [x - hx + 0.42, y - thick + 0.2, z + hz], 0.66),
  ]
}

/** Where the marble rests, which is where `send` comes back in, and the arming that goes out. */
const rest = { x: -0.9, z: 0.46 }
const token = { x: 2.7, z: -0.62, hx: 2.05, hz: 0.6, r: 0.14 }

function snapshot(bench: Bench, [x, y, z]: Spot, wires: Part = []): Part {
  const { iso, fit } = bench
  const key = { ...token, x: x + token.x, z: z + token.z }
  const [from, to, track] = [x - 3.9, x + rest.x, z + rest.z]
  return [
    ...plate(bench, [x, y, z], "Snapshot", 5, 3.2),
    ...fit.field([x - 3.4, y, z - 2.1], { name: "prId", value: "#418", hx: 1.2 }),
    ...fit.field([x + 0.15, y, z - 2.1], { name: "sha", value: "a1b2c3", hx: 1.5 }),
    ...iso.groove("rest", y, 0.36, [
      [
        [from, track],
        [to, track],
      ],
      [[from, track], [from, track], 0.54],
      [[to, track], [to, track], 0.54],
    ]),
    ...wires,
    // The arming is saved, sealed. Whatever runs under it is on the other side of the glass.
    ...iso.shadow(key, y),
    ...iso.solid({ ...key, y, h: 0.5, material: "brass" }),
    iso.score({ ...key, hx: key.hx - 0.2, hz: 0.42, r: 0.06 }, y + 0.5, "iso-paper-top"),
    iso.inscribe("idempotencyKey", [key.x - 1.68, y + 0.5, key.z + 0.14], 0.4, "iso-ink"),
    ...iso.tape({ from: x - 4.55, to: x + 5, z: z + 2.25, y, hang: 0.6, stamps: [x - 3.6] }),
    iso.inscribe("#2 Scanning", [x - 2.85, y, z + 2.45], 0.6, "iso-ink"),
    iso.ball([to, y, track], 0.38),
  ]
}

const layer = { hx: 3.72, hz: 3.2 }
const run = { x: 0.96, z: -0.65, hx: 2, hz: 1.35, r: 0.28 }
const lid = 1.15
/** The line that `send` goes back on, and how far it gets before it leaves the plate. */
const back = 0.3
const caps = [
  { name: "Done", x: -1.4, material: "enamel", ink: "sc-value" },
  { name: "Error", x: 0.5, material: "brass", ink: "sc-on-brass" },
  { name: "Defect", x: 2.48, material: "steel", ink: "sc-on-gunmetal" },
] as const

/** `lead` is painted on the plate before anything stands on it. */
function effectLayer(bench: Bench, [x, y, z]: Spot, reach: number, lead: Part = []): Part {
  const { h, iso, fit } = bench
  const housing = { ...run, x: x + run.x, z: z + run.z }
  const [left, front] = [housing.x - run.hx, housing.z + run.hz]
  const row = z + 2.25
  // Far enough along the line that the near corner of the housing stands clear of its lettering.
  const tag = { x: left - 1.36, z: z + back, hx: 0.58, hz: 0.36, r: 0.1 }
  return [
    ...plate(bench, [x, y, z], "Effect Layer", layer.hx, layer.hz),
    ...lead,
    iso.rule("iso-wire", [left + 0.2, y, tag.z], [x - reach, y, tag.z]),
    ...caps.map(({ x: at }) => {
      const out = Math.max(x + at, left + 0.3)
      return iso.rule("iso-wire", [out, y, front], [out, y, row])
    }),
    ...iso.shadow(tag, y),
    ...iso.solid({ ...tag, y, h: 0.12, material: "brass" }),
    middle(iso.inscribe("send", [tag.x, y + 0.12, tag.z + 0.14], 0.46, "iso-engraving sc-on-brass")),
    ...fit.pod(housing, y, lid, "RunScan"),
    ...caps.flatMap(({ name, x: at, material, ink }) => {
      const cap = { x: x + at, z: row, hx: 0.87, hz: 0.52, r: 0.5 }
      return [
        ...iso.shadow(cap, y),
        ...(name === "Defect"
          ? [iso.score({ ...cap, hx: cap.hx + 0.15, hz: cap.hz + 0.15, r: 0.64 }, y, "sc-optional-ring")]
          : []),
        h.g
          .class("sc-cap")
          .attr("data-outcome", name)
          .children(
            ...iso.solid({ ...cap, y, h: 0.42, material }, true),
            iso.score({ ...cap, hx: cap.hx - 0.1, hz: cap.hz - 0.1, r: 0.4 }, y + 0.42, "iso-seam"),
            middle(iso.inscribe(name, [cap.x, y + 0.42, row + 0.14], 0.41, "iso-engraving " + ink)),
          ),
      ]
    }),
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
    .class("iso", "sc-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, fit.defs, ...draw({ h, iso, fit }))
}

/** Side by side, with the glass standing on its edge between them. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 722 398", { scale: 34, x: 288, y: 162 }, (bench) => {
    const { iso } = bench
    const level = 0.95
    const seam = 6
    const [cx, cz] = [10.72, 0.2]
    const key = token.z
    const send = cz + back
    const collar = (x: number, z: number) =>
      iso.solid({ x, z, hx: 0.36, hz: 0.27, y: level - 0.2, h: 0.4, r: 0.1, material: "brass" })
    return [
      ...snapshot(
        bench,
        [0, level, 0],
        [iso.rule("iso-wire", [5, level, send], [rest.x + 0.5, level, send])],
      ),
      iso.rule("iso-wire", [token.x + token.hx, level, key], [seam, level, key]),
      iso.rule("iso-wire", [5, level, send], [seam, level, send]),
      ...[key, send].flatMap((z) => collar(seam - 0.36, z)),
      iso.face("iso-glass", [seam, -0.2, 3.5], [seam, -0.2, -3.5], [seam, 2.3, -3.5], [seam, 2.3, 3.5]),
      ...effectLayer(bench, [cx, level, cz], cx - seam - 0.36, [
        iso.rule("iso-wire", [seam + 0.36, level, key], [cx + run.x, level, key]),
      ]),
      ...[key, send].flatMap((z) => collar(seam + 0.36, z)),
    ]
  })

/** Stacked for a narrow page, where the same plates side by side would be too small to read. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 430 744", { scale: 36, x: 215, y: 98 }, (bench) => {
    const { iso } = bench
    const [above, sheet, floor] = [-1.05, -9, -16.55] as const
    const key: Spot = [2.25, floor + lid, -0.62]
    const send: Spot = [-3.4, floor, back]
    const fall = ([x, y, z]: Spot, from: number, to: number) =>
      iso.rule("iso-wire", [x, Math.max(y, from), z], [x, to, z])
    const collar = ([x, , z]: Spot, y: number) =>
      iso.solid({ x, z, hx: 0.22, hz: 0.22, r: 0.22, y, h: 0.16, material: "brass" }, true)
    const glass = { hx: 4.6, hz: 3.3 }
    return [
      ...effectLayer(bench, [0, floor, 0], -send[0]),
      ...collar(key, key[1]),
      ...collar(send, floor),
      ...[key, send].flatMap((at) => [fall(at, floor, sheet), ...collar(at, sheet - 0.16)]),
      iso.face(
        "iso-glass",
        [-glass.hx, sheet, -glass.hz],
        [glass.hx, sheet, -glass.hz],
        [glass.hx, sheet, glass.hz],
        [-glass.hx, sheet, glass.hz],
      ),
      ...[key, send].flatMap((at) => [...collar(at, sheet), fall(at, sheet + 0.16, above - thick)]),
      ...snapshot(bench, [0, above, 0]),
    ]
  })

export const ActivityBoundaryCutaway = Html.component({
  name: "MotiveActivityBoundaryCutaway",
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
      .class("sc-cutaway")
      .attrs({
        "data-explorable": "activity-boundary-cutaway",
        role: "img",
        "aria-label": h.props.label,
      })
      .children(wide(h), stacked(h)),
})
