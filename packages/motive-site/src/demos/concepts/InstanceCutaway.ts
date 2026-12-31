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
import { parts } from "./kit.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
type Iso = Isometric<never>
interface Bench {
  readonly iso: Iso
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

function snapshot(bench: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = bench
  const key = { x: x + 2.75, z: z + 0.42, hx: 1.95, hz: 0.64, r: 0.14 }
  const [from, rest] = [x - 3.95, x - 1.15]
  const track = z + 0.38
  return [
    ...plate(bench, [x, y, z], "Snapshot", 5, 3.2, 0.95),
    ...fit.field([x - 3.4, y, z - 2.1], { name: "ticketId", value: "42", hx: 1.2 }),
    ...fit.field([x - 0.05, y, z - 2.1], { name: "assignee", value: "Sam", hx: 1.24 }),
    fit.timer([x + 3.3, y, z - 2.1], "Reminder", true),
    ...iso.groove("rest", y, 0.36, [
      [
        [from, track],
        [rest, track],
      ],
      [[from, track], [from, track], 0.54],
      [[rest, track], [rest, track], 0.54],
    ]),
    // The key is saved, sealed. What it opens is on the other side of the glass.
    ...iso.shadow(key, y),
    ...iso.solid({ ...key, y, h: 0.5, material: "brass" }),
    iso.score({ ...key, hx: 1.71, hz: 0.44, r: 0.06 }, y + 0.5, "iso-paper-top"),
    iso.inscribe('"stripe-prod"', [x + 1.19, y + 0.5, z + 0.57], 0.4, "iso-ink"),
    ...iso.tape({ from: x - 4.55, to: x + 5, z: z + 2.25, y, hang: 0.6, stamps: [x - 3.6] }),
    iso.inscribe("#2 Assigned", [x - 2.85, y, z + 2.45], 0.6, "iso-ink"),
    iso.ball([rest, y, track], 0.38),
  ]
}

const commands = ["Assign", "Pause", "Resume", "Resolve"] as const
function view(bench: Bench, [x, y, z]: Spot): Part {
  const { iso, fit } = bench
  return [
    ...plate(bench, [x, y, z], "View", 3.1, 2.75, 0.8),
    ...fit.field([x - 1.6, y, z - 1.5], { name: "id", value: "42", hx: 1.08 }),
    ...fit.field([x + 1.5, y, z - 1.5], { name: "who", value: "Sam", hx: 1.14 }),
    ...commands.flatMap((name, i) => {
      const cap = {
        x: x + (i % 2 ? 1.44 : -1.44),
        z: z + (i < 2 ? 0.35 : 1.75),
        hx: 1.24,
        hz: 0.56,
        r: 0.24,
      }
      return [
        ...iso.shadow(cap, y),
        ...iso.solid({ ...cap, y, h: 0.26 }),
        iso.inscribe(name, [cap.x - 0.98, y + 0.26, cap.z + 0.18], 0.52),
      ]
    }),
  ]
}

const provider = { x: 1.45, z: -0.85, hx: 1.6, hz: 1.35, tall: 1.3 }
/** `lead` is the line a key comes in on. It ends behind the housing. */
function ledger(bench: Bench, [x, y, z]: Spot, lead: Part = []): Part {
  const { iso, fit } = bench
  const token = { x: x - 1.62, z: z + 1.95, hx: 1.26, hz: 0.6, r: 0.16 }
  const housing = { x: x + provider.x, z: z + provider.z, hx: provider.hx, hz: provider.hz, r: 0.28 }
  const lid: Spot = [housing.x, y + provider.tall, housing.z]
  const wire = x + 0.6
  return [
    ...plate(bench, [x, y, z], "Ledger", 3.5, 3.1, 0.95),
    ...lead,
    ...iso.shadow(housing, y),
    ...iso.solid({ ...housing, y, h: provider.tall, material: "steel" }),
    iso.engrave(
      "Provider",
      [housing.x - housing.hx + 0.36, y + 0.42, housing.z + housing.hz],
      0.6,
      "iso-engraving iso-on-steel",
    ),
    iso.ring(lid, 0.78, "iso-seam"),
    fit.glow(lid, 1.05),
    iso.ring(lid, 0.42, "iso-bezel"),
    iso.ring(lid, 0.28, "iso-lamp"),
    iso.rule(
      "iso-wire",
      [wire, y, housing.z + housing.hz],
      [wire, y, token.z],
      [token.x + token.hx, y, token.z],
    ),
    ...iso.shadow(token, y),
    ...iso.solid({ ...token, y, h: 0.62, material: "enamel" }),
    iso.engrave(
      "token",
      [token.x - token.hx + 0.26, y + 0.17, token.z + token.hz],
      0.56,
      "iso-engraving iso-on-enamel",
    ),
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
    .class("iso", "cc-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, fit.defs, ...draw({ iso, fit }))
}

/** Side by side, with the View pulled forward and the glass standing on its edge. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 722 398", { scale: 34, x: 296, y: 152 }, (bench) => {
    const { iso } = bench
    const level = 0.95
    const seam = 6
    const key = 0.42
    const half = (x: number, hx: number) =>
      iso.solid({ x, z: key, hx, hz: 0.42, y: level - 0.3, h: 0.3, r: 0.1, material: "brass" })
    return [
      ...snapshot(bench, [0, level, 0]),
      ...iso.solid({ x: 0.78, z: 3.95, hx: 0.42, hz: 0.76, y: 0.42, h: 0.28, r: 0.06, material: "brass" }),
      ...half(5.5, 0.5),
      iso.face("iso-glass", [seam, -0.2, 3.5], [seam, -0.2, -3.5], [seam, 2.3, -3.5], [seam, 2.3, 3.5]),
      ...half(6.6, 0.6),
      ...ledger(
        bench,
        [10.7, level, 0.3],
        [iso.rule("iso-wire", [4.7, level, key], [10.7 + provider.x, level, key])],
      ),
      ...view(bench, [1.5, 0.7, 7.4]),
    ]
  })

/** Stacked for a narrow page, where the same plates side by side would be too small to read. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 430 744", { scale: 36, x: 215, y: 95 }, (bench) => {
    const { iso } = bench
    const [middle, sheet, floor] = [-7.7, -13.1, -17] as const
    const rod = (x: number, z: number) => iso.rule("iso-rod", [x, -0.8, z], [x, middle, z])
    return [
      ...ledger(bench, [0, floor, 0]),
      iso.rule(
        "iso-wire",
        [provider.x, floor + provider.tall, provider.z],
        [provider.x, sheet, provider.z],
      ),
      iso.face("iso-glass", [-4.6, sheet, -3.4], [4.6, sheet, -3.4], [4.6, sheet, 3.4], [-4.6, sheet, 3.4]),
      iso.rule("iso-wire", [provider.x, sheet, provider.z], [provider.x, middle - 0.95, provider.z]),
      ...snapshot(bench, [0, middle, 0]),
      rod(-2.6, 2.4),
      rod(2.6, -2.4),
      ...view(bench, [0, 0, 0]),
    ]
  })

export const InstanceCutaway = Html.component({
  name: "MotiveInstanceCutaway",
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
      .class("cc-cutaway")
      .attrs({ "data-explorable": "instance-cutaway", role: "img", "aria-label": h.props.label })
      .children(wide(h), stacked(h)),
})
