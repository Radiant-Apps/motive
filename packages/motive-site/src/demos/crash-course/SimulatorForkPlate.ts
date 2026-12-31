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
import { type Outcome, parts, type Parts } from "./kit.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
interface Bench {
  readonly iso: Isometric<never>
  readonly fit: Parts<never>
}
/** A Snapshot's slab. `origin` is the middle of its top. */
function slab({ iso }: Bench, [x, y, z]: Spot, hx: number, hz: number, name = x - hx + 0.42): Part {
  return [
    ...iso.shadow({ x, z, hx: hx + 0.05, hz: hz + 0.05 }, y - 0.9),
    ...iso.solid({ x, z, y: y - 0.9, hx, hz, h: 0.9, r: 0.36 }),
    iso.engrave("Snapshot", [name, y - 0.7, z + hz], 0.64),
  ]
}
/** The line round an active state, in the colour of its outcome once it has one. */
const lit = ({ iso }: Bench, [x, y, z]: Spot, hx: number, hz: number, outcome?: Outcome) =>
  iso
    .score({ x, z, hx: hx - 0.17, hz: hz - 0.17, r: 0.26 }, y, "cr-score")
    .attrs({ "data-on": "", "data-outcome": outcome })

const pod = { x: 3.2, z: -1.75 }
/** The Snapshot both branches start from. `leads` run out from behind its pod. */
function origin(bench: Bench, y: number, leads: Part = []): Part {
  const { iso, fit } = bench
  const well = [0.3, 0.95] as const
  const layer = { x: 3.35, z: 1.5, hx: 1.22, hz: 0.7, r: 0.16 }
  return [
    ...slab(bench, [0, y, 0], 5, 3.2),
    lit(bench, [0, y, 0], 5, 3.2),
    ...leads,
    ...fit.field([-3.46, y, -2.32], { name: "orderId", value: "ord-42", hx: 1.32, size: 0.45 }),
    ...fit.field([-0.6, y, -2.32], { name: "totalCents", value: 2500, hx: 1.32, label: 0.46 }),
    ...fit.field([-2.78, y, -0.42], { name: "paymentMethodId", value: "pm_visa", hx: 2, label: 0.44 }),
    ...iso.groove("rest", y, 0.36, [[well, well, 0.56]]),
    iso.inscribe("Order.Charging", [-4.62, y, 1.32], 0.55),
    ...fit.plaque("#3 · Running", [-1.95, y, 2.36], 2.72, 0.53),
    // No Layer is bound, so the place for one is empty.
    iso.ghost({ ...layer, y, h: 0.5 }),
    iso.score(layer, y + 0.5, "iso-ghost"),
    iso.inscribe("Layer", [layer.x - 0.8, y + 0.2, layer.z + 0.2], 0.52),
    ...fit.pod([pod.x, y, pod.z], true, [
      [pod.x - 1.35, y, pod.z + 0.76],
      [pod.x - 1.35, y, well[1]],
      [well[0] + 0.5, y, well[1]],
    ]),
    iso.ball([well[0], y, well[1]], 0.38),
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
    .class("iso", "cr-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, fit.defs, ...draw({ iso, fit }))
}

/** One strip runs back from the pod and the other runs on, so the branches part at a right angle. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 756 446", { scale: 35, x: 210, y: 182 }, (bench) => {
    const { iso, fit } = bench
    const y = 0.9
    const paper = y + 0.02
    const paid: Spot = [5.2, y, -11]
    const failed: Spot = [14.8, y, -1.1]
    const ends = [-8.7, 11.3] as const
    return [
      ...slab(bench, paid, 3.7, 2.3, 4.5),
      lit(bench, paid, 3.7, 2.3, "Paid"),
      ...origin(
        bench,
        y,
        fit.strip(
          [pod.x, paper, pod.z],
          [pod.x, paper, ends[0]],
          ["sim.resolve(ChargeCard,", "{ receiptId })"],
          0.33,
          1.95,
        ),
      ),
      ...slab(bench, failed, 3.7, 2.3),
      lit(bench, failed, 3.7, 2.3, "Failed"),
      ...fit.strip(
        [pod.x + 1.73, paper, pod.z],
        [ends[1], paper, pod.z],
        ["sim.reject(ChargeCard,", "  Cause.fail(new", "    PaymentDeclined(...)))"],
        0.27,
        0.36,
      ),
      ...fit.dish([pod.x, y, ends[0] - 1.05], 0.76, "Paid"),
      iso.ball([pod.x, y, ends[0] - 1.05], 0.38),
      iso.inscribe("Paid", [4.35, y, -10.85], 0.62),
      ...fit.field([7.15, y, -12.35], { name: "receiptId", value: "rcpt_99", hx: 1.35 }),
      ...fit.plaque("#4 · Done", [6.45, y, -9.6], 2.12, 0.5),
      ...fit.dish([ends[1] + 1.05, y, pod.z], 0.76, "Failed"),
      iso.ball([ends[1] + 1.05, y, pod.z], 0.38),
      iso.inscribe("Failed", [16.15, y, 0.5], 0.6),
      ...fit.field([15.65, y, -2.35], {
        name: "PaymentDeclined",
        value: "card_declined",
        hx: 1.85,
        label: 0.42,
      }),
      ...fit.plaque("#4 · Error", [13.72, y, 0.28], 2.12, 0.5),
    ]
  })

/** For a narrow page the strips hang from the slab's two near sides, and each ends in its own Snapshot. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 430 436", { scale: 31, x: 183, y: 122 }, (bench) => {
    const { iso, fit } = bench
    const [under, floor] = [-0.9, -3.9] as const
    const branch = (
      outcome: Outcome,
      [x, y, z]: Spot,
      status: string,
      name: string,
      value: string,
    ): Part => [
      ...slab(bench, [x, y, z], 2.4, 2.2),
      lit(bench, [x, y, z], 2.4, 2.2, outcome),
      ...fit.dish([x - 1.35, y, z - 1.38], 0.56, outcome),
      iso.ball([x - 1.35, y, z - 1.38], 0.33),
      iso.inscribe(outcome, [x - 0.42, y, z - 1.14], 0.62),
      ...fit.field([x, y, z + 0.42], { name, value, hx: 2, label: 0.45, size: 0.43 }),
      ...fit.plaque(status, [x, y, z + 1.54], 2, 0.44),
    ]
    return [
      ...fit.drape(
        "left",
        [0.4, under, 3.1],
        4.4,
        3.1,
        ["sim.resolve(", "ChargeCard,", "{ receiptId })"],
        0.4,
      ),
      ...fit.drape(
        "right",
        [4.9, under, 3.1],
        4.6,
        3.1,
        ["sim.reject(", "  ChargeCard,", "  Cause.fail(new", "    PaymentDeclined", "    (...)))"],
        0.33,
      ),
      ...branch("Paid", [2.6, floor, 5.45], "#4 · Done", "receiptId", "rcpt_99"),
      ...branch("Failed", [7.5, floor, 1], "#4 · Error", "PaymentDeclined", "card_declined"),
      ...origin(bench, 0),
    ]
  })

export const SimulatorForkPlate = Html.component({
  name: "MotiveSimulatorForkPlate",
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
      .class("cr-fork")
      .attrs({ "data-explorable": "simulator-fork", role: "img", "aria-label": h.props.label })
      .children(wide(h), stacked(h)),
})
