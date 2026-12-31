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
import { type Block, type Parts, parts, small, type Tone } from "./kit.js"
import { plateStyles } from "./styles.js"

type Part = Shapes<never>
interface Bench {
  readonly iso: Isometric<never>
  readonly fit: Parts<never>
}

/** Both floors run from the back of the Input track to the front of the Output track. */
const [back, front] = [-4.3, 5.1]
const middle = { z: (back + front) / 2, hz: (front - back) / 2 }
const input = -2.9
const output = 1.8
/** The scoped release stands between the two tracks, because it belongs to neither. */
const scoped = -0.9
/**
 * What crosses the commit keeps to one line along the front of its track, from the block it leaves to
 * the block it reaches. There the next block does not hide it.
 */
const edge = 0.5
const lanes = { Input: input + edge, Output: output + edge }
const heights = { process: 0.5, outbox: 0.95 }
const outbox = { left: 0.5, right: 9.5 }
/** How thick a track is. Blocks and lines stand on top of it. */
const bed = 0.12

/** Where each part of the attempt stands, from the commit back to the claim. */
interface Plan {
  readonly left: number
  readonly right: number
  readonly claim: number
  readonly acquire: number
  readonly handler: number
  readonly release: number
  readonly prepare: number
  readonly key: number
  readonly material: readonly [x: number, z: number]
  readonly output: readonly [x: number, z: number]
  /** How far and at what height the two lines run on from here towards the commit. */
  readonly reach: number
  readonly level: Readonly<Record<keyof typeof lanes, number>>
}
/** The rail over the glass hides a strip in front of it, so nothing stands there. */
const roomy: Plan = {
  left: -15.65,
  right: -0.5,
  claim: -14.5,
  acquire: -11.8,
  handler: -9.3,
  release: -3.25,
  prepare: -4.3,
  key: -2.4,
  material: [-7.75, output + 0.62],
  output: [-7.75, output + 1.62],
  // Straight through the glass, at the height where the higher outbox takes them.
  reach: 0,
  level: { Input: heights.outbox + bed, Output: heights.outbox + bed },
}
const tight: Plan = {
  left: -13.2,
  right: -0.4,
  claim: -12.15,
  acquire: -9.65,
  handler: -7.05,
  release: -2.35,
  prepare: -3.35,
  key: -1.4,
  material: [-5.85, output + 1.6],
  output: [-10.35, output + 1.4],
  // Along the floor to its edge, where the pipes start.
  reach: -0.4,
  level: { Input: heights.process, Output: heights.process + bed },
}

/** Everything that a process can take with it when it dies. `x` moves the whole floor along. */
function processScope({ iso, fit }: Bench, x: number, plan: Plan): Part {
  const y = heights.process
  const at = (spot: number) => x + spot
  const track = y + bed
  const hx = (plan.right - plan.left) / 2
  const block = (spot: number, z: number, half: number, h = 0.56): Block => ({
    x: at(spot),
    y: track,
    z,
    hx: half,
    hz: 0.7,
    r: 0.2,
    h,
  })
  const token = (spot: number, z: number, half: number) => ({
    ...block(spot, z, half, 0.45),
    hz: 0.52,
    r: 0.14,
  })
  const belt = (from: number, to: number, z: number, hz: number): Part =>
    iso.solid({ x: at((from + to) / 2), y, z, hx: (to - from) / 2, hz, h: bed, r: 0.08 })
  const go = (name: string, tone: Tone, from: number, to: number, z: number, level = track) =>
    fit.flow(name, true, tone, [at(from), level, z], [at(to), level, z])
  const onward = (name: string, lane: keyof typeof lanes, from: number) =>
    fit.lead(
      name,
      "ok",
      [at(from), plan.level[lane], lanes[lane]],
      [at(plan.reach), plan.level[lane], lanes[lane]],
    )
  const [handler, leave] = [plan.handler, plan.handler + 1.15]
  // The head stops short of the block, which would hide its tip.
  const release = plan.release - 1.4
  const crack = (leave + release) / 2 - 0.1
  return [
    ...iso.shadow({ ...middle, x: at(plan.left + hx), hx, r: 0.4 }),
    ...iso.solid({ ...middle, x: at(plan.left + hx), hx, h: y, r: 0.4 }),
    iso.inscribe("Process Scope", [at(plan.left + 0.45), y, 4.4], 0.7),
    ...belt(plan.left + 0.15, handler, input, 0.9),
    ...fit.key(token(plan.claim, input, 0.88), { text: "Claim", inset: 0.24 }),
    go("rb-claim", "accent", plan.claim + 0.92, plan.acquire - 1.33, input + edge),
    ...fit.named(block(plan.acquire, input, 1.15), "body", { text: "acquire", size: 0.46 }),
    iso.inscribe("Input", [at(plan.left + 0.45), y, -1.24], 0.56),
    iso.inscribe("Output", [at(plan.output[0]), y, plan.output[1]], 0.56),
    ...belt(handler, plan.right, output, 1),
    ...fit.standing({ x: at(handler), y, z: -0.6, hx: 1.1, hz: 3.4, h: 0.82, r: 0.24 }, "body"),
    iso.engrave("Handler", [at(handler - 0.92), y + 0.24, 2.8], 0.48),
    // The grant is returned by a call that the commit owes. It does not go through release.
    onward("rb-grant", "Input", plan.handler + 1.1),
    go("rb-release", "error", leave, release, scoped, y).attr("data-owed", ""),
    ...fit.named({ x: at(plan.release), y, z: scoped, hx: 1.1, hz: 0.55, h: 0.26, r: 0.18 }, "body", {
      text: "release",
      size: 0.46,
    }),
    iso.rule(
      "rb-crack",
      [at(crack - 0.12), y, scoped - 0.84],
      [at(crack + 0.16), y, scoped - 0.36],
      [at(crack - 0.14), y, scoped - 0.06],
      [at(crack + 0.18), y, scoped + 0.34],
      [at(crack - 0.06), y, scoped + 0.84],
    ),
    go("rb-material", "accent", leave, plan.prepare - 1.22, output - 0.2),
    iso.inscribe(
      "material",
      [at(plan.material[0]), plan.material[1] < output + 1 ? track : y, plan.material[1]],
      0.46,
    ),
    ...fit.named(block(plan.prepare, output, 1.17), "body", { text: "prepare", size: 0.46 }),
    ...fit.key(token(plan.key, output, 0.54), { text: "key", inset: 0.16 }),
    onward("rb-through", "Output", plan.key + 0.54),
    fit
      .flow(
        "rb-abandon",
        true,
        "error",
        [at(plan.prepare + 0.5), y, output + 1.04],
        [at(plan.prepare + 0.5), y, output + 1.92],
      )
      .attr("data-owed", ""),
    ...fit.named({ x: at(plan.prepare + 0.5), y, z: 4.56, hx: 1.24, hz: 0.42, h: 0.24, r: 0.16 }, "body", {
      text: "abandon",
      size: 0.46,
    }),
  ]
}

/** What a commit owes, whichever runner is alive to do it. `way` is -1 to run it from the right. */
function durableOutbox({ iso, fit }: Bench, origin: Spot, way: 1 | -1): Part {
  const [x, low] = origin
  const y = low + heights.outbox
  const [hx, half] = [(outbox.right - outbox.left) / 2, (outbox.right + outbox.left) / 2]
  const at = (spot: number) => x + way * (spot - half)
  const track = y + bed
  const block = (spot: number, z: number, wide: number): Block => ({
    x: at(spot),
    y: track,
    z,
    hx: wide,
    hz: 0.7,
    r: 0.2,
    h: 0.56,
  })
  const rail = (z: number, to: number): Part =>
    iso.solid({
      x: at((outbox.left + 0.15 + to) / 2),
      y,
      z,
      hx: (to - outbox.left - 0.15) / 2,
      hz: 0.9,
      h: bed,
      r: 0.08,
    })
  const go = (name: string, z: number, from: number, to: number) =>
    fit.flow(name, true, "ok", [at(from), track, z + edge], [at(to), track, z + edge])
  const safe = { x: at(7.56), y, z: input, hx: 1.5, hz: 0.5, h: 0.14, r: 0.1 }
  // Side by side it starts at the glass. Hung below, it starts where the pipe comes in.
  const start = way === 1 ? 0 : 0.6
  return [
    ...iso.shadow({ ...middle, x, hx, r: 0.4 }, low),
    ...iso.solid({ ...middle, x, y: low, hx, h: heights.outbox, r: 0.4 }),
    iso.engrave("Durable Outbox", [x - hx + 0.42, low + 0.26, front], 0.62),
    ...rail(input, 5.5),
    go("rb-returned", input, start, 1.26),
    ...fit.named(block(3.32, input, 1.88), "body", { text: "releaseGrant", size: 0.46 }),
    fit.slip(safe, { text: "Crash-safe", inset: 0.24 }, "ok"),
    ...rail(output, 9.4),
    go("rb-publish", output, start, 1.12),
    ...fit.named(block(2.28, output, 0.98), "body", { text: "settle", size: 0.46 }),
    go("rb-confirm", output, 3.28, 3.78),
    ...fit.named(block(5.36, output, 1.4), "body", { text: "Published", size: 0.46 }),
    go("rb-done", output, 6.78, 7.28),
    ...fit.named(block(8.38, output, 0.92), "body", { text: "Done", size: 0.46 }),
    iso.score({ ...block(8.38, output, 0.82), hz: 0.6, r: 0.14 }, track + 0.56, "rb-rim rb-settled"),
    // Later calls stand higher, so a late one can be told from a new one.
    ...[0, 1, 2].flatMap((i) => [
      ...iso.solid({
        x: at(1.5 + (way === 1 ? i : 2 - i) * 0.8),
        y,
        z: 4.1,
        hx: 0.29,
        hz: 0.36,
        h: 0.1 + i * 0.12,
        r: 0.06,
        material: "steel" as const,
      }),
    ]),
    iso.inscribe("order", [way === 1 ? at(3.75) : at(3.75) - 1.5, y, 4.28], 0.52),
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
    .class("iso", "rb-" + name)
    .attr("viewBox", viewBox)
    .children(iso.defs, ...draw({ iso, fit: parts<never>(h, iso, id) }))
}

/** Side by side, with the commit on edge between them. */
const wide = (h: SiteView<never>) =>
  drawing(h, "wide", "0 0 782 454", { scale: 32.2, x: 469, y: 262 }, (bench) => {
    const { iso, fit } = bench
    const tall = 1.95
    // Set back from the port, so the line to settle runs clear of it.
    const plaque = { back: output - 1.91, front: output + 0.45, low: 1.38, high: 1.88 }
    const port = (z: number, low: number, high: number) =>
      iso.face("rb-port", [0, low, z + 0.55], [0, low, z - 0.55], [0, high, z - 0.55], [0, high, z + 0.55])
    return [
      ...processScope(bench, 0, roomy),
      ...iso.solid({ ...middle, x: 0, hx: 0.24, h: 0.3, r: 0.08 }),
      iso.face("iso-glass", [0, 0.3, front], [0, 0.3, back], [0, tall, back], [0, tall, front]),
      port(lanes.Input, 0.8, 1.34),
      port(lanes.Output, 0.8, 1.34),
      iso.face(
        "iso-paper-side",
        [0.05, plaque.low, plaque.front],
        [0.05, plaque.low, plaque.back],
        [0.05, plaque.high, plaque.back],
        [0.05, plaque.high, plaque.front],
      ),
      fit.climb("Manifest", [0.05, plaque.low + 0.12, plaque.front - 0.17], small, "iso-ink"),
      ...iso.solid({ ...middle, x: 0, y: tall, hx: 0.14, h: 0.48, r: 0.04 }),
      fit.climb("Atomic Commit", [0.14, tall + 0.11, front - 0.3], 0.46, "iso-engraving"),
      ...durableOutbox(bench, [(outbox.left + outbox.right) / 2, 0, 0], 1),
    ]
  })

/** For a narrow page the outbox hangs under the commit, and both tracks run down the side to it. */
const stacked = (h: SiteView<never>) =>
  drawing(h, "stacked", "0 0 450 534", { scale: 27.6, x: 228, y: 132 }, (bench) => {
    const { iso, fit } = bench
    const shift = 6.6
    const [low, glass] = [-12.4, -1.35]
    const side = 6.85
    const right = 2.35
    const names = ["Input", "Output"] as const
    const pipe = (...way: readonly Spot[]): Part => [
      iso.rule("rb-pipe rb-pipe-edge", ...way),
      iso.rule("rb-pipe", ...way),
    ]
    const manifest = { x: side, y: glass - 1.5, z: lanes.Output, hx: 0.3, hz: 1.14, h: 0.66, r: 0.04 }
    const face = side + 0.3
    const [rim, left] = [front + 0.12, tight.left + shift + 0.3]
    return [
      ...durableOutbox(bench, [right - (outbox.right - outbox.left) / 2, low, 0], -1),
      ...names.flatMap((name) => {
        const z = lanes[name]
        const y = low + heights.outbox + bed
        const way: readonly Spot[] = [
          [side, glass - 0.1, z],
          [side, y, z],
          [right - 0.1, y, z],
        ]
        return [...pipe(...way), fit.lead("rb-pipe-flow", "ok", ...way)]
      }),
      ...iso.solid({ ...manifest, material: "paper" }),
      iso.face(
        "iso-paper-side",
        [face, manifest.y, lanes.Output + 1.12],
        [face, manifest.y, lanes.Output - 1.12],
        [face, manifest.y + 0.66, lanes.Output - 1.12],
        [face, manifest.y + 0.66, lanes.Output + 1.12],
      ),
      fit.climb("Manifest", [face, manifest.y + 0.19, lanes.Output + 0.99], small, "iso-ink"),
      iso.face(
        "iso-glass",
        [left, glass, rim],
        [left, glass, back],
        [side + 0.5, glass, back],
        [side + 0.5, glass, rim],
      ),
      ...iso.solid({
        x: (left + side + 0.5) / 2,
        y: glass - 0.3,
        z: rim + 0.1,
        hx: (side + 0.5 - left) / 2,
        hz: 0.12,
        h: 0.6,
        r: 0.04,
      }),
      iso.engrave("Atomic Commit", [left + 0.3, glass - 0.14, rim + 0.22], 0.5),
      ...processScope(bench, shift, tight),
      ...names.flatMap((name) => {
        const z = lanes[name]
        const y = tight.level[name]
        const way: readonly Spot[] = [
          [tight.right + shift, y, z],
          [side, y, z],
          [side, glass, z],
        ]
        return [
          ...pipe(...way),
          fit.flow("rb-pipe-flow", true, "ok", ...way),
          iso.ring([side, glass, z], 0.24, "rb-port"),
        ]
      }),
    ]
  })

export const AttemptLifetimesCutaway = Html.component({
  name: "MotiveAttemptLifetimesCutaway",
  props: Schema.Struct({ label: Schema.String, caption: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  head: () => [HtmlHead.style(plateStyles)],
  view: (h) =>
    h.figure
      .class("rb-lifetimes")
      .attr("data-explorable", "attempt-lifetimes")
      .children(
        h.div.attrs({ role: "img", "aria-label": h.props.label }).children(wide(h), stacked(h)),
        h.figcaption(h.props.caption),
      ),
})
