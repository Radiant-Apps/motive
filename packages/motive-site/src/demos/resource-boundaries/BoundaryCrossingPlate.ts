import { Effect, Layer, Schema, ScopedRef } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  isometric,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { type Block, type Box, type Parts, parts, small, type Tone } from "./kit.js"
import { Command, launch, type Leaf, opening, Reading } from "./run.js"
import { plateStyles } from "./styles.js"

const Press = Schema.Union([Command, Schema.Literal("Reset")])
type Press = typeof Press.Type
class Send extends Job.Service<Send>()("@radiantops/motive-site/BoundaryCrossingSend", {
  args: { command: Press },
  mode: "queue",
  success: Reading,
}) {}

const desk = Layer.unwrap(
  Effect.gen(function* () {
    const runs = yield* ScopedRef.fromAcquire(launch)
    return Send.toLayer(({ command }) =>
      Effect.gen(function* () {
        // The same thread starts again, on a new engine and with both submissions back.
        if (command === "Reset") yield* ScopedRef.set(runs, launch)
        const { press, reading } = yield* ScopedRef.get(runs)
        return yield* command === "Reset" ? reading : press(command)
      }).pipe(Effect.orDie),
    )
  }),
).pipe(Layer.orDie)

/** `from` is the reading before this one, for the parts that are on their way out. */
const Model = Schema.Struct({ now: Reading, from: Schema.NullOr(Reading) })
type Model = typeof Model.Type
const Message = Schema.Union([Press, Reading])
type Message = typeof Message.Type

type Part = Shapes<Message>
interface Bench {
  readonly iso: Isometric<Message>
  readonly fit: Parts<Message>
  readonly model: Model
}

/** Where each state's piston stands on the machine. */
const pads: Readonly<Record<Leaf, number>> = { Idle: -2.92, Appending: 0, Blocked: 2.92 }
const floor = 0.8
const deck = { upper: 1.5, lower: 1.34 }
/** Each side of the glass is two decks, one behind the other. */
const rows = { upper: { z: -3.75, hz: 2.85 }, lower: { z: 2.6, hz: 2.4 } }
const reach = { durable: 4.45, host: 3.9 }

function base({ iso }: Bench, [x, y]: Spot, hx: number, name: string, margin: number): Part {
  const [back, front] = [-6.6 - margin, 5 + margin]
  const at = { x, z: (back + front) / 2, hx: hx + margin, hz: (front - back) / 2, r: 0.4 }
  return [
    ...iso.shadow(at, y),
    ...iso.solid({ ...at, y, h: floor }),
    iso.engrave(name, [x - at.hx + 0.42, y + 0.19, front], 0.6),
  ]
}
function plinth({ iso }: Bench, [x, y]: Spot, hx: number, row: keyof typeof rows): Part {
  const at = { x, ...rows[row], hx, r: 0.34 }
  return [
    ...iso.shadow({ ...at, hx: hx + 0.05, hz: at.hz + 0.05 }, y + floor),
    ...iso.solid({ ...at, y: y + floor, h: deck[row] - floor }),
  ]
}

/** The machine, and in front of it everything that a checkpoint saves for it. */
function durable(bench: Bench, origin: Spot, margin: number): Part {
  const { iso, fit, model } = bench
  const { now, from } = model
  const [x, y] = origin
  const [top, sheet] = [y + deck.upper, y + deck.lower]
  const left = x - reach.durable
  /** A key in its place, or the empty place. A key on its way out still says what it was. */
  const seat = (name: string, part: Block, text: string | null, last = ""): Part => [
    ...fit.pocket(name, part),
    fit.held(text !== null, name, ...fit.key(part, { text: text ?? last })),
  ]
  const pad = (name: Leaf): Box => ({ x: x + pads[name], z: -5.37, hx: 1.36, hz: 0.98, r: 0.26 })
  const piston = (name: Leaf, tone: Tone) => {
    const at = pad(name)
    return fit.piston(name, at, top, now.leaf === name, tone, (lid) => [
      iso.ring([at.x, lid, at.z - 0.4], 0.45, "iso-lip"),
      iso.ring([at.x, lid, at.z - 0.4], 0.4, "iso-cut-3"),
      iso.inscribe(name, [at.x - at.hx + 0.2, lid, at.z + 0.5], 0.43, "iso-engraving rb-name"),
      ...(name === "Appending"
        ? [
            fit.held(
              now.publishing,
              "Publishing",
              iso.engrave(
                "Publishing",
                [at.x - at.hx + 0.2, top + 0.15, at.z + at.hz],
                small,
                "iso-engraving rb-badge",
              ),
            ),
          ]
        : []),
    ])
  }
  const field = (at: number, z: number, hx: number): Block => ({
    x: x + at,
    y: top,
    z,
    hx,
    hz: 0.52,
    r: 0.14,
    h: 0.4,
  })
  const row = (at: number): Block => ({
    x: x + at,
    y: sheet,
    z: 2.12,
    hx: 0.78,
    hz: 0.5,
    r: 0.12,
    h: 0.3,
  })
  const grant = { ...row(-0.13), hx: 0.62, hz: 0.46, r: 0.44, h: 0.24 }
  /** A provider's call after a commit. Its first word says which of the three places it goes in. */
  const owed = (first: string, at: number, hx: number, tone: Tone): Part => {
    const slip = { x: x + at, y: sheet, z: 4.33, hx, hz: 0.45, r: 0.1, h: 0.12 }
    const verb = first.split(" ")[0]!
    const here = now.duty?.startsWith(verb) ? now.duty : null
    const text = here ?? (from?.duty?.startsWith(verb) ? from.duty : first)
    // The mono face is 0.6 em wide, so this leaves the same margin at both ends.
    const inset = hx - text.length * small * 0.3
    return [...fit.pocket(verb, slip), fit.held(here !== null, verb, fit.slip(slip, { text, inset }, tone))]
  }
  const pending = now.pending ?? from?.pending ?? "sub-A"
  const active = pad(now.leaf)
  return [
    ...base(bench, origin, reach.durable, "Durable State", margin),
    ...plinth(bench, origin, reach.durable, "upper"),
    iso.engrave("Thread", [left + 0.38, y + floor + 0.15, rows.upper.z + rows.upper.hz], 0.6),
    ...piston("Idle", "accent"),
    ...piston("Appending", now.publishing ? "warn" : "accent"),
    ...piston("Blocked", "error"),
    iso.ball([active.x, top + 0.56, active.z - 0.4], 0.35),
    ...seat(
      "pending",
      field(2.18, -3.22, 2),
      now.pending && "pending: " + now.pending,
      "pending: " + pending,
    ),
    ...seat("head", field(-2.55, -1.84, 1.6), "head: " + now.head),
    ...seat("queue", field(2.18, -1.84, 2), "queue: [" + now.queue.join(", ") + "]"),
    ...plinth(bench, origin, reach.durable, "lower"),
    iso.inscribe("Checkpoint", [left + 0.3, sheet, 0.84], 0.5),
    ...seat("saved head", row(-3.42), now.head),
    ...seat("saved pending", row(-1.63), now.pending, pending),
    ...fit.pocket("grant", grant),
    fit.held(
      now.grant !== null,
      "grant",
      ...fit.named(grant, "steel", { text: now.grant ?? from?.grant ?? "g-1", inset: 0.22 }),
      iso.score({ ...grant, hx: grant.hx - 0.07, hz: grant.hz - 0.07, r: 0.37 }, sheet + grant.h, "rb-rim"),
    ),
    ...seat("saved manifest", row(1.53), now.manifest, from?.manifest ?? "rev-1"),
    ...seat("saved queue", row(3.38), now.queue[0] ?? null, from?.queue[0] ?? "sub-B"),
    iso.rule("rb-divide", [left + 0.3, sheet, 2.92], [x + reach.durable - 0.3, sheet, 2.92]),
    iso.inscribe("Outbox", [left + 0.3, sheet, 3.54], 0.5),
    ...owed("Publish rev-1", -2.54, 1.82, "warn"),
    ...owed("Ack sub-A", 0.78, 1.4, "ok"),
    ...owed("Abandon", 3.33, 1.05, "error"),
  ]
}

/** What the two providers keep. `way` is -1 to lay it out from the right, where the pipes come in. */
function host(bench: Bench, origin: Spot, margin: number, way: 1 | -1): Part {
  const { iso, fit, model } = bench
  const { now, from } = model
  const [x, y] = origin
  const [top, sheet] = [y + deck.upper, y + deck.lower]
  const across = (at: number) => x + way * at
  const left = x - reach.host
  const lane = rows.upper.z
  const draft = (key: string, z: number): Part => {
    const box = { x: across(1.45), y: top, z, hx: 2.1, hz: 0.95, r: 0.22, h: 0.6 }
    const erased = now.erased.includes(key)
    return [
      ...fit.pocket(key, box),
      fit.held(
        erased,
        "erased " + key,
        iso.inscribe("Erased", [box.x - 0.8, top - 0.16, z + 0.2], 0.5, "iso-engraving rb-name"),
      ),
      fit.held(
        !erased,
        "draft " + key,
        ...fit.named(box, "steel", { text: key, size: 0.5, inset: 0.26 }),
        ...fit.redacted(box.x - box.hx + 2.06, top + box.h, z, [1.88, 1.35, 1.66]),
      ),
    ]
  }
  const drafts = { "sub-A": lane - 1.4, "sub-B": lane + 1.4 }
  const live = now.handle ?? from?.handle ?? "sub-A"
  const lead = live === "sub-B" ? drafts["sub-B"] : drafts["sub-A"]
  const handle = { x: across(-2.85), y: top, z: lane, hx: 0.94, hz: 0.55, r: 0.16, h: 0.46 }
  const bays = {
    Staging: { x: across(-2.12), y: sheet, z: 2.3, hx: 1.42, hz: 1.1, r: 0.2 },
    Published: { x: across(1.72), y: sheet, z: 2.3, hx: 1.72, hz: 1.1, r: 0.2 },
  }
  const slab = { hz: 0.98, r: 0.14, h: 0.5 }
  return [
    ...base(bench, origin, reach.host, "Provider Host", margin),
    ...plinth(bench, origin, reach.host, "upper"),
    iso.engrave("Submission", [left + 0.38, y + floor + 0.15, lane + rows.upper.hz], 0.6),
    ...draft("sub-A", drafts["sub-A"]),
    fit.held(
      now.handle !== null,
      "handle",
      iso.rule(
        "iso-wire",
        [across(-reach.host), top, lane],
        [across(-1.5), top, lane],
        [across(-1.5), top, lead],
        [across(-0.65), top, lead],
      ),
      ...fit.named(handle, "brass", { text: "Handle", inset: 0.26 }),
    ),
    ...draft("sub-B", drafts["sub-B"]),
    ...plinth(bench, origin, reach.host, "lower"),
    iso.engrave("Transcript", [left + 0.38, y + floor + 0.12, rows.lower.z + rows.lower.hz], 0.5),
    ...Object.entries(bays).flatMap(([name, bay]) => [
      ...fit.pocket(name, bay),
      iso.inscribe(name, [bay.x - bay.hx + 0.06, sheet, 4.2], 0.5),
    ]),
    fit.held(
      now.staged !== null,
      "staged",
      ...fit.revision({ ...bays.Staging, ...slab, hx: 1.28 }, now.staged ?? from?.staged ?? "rev-1"),
    ),
    ...["rev-0", "rev-1", "rev-2"].map((head, i) =>
      fit.held(
        now.published.includes(head),
        "published " + head,
        ...fit.revision({ ...bays.Published, ...slab, y: sheet + i * slab.h, hx: 1.58 }, head, i === 0),
      ),
    ),
  ]
}

/** Which of the two conduits carries something, and in what colour. */
const carries = ({ now }: Model) => ({
  Input: { lit: now.handle !== null, tone: "accent" as const },
  Output: { lit: now.manifest !== null, tone: "warn" as const },
})

function drawing(
  h: SiteView<Message>,
  name: string,
  viewBox: string,
  sheet: Omit<Sheet, "id">,
  model: Model,
  draw: (bench: Bench) => Part,
) {
  const id = h.id(name)
  const iso = isometric<Message>(h, { ...sheet, id })
  return h.svg
    .class("iso", "rb-" + name)
    .attrs({ viewBox, "aria-hidden": "true" })
    .children(iso.defs, ...draw({ iso, fit: parts<Message>(h, iso, id), model }))
}

/** Side by side, with the glass on edge between them and each conduit straight through it. */
const wide = (h: SiteView<Message>, model: Model) =>
  drawing(h, "wide", "0 0 782 494", { scale: 32.7, x: 383, y: 283 }, model, (bench) => {
    const { iso, fit } = bench
    const [back, front] = [-6.9, 5.3]
    const glass = 2.32
    const { now, from } = model
    const beams = { Input: { z: rows.upper.z, y: 0.92 }, Output: { z: rows.lower.z, y: 0.76 } }
    const half = (name: keyof typeof beams, side: 1 | -1) => {
      const { y, z } = beams[name]
      return iso.solid({ x: side * 0.95, z, y, hx: 0.95, hz: 0.6, h: 0.56, r: 0.02 })
    }
    const flows = carries(model)
    const flow = (name: keyof typeof beams, from: number, to: number) => {
      const { y, z } = beams[name]
      const { lit, tone } = flows[name]
      return fit.flow("rb-" + name, lit, tone, [from, y + 0.56, z], [to, y + 0.56, z])
    }
    const port = (name: keyof typeof beams) => {
      const { y, z } = beams[name]
      return iso
        .face(
          "rb-port",
          [0, y - 0.1, z + 0.7],
          [0, y - 0.1, z - 0.7],
          [0, y + 0.66, z - 0.7],
          [0, y + 0.66, z + 0.7],
        )
        .attr("data-lit", flows[name].lit ? "" : undefined)
    }
    const token = {
      x: 1,
      y: beams.Output.y + 0.56,
      z: beams.Output.z,
      hx: 0.74,
      hz: 0.46,
      r: 0.12,
      h: 0.3,
    }
    const label = (name: keyof typeof beams) =>
      iso.engrave(name, [0.12, beams[name].y + 0.14, beams[name].z + 0.6], small)
    return [
      ...durable(bench, [-6.2, 0, 0], 0.3),
      ...iso.solid({ x: 0, z: (back + front) / 2, hx: 0.3, hz: (front - back) / 2, h: 0.3, r: 0.1 }),
      ...half("Input", -1),
      flow("Input", -1.4, -0.1),
      ...half("Output", -1),
      flow("Output", -0.1, -1.4),
      iso.face("iso-glass", [0, 0.3, front], [0, 0.3, back], [0, glass, back], [0, glass, front]),
      port("Input"),
      port("Output"),
      ...half("Input", 1),
      ...half("Output", 1),
      flow("Input", 0.1, 1.7),
      flow("Output", 1.7, 0.06),
      fit.held(
        now.manifest !== null,
        "key at the glass",
        ...fit.key(token, { text: now.manifest ?? from?.manifest ?? "rev-1", inset: 0.12 }),
      ),
      label("Input"),
      label("Output"),
      ...iso.solid({
        x: 0,
        z: (back + front) / 2,
        y: glass,
        hx: 0.14,
        hz: (front - back) / 2,
        h: 0.48,
        r: 0.04,
      }),
      fit.climb("Checkpoint Boundary", [0.14, glass + 0.11, front - 0.3], 0.46, "iso-engraving"),
      ...host(bench, [5.95, 0, 0], 0.3, 1),
    ]
  })

/** For a narrow page the host hangs under the glass, and the conduits run down the side to it. */
const stacked = (h: SiteView<Message>, model: Model) =>
  drawing(h, "stacked", "0 0 440 586", { scale: 28, x: 197, y: 156 }, model, (bench) => {
    const { iso, fit } = bench
    const { now, from } = model
    const [low, glass] = [-13.6, -1.75]
    const side = 5.1
    const flows = carries(model)
    const pipe = (...way: readonly Spot[]): Part => [
      iso.rule("rb-pipe rb-pipe-edge", ...way),
      iso.rule("rb-pipe", ...way),
    ]
    const lanes = { Input: { z: rows.upper.z, y: 1.15 }, Output: { z: 3.9, y: 1.1 } }
    const names = ["Input", "Output"] as const
    const [bottom, edge] = [glass - 0.2, 5.15]
    return [
      ...host(bench, [0, low, 0], 0.15, -1),
      ...names.flatMap((name) => {
        const { y, z } = lanes[name]
        const { lit, tone } = flows[name]
        const down: readonly Spot[] = [
          [side, bottom, z],
          [side, low + y, z],
          [reach.host, low + y, z],
        ]
        return [
          ...pipe(...down),
          fit.flow("rb-" + name, lit, tone, ...(name === "Input" ? down : down.toReversed())),
        ]
      }),
      fit.held(
        now.manifest !== null,
        "key at the glass",
        ...iso.solid({
          x: side,
          y: glass - 0.95,
          z: lanes.Output.z,
          hx: 0.34,
          hz: 0.86,
          r: 0.08,
          h: 0.66,
          material: "enamel",
        }),
        fit.climb(
          now.manifest ?? from?.manifest ?? "rev-1",
          [side + 0.34, glass - 0.75, lanes.Output.z + 0.68],
          0.46,
          "iso-ink rb-on-enamel",
        ),
      ),
      iso.face(
        "iso-glass",
        [-4.6, glass, edge],
        [-4.6, glass, -6.75],
        [5.6, glass, -6.75],
        [5.6, glass, edge],
      ),
      ...iso.solid({ x: 0.5, z: edge + 0.1, y: glass - 0.3, hx: 5.1, hz: 0.12, h: 0.6, r: 0.04 }),
      iso.engrave("Checkpoint Boundary", [-4.3, glass - 0.14, edge + 0.22], 0.5),
      ...durable(bench, [0, 0, 0], 0.15),
      ...names.flatMap((name) => {
        const { y, z } = lanes[name]
        const { lit, tone } = flows[name]
        const way: readonly Spot[] = [
          [reach.durable + 0.15, y - 0.5, z],
          [side, y - 0.5, z],
          [side, glass, z],
        ]
        return [
          ...pipe(...way),
          fit.flow("rb-" + name, lit, tone, ...(name === "Input" ? way : way.toReversed())),
          iso.ring([side, glass, z], 0.24, "rb-port").attr("data-lit", lit ? "" : undefined),
          ...iso.solid({ x: side, y: glass + 0.5, z, hx: 0.3, hz: 0.94, r: 0.06, h: 0.62 }),
          fit.climb(name, [side + 0.3, glass + 0.67, z + 0.78], 0.44, "iso-engraving"),
        ]
      }),
    ]
  })

export const BoundaryCrossingPlate = Component.provide(
  Html.component({
    name: "MotiveBoundaryCrossingPlate",
    props: Schema.Struct({ title: Schema.String, caption: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ now: Effect.runSync(opening), from: null }),
    update: ($, message) =>
      typeof message === "string"
        ? $.run(Send.make({ command: message }))
        : { now: message, from: $.model.now },
    head: () => [HtmlHead.style(plateStyles)],
    view(h, model) {
      const { now } = model
      const chip = (label: Press, open: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({
            type: "button",
            "data-command": label,
            "aria-disabled": open ? undefined : "true",
          })
          .disabled(!open)
          .on("click", () => (open ? label : undefined))
          .children(label)
      return h.figure
        .class("rb-crossing")
        .attrs({
          "data-explorable": "boundary-crossing",
          "data-seq": String(now.seq),
          role: "group",
          "aria-label": h.props.title,
        })
        .children(
          wide(h, model),
          stacked(h, model),
          h.div.class("rb-chips").children(
            Command.literals.map((command) => chip(command, now.accepts.includes(command))),
            chip("Reset", now.seq > 1),
          ),
          // The drawing in the words that it prints, for a reader who cannot see it.
          h.p
            .class("ms-sr-only")
            .attr("role", "status")
            .children(
              [
                now.publishing ? "Publishing" : now.leaf,
                "head: " + now.head,
                now.pending && "pending: " + now.pending,
                "queue: [" + now.queue.join(", ") + "]",
                now.duty,
              ]
                .filter(Boolean)
                .join(", "),
            ),
          h.figcaption(h.props.caption),
        )
    },
  }),
  desk,
  { local: true },
)
