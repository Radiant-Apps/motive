import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { isometric, type Shapes, type Solid, type Spot } from "../../components/isometric.js"
import { parts } from "./kit.js"
import { plateStyles } from "./styles.js"

const slab = 0.95
const deck = slab + 0.72
const leaves = [
  ["Live", -2.55],
  ["Muted", 0],
  ["OnHold", 2.55],
] as const
const base = { hx: 5.7, hz: 4.25, r: 0.4 }
const ended: Solid = { x: 3.85, z: 0, hx: 1.45, hz: 3.6, y: slab, h: deck - slab, r: 0.32 }
const leaf: Solid = { x: -3.55, hx: 1.6, hz: 0.92, y: slab, h: deck - slab, r: 0.26 }
const connected: Solid = { x: -3.45, hx: 1.95, hz: 3.95, y: slab, h: deck - slab, r: 0.36 }
const right = ({ x = 0, hx }: Solid) => x + hx
const reach = ended.x! - ended.hx

/** Both halves stand on the same base and end in the same place. Only who declares HangUp differs. */
function half(h: SiteView<never>, name: "Flat" | "Compound") {
  const iso = isometric<never>(h, { scale: 28, x: 199, y: 141, id: h.id(name) })
  const { block, edge, plank, label, terminal } = parts<never>(h, iso)
  const hangUp = (from: number, z: number): Shapes<never> => [
    ...plank({ from, to: reach, z, hz: 0.52, y: deck }),
    label("HangUp", [(from + reach) / 2, deck, z + 0.2], 0.6),
  ]
  const child = (text: string, z: number, y: number): Shapes<never> => [
    ...block({ ...leaf, z, y, h: y === slab ? leaf.h : 0.3 }),
    iso.inscribe(text, [leaf.x! - 1.25, y === slab ? deck : y + 0.3, z + 0.24], 0.68),
  ]
  const from = right(leaf)
  const [stub, open] = [from + 3.3, leaves[2][1]]
  const spot = (x: number, z: number): Spot => [x, deck, z]
  return h.svg
    .class("iso")
    .attr("viewBox", "0 0 398 266")
    .children(
      iso.defs,
      ...block({ ...base, h: slab }),
      iso.engrave(name, [-base.hx + 0.5, 0.22, base.hz], 0.7),
      ...(name === "Flat"
        ? [
            ...child("Live", leaves[0][1], slab),
            ...hangUp(from, leaves[0][1]),
            ...child("Muted", leaves[1][1], slab),
            ...hangUp(from, leaves[1][1]),
            ...child("OnHold", leaves[2][1], slab),
            iso.rule(
              "gs-missing",
              spot(stub, open - 0.52),
              spot(from, open - 0.52),
              spot(from, open + 0.52),
              spot(stub, open + 0.52),
            ),
            iso.inscribe("HangUp?", spot(from + 0.56, open + 0.14), 0.6, "iso-engraving gs-missing-name"),
          ]
        : [
            ...block(connected),
            edge("Connected", connected, deck, true),
            iso.engrave("Connected", [connected.x! - connected.hx + 0.35, slab + 0.16, connected.hz], 0.56),
            ...leaves.flatMap(([text, z]) => child(text, z, deck)),
            ...hangUp(right(connected), 0),
          ]),
      ...block(ended),
      ...terminal([ended.x!, deck, -0.35], 0.78),
      iso.inscribe("Ended", [ended.x! - 0.98, deck, 1.75], 0.68),
    )
}

export const HierarchyPlate = Html.component({
  name: "MotiveHierarchyPlate",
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
      .class("gs-hierarchy")
      .attrs({ "data-explorable": "hierarchy-plate", role: "img", "aria-label": h.props.label })
      .children(h.div.children(half(h, "Flat"), half(h, "Compound"))),
})
