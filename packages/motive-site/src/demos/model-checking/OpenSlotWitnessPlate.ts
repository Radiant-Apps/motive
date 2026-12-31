import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { type Flat, isometric, type Isometric, type Shapes, type Spot } from "../../components/isometric.js"
import { ball, controls, type Parts, parts, rolls } from "./kit.js"
import { plateStyles } from "./styles.js"
import { replay, verdicts } from "./harness.js"

const top = 0.9
const sheet = { scale: 36, x: 200, y: 126 }
const viewBox = "0 0 380 310"
const coordinator = { hx: 3.7, hz: 2.75, r: 0.36, h: top }
/** The child stands in front of its parent, and the same size on both sides. */
const worker = { x: 2.6, z: 5.15, hx: 3.05, hz: 1.6, r: 0.3, h: top }
const front = worker.z + worker.hz
const joint = 2.3

const Running: Flat = [-2.45, -0.75]
const Complete: Flat = [2.4, -0.75]
const NeedsAttention: Flat = [2.4, 1.3]
const wells = { Running, NeedsAttention }
const corner: Flat = [Running[0], NeedsAttention[1]]
const dish = 0.78
const half = 0.32
const size = 0.46

const motion = rolls("open-slot-witness", sheet, top, [
  ["Running-NeedsAttention", Running, corner, NeedsAttention],
])

/** Whether the failing child has been injected. Everything else on the plate follows from it. */
const Model = Schema.Struct({ injected: Schema.Boolean })
type Model = typeof Model.Type
const Message = Schema.Literals(["Inject", "Reset"])
type Message = typeof Message.Type

interface Bench {
  readonly iso: Isometric<Message>
  readonly fit: Parts<Message>
}
type Part = Shapes<Message>
const on = ([x, z]: Flat, y = top): Spot => [x, y, z]

function drawing(h: SiteView<Message>, side: string, label: string, draw: (bench: Bench) => Part) {
  const id = h.id(side)
  const iso = isometric(h, { ...sheet, id })
  const fit = parts(h, iso, id)
  return h.svg
    .class("iso")
    .attrs({ viewBox, role: "img", "aria-label": label, "data-panel": side })
    .children(iso.defs, fit.defs, ...draw({ iso, fit }))
}

/** The parent's bed, its name, and the names both panels cut into it. */
const parent = ({ iso, fit }: Bench): Part => [
  ...iso.shadow(coordinator),
  ...iso.solid(coordinator),
  iso.engrave("Coordinator", [-coordinator.hx + 0.35, 0.27, coordinator.hz], 0.52),
  fit.name("Running", [Running[0] - 0.95, top, Running[1] - 1.05], size),
  fit.name("Exit.succeed", [-1.3, top, Running[1] - 0.52], 0.42),
  fit.name("Complete", [Complete[0] - 2.95, top, Complete[1] + 0.84], size),
]
/** The verdict's place, at the back of the bed. */
const badge = { x: 2.08, z: -2.2, hx: 1.42, hz: 0.38 }

/** Only success was tried, so the parent's other branch and the child's inside are drawn as absent. */
function hopefulPanel(bench: Bench): Part {
  const { iso, fit } = bench
  const unseen = { ...worker, hx: 0.5, hz: 0.5, r: 0.26 }
  const inside = worker.z + 0.12
  const lid = top + 0.1
  const cells = [-1.45, 0.05, 1.55].map((dx) => worker.x + dx)
  return [
    ...parent(bench),
    ...fit.track(top, half, [[Running, Complete]], { Running }, 0.76),
    ...iso.bowl(on(Complete), dish),
    iso.face(
      "iso-ghost",
      on([Running[0] - half, Running[1] + 0.92]),
      on([Running[0] + half, Running[1] + 0.92]),
      on([Running[0] + half, corner[1] - half]),
      on([NeedsAttention[0] - 0.8, corner[1] - half]),
      on([NeedsAttention[0] - 0.8, corner[1] + half]),
      on([Running[0] - half, corner[1] + half]),
    ),
    iso.score({ x: NeedsAttention[0], z: NeedsAttention[1], hx: 0.74, hz: 0.74, r: 0.3 }, top, "iso-ghost"),
    fit.name("NeedsAttention", [-1.75, top, 2.24], size),
    ...fit.plaque(badge, top, verdicts.hopeful, "quiet"),
    iso.ball(on(Complete), ball),
    // The child is a closed box. Its lid is screwed down over whatever is in it.
    ...iso.shadow(worker),
    ...iso.solid({ ...worker, material: "steel" }),
    ...iso.solid({
      ...worker,
      hx: worker.hx - 0.16,
      hz: worker.hz - 0.16,
      r: 0.2,
      y: top,
      h: 0.1,
      material: "steel",
    }),
    ...[-1, 1].flatMap((side) =>
      iso.screw([worker.x + side * (worker.hx - 0.45), top + 0.1, worker.z + worker.hz - 0.45]),
    ),
    ...cells.map((x) => iso.score({ ...unseen, x, z: inside }, lid, "iso-ghost mc-on-steel")),
    ...cells
      .slice(1)
      .map((x, i) =>
        iso.rule("iso-ghost mc-on-steel", [cells[i]! + 0.5, lid, inside], [x - 0.5, lid, inside]),
      ),
    iso.engrave("Worker", [worker.x - worker.hx + 0.35, 0.24, front], 0.56, "iso-engraving iso-on-steel"),
    // The brass key runs along z here, from the parent's slot down to the child.
    iso.face(
      "iso-key",
      ...(
        [
          [-0.62, -0.78],
          [-0.5, -0.36],
          [-0.5, 0.36],
          [-0.62, 0.78],
          [0.62, 0.78],
          [0.5, 0.36],
          [0.5, -0.36],
          [0.62, -0.78],
        ] as const
      ).map(([u, v]): Spot => [joint + u, top, (coordinator.hz + worker.z - worker.hz) / 2 + v]),
    ),
    iso.inscribe("Pool", [joint - 0.45, top, 3.29], 0.38, "iso-engraving iso-flat mc-on-brass"),
  ]
}

function honestPanel(h: SiteView<Message>, bench: Bench, { injected }: Model): Part {
  const { iso, fit } = bench
  const lane = worker.z - 0.35
  const drum = { x: worker.x - 2.05, z: lane, r: 0.62 }
  const steps = [-0.45, 1.05, 2.4].map((dx): Flat => [worker.x + dx, lane])
  const [working, , failed] = steps as [Flat, Flat, Flat]
  return [
    ...parent(bench),
    ...fit.track(
      top,
      half,
      [
        [Running, Complete],
        [Running, corner],
        [corner, NeedsAttention],
      ],
      { Running, NeedsAttention },
      0.76,
    ),
    ...iso.bowl(on(Complete), dish),
    fit.name("Exit.fail", [-1.75, top, corner[1] - 0.5], 0.42),
    fit.name("NeedsAttention", [-1.75, top, 2.24], size),
    h.g.class("mc-late").children(fit.lamp([3.32, top, 2.36], "fault", injected, 0.95)),
    ...fit.plaque(badge, top, verdicts.honest, "fault"),
    iso
      .ball(on(wells[replay(injected).leaf]), ball)
      .attr("data-roll", injected ? "Running-NeedsAttention" : undefined),
    // The child's own machine, open, with a pool of its own.
    ...iso.shadow(worker),
    ...iso.solid(worker),
    iso.engrave("WorkerModel", [worker.x - worker.hx + 0.35, 0.24, front], 0.56),
    ...iso.groove("child", top, 0.28, [
      [working, failed],
      ...steps.map((at): readonly [Flat, Flat, number] => [at, at, 0.48]),
    ]),
    // Failed ends the run, so its pocket has a drain.
    iso.ring(on(failed, top - 0.12), 0.17, "iso-drain"),
    iso.rule("iso-wire", [drum.x + 0.6, top, lane], [working[0] - 0.5, top, lane]),
    iso.ring([drum.x, top, drum.z], drum.r * 1.14, "iso-bezel"),
    ...iso.shadow({ x: drum.x, z: drum.z, hx: drum.r, hz: drum.r, r: drum.r }, top),
    h.g.class("iso-brass").children(...iso.drum({ ...drum, y: top, h: 0.62 })),
    fit.name("LocalPool", [worker.x - worker.hx + 0.28, top, worker.z + 1.2], size),
    fit.name("Blocked", [worker.x + 0.3, top, worker.z + 1.0], size),
  ]
}

export const OpenSlotWitnessPlate = Html.component({
  name: "MotiveOpenSlotWitnessPlate",
  props: Schema.Struct({ title: Schema.String, caption: Schema.String }),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: (): Model => ({ injected: false }),
  update: (_, message): Model => ({ injected: message === "Inject" }),
  head: () => [HtmlHead.style(plateStyles + motion)],
  view(h, model) {
    const { injected } = model
    const { status, leaf, steps } = replay(injected)
    // Running names a status and a state, and once is enough to hear.
    const at = status === leaf ? `Coordinator in ${leaf}` : `Coordinator at ${status} ${leaf}`
    return h.figure
      .class("mc-plate")
      .attrs({ "data-explorable": "open-slot-witness", role: "group", "aria-label": h.props.title })
      .children(
        h.div.class("mc-panels").children(
          drawing(
            h,
            "hopeful",
            `Coordinator checked with Exit.succeed alone, verdict ${verdicts.hopeful}. Worker is closed, and NeedsAttention is never visited`,
            hopefulPanel,
          ),
          drawing(
            h,
            "honest",
            `WorkerModel open, verdict ${verdicts.inside}, beside Coordinator checked with Exit.fail. ${at}, verdict ${verdicts.honest}`,
            (bench) => honestPanel(h, bench, model),
          ),
        ),
        ...controls(
          h,
          [
            ["Inject", "Inject Exit.fail", !injected],
            ["Reset", "Reset", injected],
          ],
          injected
            ? `Replayed ${steps.join(", ")}: ${status} ${leaf}, verdict ${verdicts.honest}`
            : `${at}, verdict ${verdicts.honest}`,
        ),
        h.figcaption(h.props.caption),
      )
  },
})
