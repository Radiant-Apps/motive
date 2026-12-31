import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { type Flat, isometric, type Spot } from "../../components/isometric.js"
import { ball, controls, parts, rolls } from "./kit.js"
import { plateStyles } from "./styles.js"
import { lastStep, type Leaf, replay, verdict, Verdict } from "./witness.js"

const top = 0.95
const bed = { hx: 8.3, hz: 3.4, r: 0.42, h: top }
const sheet = { scale: 33, x: 378, y: 194 }
/** The order's own lane runs along the front. Release and Freeze each climb to the back one. */
const [front, back] = [1.4, -1.95]
const wells: Readonly<Record<Leaf, Flat>> = {
  Funded: [-7.1, front],
  Released: [-7.1, back],
  Disputed: [-1.65, front],
  Frozen: [1.9, back],
  Refunded: [4.1, front],
}
const { Funded, Released, Disputed, Frozen, Refunded } = wells
const climb: Flat = [Disputed[0], back]
const turn: Flat = [Refunded[0], back]
const dish = 0.92

const motion = rolls("escrow-explorer", sheet, top, [
  ["Funded-Disputed", Funded, Disputed],
  ["Disputed-Frozen", Disputed, climb, Frozen],
  ["Frozen-Refunded", Frozen, turn, Refunded],
])

/** The exit's outline, `half` a channel to each side, from Frozen round the corner to Refunded. */
const exit = (half: number, from: number, to: number): Spot[] =>
  (
    [
      [from, back - half],
      [turn[0] + half, back - half],
      [turn[0] + half, to],
      [turn[0] - half, to],
      [turn[0] - half, back + half],
      [from, back + half],
    ] as const
  ).map(([x, z]) => [x, top, z])

/** `exit` is whether Frozen has a rule for AwardRefund. `step` is how much of the witness has run. */
const Model = Schema.Struct({ exit: Schema.Boolean, step: Schema.Int, verdict: Verdict })
type Model = typeof Model.Type
const Message = Schema.Literals(["Step", "Toggle", "Reset"])
type Message = typeof Message.Type

const opened = (exit: boolean): Model => ({ exit, step: 0, verdict: verdict(exit) })
const say = (count: number) => (count === 1 ? "1 step" : count + " steps")

function drawing(h: SiteView<Message>, model: Model) {
  const id = h.id("iso")
  const iso = isometric(h, { ...sheet, id })
  const { defs, event, lamp, name, plaque, track } = parts(h, iso, id)
  const { status, leaf, commits } = replay(model.exit, model.step)
  const before = model.step > 0 ? replay(model.exit, model.step - 1).leaf : undefined
  const on = ([x, z]: Flat, y = top): Spot => [x, y, z]
  const below = (text: string, [x, z]: Flat, half: number, drop: number) =>
    name(text, [x - half, top, z + drop], 0.6)
  const collar = { x: Frozen[0], z: Frozen[1], hx: 1.06, hz: 1.06, r: 0.42 }
  return h.svg
    .class("iso")
    .attrs({
      viewBox: "0 0 760 360",
      role: "img",
      "aria-label": `Escrow at ${status} ${leaf} after ${say(commits)}, verdict ${model.verdict}`,
      "data-leaf": leaf,
    })
    .children(
      iso.defs,
      defs,
      ...iso.shadow(bed),
      ...iso.solid(bed),
      ...[-1, 1].flatMap((side) => iso.screw([side * (bed.hx - 0.42), top, side * (bed.hz - 0.42)])),
      ...iso.tape({
        from: 5.75,
        to: bed.hx + 0.04,
        z: -1.3,
        y: top + 0.01,
        hang: 0.8,
        stamps: Array.from({ length: commits }, (_, i) => 6.35 + i * 0.78),
      }),
      iso.score({ ...collar }, top, "mc-brass"),
      ...track(
        top,
        0.36,
        [
          [Funded, Released],
          [Funded, Refunded],
          [Disputed, climb],
          [climb, Frozen],
        ],
        { Funded, Disputed, Frozen },
      ),
      h.g
        .class("mc-missing")
        .attr("data-in", model.exit ? "false" : "true")
        .children(iso.face("iso-ghost", ...exit(0.36, Frozen[0] + 1.12, front - dish - 0.12))),
      h.g
        .class("iso-part", "mc-exit")
        .attr("data-in", model.exit ? "true" : "false")
        .children(
          ...iso.open(
            "mouths",
            top,
            [
              [Frozen, Frozen, 0.8],
              [Refunded, Refunded, dish * 1.05],
            ],
            [
              iso.face("mc-brass", ...exit(0.6, Frozen[0], front)),
              ...iso.groove("exit", top, 0.36, [
                [Frozen, turn],
                [turn, Refunded],
              ]),
            ],
          ),
          event("AwardRefund", [turn[0] + 1.15, top, 0.42], "z"),
        ),
      ...iso.bowl(on(Released), dish),
      ...iso.bowl(on(Refunded), dish),
      below("Funded", Funded, 0.95, 1.5),
      below("Disputed", Disputed, 1.15, 1.5),
      below("Refunded", Refunded, 1.2, 1.6),
      name("Frozen", [Frozen[0] - 0.9, top, Frozen[1] + 1.62], 0.6),
      name("Released", [Released[0] + 1.15, top, Released[1] - 0.45], 0.6),
      event("Release", [Funded[0] + 1.22, top, 0.6], "z"),
      event("OpenDispute", [-6.05, top, front + 0.88]),
      event("Freeze", [-1.1, top, back + 0.84]),
      event("AwardRefund", [-0.55, top, front + 0.88]),
      h.g
        .class("mc-late")
        .children(
          lamp([Frozen[0] + 1.42, top, Frozen[1] - 0.92], "fault", !model.exit && leaf === "Frozen"),
        ),
      ...plaque({ x: 6.74, z: 1.6, hx: 1.48, hz: 0.42 }, top, model.verdict, model.exit ? "ok" : "fault"),
      iso.ball(on(wells[leaf]), ball).attr("data-roll", before && before + "-" + leaf),
    )
}

export const EscrowExplorerPlate = Html.component({
  name: "MotiveEscrowExplorerPlate",
  props: Schema.Struct({ title: Schema.String, caption: Schema.String }),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: () => opened(false),
  update({ model }, message): Model {
    if (message === "Toggle") return opened(!model.exit)
    if (message === "Reset") return { ...model, step: 0 }
    return { ...model, step: Math.min(model.step + 1, lastStep(model.exit)) }
  },
  head: () => [HtmlHead.style(plateStyles + motion)],
  view(h, model) {
    const { status, leaf } = replay(model.exit, model.step)
    return h.figure
      .class("mc-plate")
      .attrs({ "data-explorable": "escrow-explorer", role: "group", "aria-label": h.props.title })
      .children(
        h.div.class("mc-crop").children(drawing(h, model)),
        ...controls(
          h,
          [
            ["Step", "Step witness", model.step < lastStep(model.exit)],
            ["Toggle", model.exit ? "Remove Frozen exit" : "Add Frozen exit", true],
            ["Reset", "Reset", model.step > 0],
          ],
          `Step ${model.step}: ${status} ${leaf}, verdict ${model.verdict}`,
        ),
        h.figcaption(h.props.caption),
      )
  },
})
