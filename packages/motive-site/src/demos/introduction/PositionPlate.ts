import { Effect, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  type Flat,
  type Footprint,
  isometric,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { parts } from "./kit.js"
import { connect, read, Reading, type Status } from "./reading.js"
import { plateStyles } from "./styles.js"

const Model = Schema.Struct({
  /** One Snapshot for each committed step. */
  steps: Schema.Array(Reading),
  /** What the run answered to the two commands that committed nothing. */
  handled: Schema.String,
  refused: Schema.String,
  malformed: Schema.String,
})
type Model = typeof Model.Type

/** The whole drawing comes from this run. */
const run = Effect.gen(function* () {
  const { web } = yield* connect
  const position = Effect.map(web.snapshot, read)
  yield* web.start({ version: "2.4.0" })
  const born = yield* position
  const { outcome: handled } = yield* web.send.SetTraffic({ percent: 50 })
  const { outcome: refused } = yield* web.send.SetTraffic({ percent: 25 })
  const { _tag: malformed } = yield* Effect.flip(web.send.SetTraffic({ percent: 150 }))
  const shifted = yield* position
  yield* web.send.Promote()
  return { steps: [born, shifted, yield* position], handled, refused, malformed }
}).pipe(Effect.scoped)

type Part = Shapes<never>
interface Bench {
  readonly iso: Isometric<never>
  readonly fit: ReturnType<typeof parts<never>>
}
/** A thrown path. `over` is the height it is thrown to. */
const flight = (from: Spot, over: Spot, to: Spot) =>
  Array.from({ length: 25 }, (_, i): Spot => {
    const t = i / 24
    const at = (axis: 0 | 1 | 2) =>
      (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * over[axis] + t ** 2 * to[axis]
    return [at(0), at(1), at(2)]
  })

const base = 0.7
const block = { hz: 1.25, r: 0.26 }
/** Each committed step stands higher than the one before it. */
const rise = (index: number) => base + 1.2 + index * 0.4

/** One committed step: its number and its status on top, its state and its field on the front. */
function committed({ iso, fit }: Bench, reading: Reading, at: Required<Footprint>, lid: number) {
  const left = at.x - at.hx + 0.3
  const front = at.z + at.hz - 0.34
  const field = reading.percent === null ? "v" + reading.released : reading.percent + "%"
  return fit.tinted(reading.status, [
    ...iso.solid({ ...at, y: base, h: lid - base }),
    iso.inscribe("#" + reading.seq, [left, lid, front], 0.95, "iso-engraving iso-flat in-code"),
    ...fit.glyph(reading.status, [at.x + at.hx - 0.72, lid, at.z + 0.52], 0.4),
    iso.engrave(reading.state, [left, lid - 0.58, at.z + at.hz], 0.5),
    iso.engrave(field, [left, lid - 1.05, at.z + at.hz], 0.44, "iso-engraving in-code"),
  ])
}

interface Lost {
  readonly from: number
  readonly at: Flat
}
interface Rail {
  readonly x: number
  readonly z: number
  /** Half the width of a step, and how far it is from one to the next. */
  readonly hx: number
  readonly apart: number
  /** The two commands that committed nothing: where each left the second step, and where it lies now. */
  readonly lost: readonly [Lost, Lost]
}

/** Three committed steps on one rail, and what bounced off the second. */
function rail(bench: Bench, model: Model, { x, z, hx, apart, lost }: Rail): Part {
  const { iso } = bench
  const plate = { x: x + 0.3, z, hx: apart + hx + 0.95, hz: 1.7, r: 0.4 }
  const middle = (index: number) => x + (index - 1) * apart
  const lane = z - 0.72
  const inset = Math.min(0.7, hx * 0.42)
  const hop = (index: number): Part => {
    const from: Spot = [middle(index) + hx - inset, rise(index), lane]
    const to: Spot = [middle(index + 1) - hx + inset, rise(index + 1), lane]
    const over = rise(index + 1) + 0.9 + apart * 0.16
    const [cx, high] = [(from[0] + to[0]) / 2, (rise(index) + over * 2 + rise(index + 1)) / 4]
    return [
      iso.ring(from, 0.11, "in-pin"),
      iso.rule("in-hop", ...flight(from, [cx, over, lane], to)),
      iso.rule("in-hop", [to[0] - 0.44, to[1] + 0.2, lane], to, [to[0] - 0.02, to[1] + 0.5, lane]),
      iso.engrave(model.handled, [cx - 0.8, high + 0.28, lane], 0.48, "iso-engraving in-word"),
    ]
  }
  /** Straight up off the edge of the second step, and away behind the rail. */
  const bounce = (index: 0 | 1, half: number, percent: string, outcome: string, edge: Flat): Part => {
    const { from, at } = lost[index]
    const [left, back] = at
    const slip = { x: left + half, z: back, hx: half, hz: 0.46, r: 0.14 }
    const hit: Spot = [x + from, rise(1), z - block.hz + 0.16]
    return [
      ...iso.shadow(slip),
      ...iso.solid({ ...slip, h: 0.36 }),
      iso.inscribe(percent, [left + 0.24, 0.36, back + 0.17], 0.44, "iso-engraving iso-flat in-code"),
      iso.inscribe(outcome, [left + 0.52 + percent.length * 0.25, 0.36, back + 0.17], 0.46),
      iso.ring(hit, 0.1, "in-hit"),
      iso.rule(
        "in-bounce",
        ...flight(hit, [hit[0], hit[1] + 2.4, hit[2]], [left + edge[0], 0.2, back + edge[1]]),
      ),
    ]
  }
  return [
    ...iso.shadow(plate),
    ...iso.solid({ ...plate, h: base }),
    iso.engrave(
      "snapshot.seq",
      [plate.x - plate.hx + 0.42, 0.18, z + plate.hz],
      0.5,
      "iso-engraving in-code",
    ),
    ...model.steps.flatMap((reading, i) => {
      const at = { x: middle(i), z, hx, ...block }
      return [...iso.shadow(at, base), committed(bench, reading, at, rise(i))]
    }),
    // The run is over, so the rail is closed.
    ...iso.solid({
      x: plate.x + plate.hx - 0.42,
      y: base,
      z,
      hx: 0.17,
      hz: 1.25,
      h: 0.75,
      r: 0.08,
      material: "steel",
    }),
    ...bounce(0, 1.6, "25%", model.refused, [0.9, 0.48]),
    ...bounce(1, 2.6, "150%", model.malformed, [-0.04, 0]),
    ...hop(0),
    ...hop(1),
  ]
}

const statuses: ReadonlyArray<readonly [Status, string?]> = [
  ["Running"],
  ["Done", "value"],
  ["Error", "cause"],
  ["Escalated", "cause"],
  ["Interrupted", "external"],
  ["Cancelled", "parent exit"],
]
const tile = { hx: 1.45, hz: 1.2, h: 0.62, r: 0.24 }
const step = 2 * tile.hx + 0.24
const bed = 0.55

/** A row of status tiles on one plate. `x` is where the plate starts. */
function row(
  { iso, fit }: Bench,
  name: string | undefined,
  x: number,
  z: number,
  some: typeof statuses,
): Part {
  const hx = (some.length * step - 0.24) / 2 + 0.26
  const plate = { x: x + hx, z, hx, hz: tile.hz + 0.26, r: 0.34 }
  const label = (text: string | undefined, at: Spot, size: number): Part =>
    text ? [iso.engrave(text, at, size)] : []
  return [
    ...iso.shadow(plate),
    ...iso.solid({ ...plate, h: bed }),
    ...label(name, [x + 0.36, 0.12, z + plate.hz], 0.44),
    ...some.flatMap(([status, carries], i) => {
      const at = { ...tile, x: x + 0.26 + tile.hx + i * step, z }
      const lid = bed + tile.h
      return [
        ...iso.shadow(at, bed),
        fit.tinted(status, [
          ...iso.solid({ ...at, y: bed }),
          ...fit.glyph(status, [at.x, lid, z - 0.32], 0.5),
          iso.inscribe(status, [at.x - at.hx + 0.2, lid, z + at.hz - 0.2], 0.46),
          ...label(carries, [at.x - at.hx + 0.24, bed + 0.16, z + at.hz], 0.4),
        ]),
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
  return h.svg
    .class("iso", "in-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, ...draw({ iso, fit: parts<never>(h, iso, id) }))
}

const wide = (h: SiteView<never>, model: Model) =>
  drawing(h, "wide", "0 0 782 478", { scale: 37.5, x: 372, y: 264 }, (bench) => [
    ...rail(bench, model, {
      x: -0.3,
      z: -3.4,
      hx: 2.2,
      apart: 6.9,
      lost: [
        { from: -1, at: [-6.7, -10.1] },
        { from: 0.2, at: [-1.2, -10.1] },
      ],
    }),
    bench.iso.rule("in-hairline", [-10.1, 0, -0.95], [10.1, 0, -0.95]),
    ...row(bench, "Live", -10.1, 2.2, statuses.slice(0, 1)),
    ...row(bench, "Terminal", -5.9, 2.2, statuses.slice(1)),
  ])

/** Stacked for a narrow page, where six tiles in one row would be too small to read. */
const stacked = (h: SiteView<never>, model: Model) =>
  drawing(h, "stacked", "0 0 430 546", { scale: 34, x: 176, y: 200 }, (bench) => [
    ...rail(bench, model, {
      x: -0.3,
      z: 0,
      hx: 1.35,
      apart: 3.2,
      lost: [
        { from: -0.75, at: [-6.45, -7.65] },
        { from: -0.1, at: [-2.3, -7.2] },
      ],
    }),
    bench.iso.rule("in-hairline", [-2.6, 0, 2.9], [11.6, 0, 2.9]),
    ...row(bench, "Live", 4, 5.8, statuses.slice(0, 1)),
    ...row(bench, "Terminal", 7.9, 5.8, statuses.slice(1, 3)),
    ...row(bench, undefined, 4.6, 9.75, statuses.slice(3)),
  ])

export const PositionPlate = Html.component({
  name: "MotivePositionPlate",
  props: Schema.Struct({ label: Schema.String }),
  model: Model,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => Effect.runSync(run),
  update: ($) => $.model,
  head: () => [HtmlHead.style(plateStyles)],
  view: (h, model) =>
    h.div
      .class("in-position")
      .attrs({ "data-explorable": "position", role: "img", "aria-label": h.props.label })
      .children(wide(h, model), stacked(h, model)),
})
