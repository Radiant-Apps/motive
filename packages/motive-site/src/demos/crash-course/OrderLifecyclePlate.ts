import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Flat, type Footprint, type Spot } from "../../components/isometric.js"
import { type Outcome, parts } from "./kit.js"
import { Command, type Leaf, play } from "./run.js"
import { plateStyles } from "./styles.js"

type Tile = Required<Footprint>
const slab = 0.8
const tall = 0.8
const top = slab + tall
const ball = 0.4
const sheet = { scale: 33, x: 391, y: 247 }

/** The order's own tray. Its back edge is raised to carry Cancel, the one rule the order owns. */
const base: Tile = { x: 0, z: -0.15, hx: 11.3, hz: 5.15, r: 0.42 }
const ledge: Tile = { x: -3.45, z: -4.2, hx: 7.85, hz: 1.1, r: 0.42 }
const rail = -4
const lane = -0.7
const open: Tile = { x: -8.4, z: -0.17, hx: 2.5, hz: 2.82, r: 0.36 }
const charging: Tile = { x: -0.4, z: -0.17, hx: 4.1, hz: 2.82, r: 0.36 }
const bank = (z: number): Tile => ({ x: 7.95, z, hx: 3, hz: 1.2, r: 0.34 })
const bays: Readonly<Record<Outcome, Tile>> = {
  Cancelled: bank(-3.82),
  Paid: bank(-0.6),
  Failed: bank(2.62),
}
/** ChargeCard.Error leaves the lane here, and runs forward to Failed. */
const siding = { x: 2.95, z: 2.02 }
const wells: Readonly<Record<Leaf, Flat>> = {
  Open: [-6.75, lane],
  Charging: [-0.55, lane],
  Paid: [6.16, lane],
  Cancelled: [6.16, rail],
  Failed: [6.16, siding.z],
}

/** The guard's bolt crosses the lane between Open and Charging. */
const gate = { x: -5.2, hx: 0.55, from: 0.18, to: 3.95 }
const bolt = { x: gate.x, z: -0.62, hx: 0.17, hz: 0.82, r: 0.06 }

/** SwitchCard runs out over the tray and back, right round the paymentMethodId it replaces. */
const loop = { left: -3.35, right: 1.65, front: 4.05, r: 0.6 }

type Line = readonly Flat[]
/** Rounds a run's corners, so nothing on it has to turn on the spot. */
function rounded(line: Line, radius: number): Flat[] {
  return line.flatMap((at, i): Flat[] => {
    const [last, next] = [line[i - 1], line[i + 1]]
    if (!last || !next) return [at]
    const towards = ([x, z]: Flat): Flat => {
      const length = Math.hypot(x - at[0], z - at[1])
      const share = Math.min(radius, length / 2) / length
      return [at[0] + (x - at[0]) * share, at[1] + (z - at[1]) * share]
    }
    const [a, b] = [towards(last), towards(next)]
    return [0, 0.25, 0.5, 0.75, 1].map((t): Flat => {
      const mix = (k: 0 | 1) => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * at[k] + t ** 2 * b[k]
      return [mix(0), mix(1)]
    })
  })
}

const place = camera(sheet)
const pixels = (x: number, z: number) => {
  const [px, py] = place([x, top + ball * 0.5, z])
  return `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`
}
/** The marble gathers speed out of one well and settles into the next. */
function roll(line: Line) {
  const corners = rounded(line, 0.55)
  const spots: Array<{ readonly at: Flat; readonly run: number }> = []
  let length = 0
  for (const [i, at] of corners.entries()) {
    const last = corners[i - 1]
    if (last) {
      const [dx, dz] = [at[0] - last[0], at[1] - last[1]]
      const leg = Math.hypot(dx, dz)
      const pieces = Math.max(1, Math.round(leg / 0.9))
      for (let piece = 1; piece < pieces; piece++)
        spots.push({
          at: [last[0] + (dx * piece) / pieces, last[1] + (dz * piece) / pieces],
          run: length + (leg * piece) / pieces,
        })
      length += leg
    }
    spots.push({ at, run: length })
  }
  const frames = spots.map(({ at, run }) => {
    const time = 0.5 - Math.sin(Math.asin(1 - (2 * run) / length) / 3)
    return `${(time * 100).toFixed(1)}% { transform: ${pixels(...at)}; }`
  })
  return { frames: frames.join(" "), time: Math.round(320 + length * 52) }
}
const lines: ReadonlyArray<readonly [from: Leaf, to: Leaf, line: Line]> = [
  ["Open", "Charging", [wells.Open, wells.Charging]],
  ["Open", "Cancelled", [wells.Open, [wells.Open[0], rail], wells.Cancelled]],
  ["Charging", "Cancelled", [wells.Charging, [wells.Charging[0], rail], wells.Cancelled]],
  ["Charging", "Paid", [wells.Charging, wells.Paid]],
  ["Charging", "Failed", [wells.Charging, [siding.x, lane], [siding.x, siding.z], wells.Failed]],
]
const reentry = roll([
  wells.Charging,
  [loop.right, lane],
  [loop.right, loop.front],
  [loop.left, loop.front],
  [loop.left, lane],
  wells.Charging,
])
const refusal = [
  [0, 0],
  [34, 0.98],
  [46, 0.98],
  [74, -0.1],
  [100, 0],
].map(([at, dx]) => `${at}% { transform: ${pixels(wells.Open[0] + dx!, lane)}; }`)

/**
 * Each move names itself on the drawing, with a turn that alternates, so that pressing the same
 * command twice plays it twice. Only these four can follow themselves.
 */
const moves = [
  `@scope ([data-explorable="order-lifecycle"]) {`,
  ...lines.map(([from, to, line]) => {
    const { frames, time } = roll(line)
    const name = `cr-${from}-${to}`
    return `@keyframes ${name} { ${frames} }
.iso[data-move^="${from}-${to}"] .iso-ball { animation: ${name} ${time}ms linear backwards; }`
  }),
  ...[0, 1].map((turn) => {
    const on = (move: string) => `.iso[data-move="${move}-${turn}"]`
    return `@keyframes cr-reenter-${turn} { ${reentry.frames} }
@keyframes cr-refuse-${turn} { ${refusal.join(" ")} }
@keyframes cr-lift-${turn} { 0% { opacity: 1; transform: none; } 18%, 62% { opacity: 0; transform: translateY(-26px); } 84% { opacity: 1; } 100% { opacity: 1; transform: none; } }
@keyframes cr-knock-${turn} { 0%, 30% { translate: 0; } 40% { translate: 2.4px 1.3px; } 56% { translate: -1.4px -.8px; } 72%, 100% { translate: 0; } }
@keyframes cr-lamp-${turn} { 0%, 28% { fill: var(--iso-cut-d); } 36%, 80% { fill: var(--ms-error); } 100% { fill: var(--iso-cut-d); } }
@keyframes cr-out-${turn} { 0% { opacity: 1; translate: 0; } 100% { opacity: 0; translate: 0 -7px; } }
@keyframes cr-in-${turn} { 0% { opacity: 0; translate: 0 7px; } 100% { opacity: 1; translate: 0; } }
@keyframes cr-hide-${turn} { 0% { opacity: 1; } 40%, 100% { opacity: 0; } }
@keyframes cr-show-${turn} { 0%, 40% { opacity: 0; } 41%, 100% { opacity: 1; } }
${on("Charging-Charging")} .iso-ball { animation: cr-reenter-${turn} ${reentry.time}ms linear backwards; }
${on("Charging-Charging")} .cr-held .cr-part { animation: cr-lift-${turn} ${reentry.time}ms ease both; }
${on("Charging-Charging")} .cr-last { animation: cr-hide-${turn} ${reentry.time}ms step-end both; }
${on("Charging-Charging")} .cr-next { animation: cr-show-${turn} ${reentry.time}ms step-end both; }
${on("Open-Open")} .cr-last { animation: cr-out-${turn} 170ms ease-in both; }
${on("Open-Open")} .cr-next { animation: cr-in-${turn} 240ms cubic-bezier(.2, .8, .3, 1) 110ms both; }
${on("Open-Refused")} .iso-ball { animation: cr-refuse-${turn} 620ms ease-in-out backwards; }
${on("Open-Refused")} .cr-bolt { animation: cr-knock-${turn} 620ms ease-out; }
${on("Open-Refused")} .cr-lamp { animation: cr-lamp-${turn} 1100ms ease-out; }`
  }),
  "}",
].join("\n")

const Model = Schema.Array(Command)
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset")])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, commands: Model) {
  const { now, before, refused } = play(commands)
  const { leaf } = now
  const iso = isometric(h, { ...sheet, id: h.id("iso") })
  const { defs, field, pod, dish, badge } = parts(h, iso, h.id("iso"))
  const tile = (at: Tile, name: string, x = at.x - at.hx + 0.38) => [
    ...iso.shadow({ ...at, hx: at.hx + 0.1, hz: at.hz + 0.1 }, slab),
    ...iso.solid({ ...at, y: slab, h: tall }),
    iso.engrave(name, [x, slab + 0.18, at.z + at.hz], 0.66),
  ]
  const reach = (at: Tile, name: Leaf) =>
    iso
      .score({ ...at, hx: at.hx - 0.17, hz: at.hz - 0.17, r: at.r - 0.1 }, top, "cr-score")
      .attrs({ "data-on": leaf === name ? "" : undefined, "data-outcome": name })
  const bridge = (x: number, z: number, hx: number, hz = 0.6) =>
    iso.solid({ x, z, hx, hz, y: slab, h: tall, r: 0.02, material: "brass" })
  const bay = (outcome: Outcome, kind: string, inset = 0.38) => {
    const at = bays[outcome]
    return [
      ...tile(at, outcome, at.x - at.hx + inset),
      badge(kind, [at.x + at.hx - 1.72, slab + 0.18, at.z + at.hz], kind === "Done" ? 1.27 : 1.22, outcome),
      reach(at, outcome),
    ]
  }
  /** Where a run ends, with what it ended with. */
  const end = (outcome: Outcome, name: string, value: string | null, hx: number) => {
    const at = bays[outcome]
    const [x, z] = wells[outcome]
    return [
      ...dish([x, top, z], 0.76, outcome),
      ...field([at.x + at.hx - 0.26 - hx, top, at.z], { name, value, hx, label: 0.4, size: 0.36 }),
    ]
  }
  const [leaving, entering] = [charging.x + charging.hx, bank(0).x - bank(0).hx]
  const crossing = (leaving + entering) / 2
  const guarded = now.open !== null && now.open.totalCents > 0
  const way = (inset: number) =>
    rounded(
      [
        [loop.right - inset, lane + 0.36],
        [loop.right - inset, loop.front - inset],
        [loop.left + inset, loop.front - inset],
        [loop.left + inset, lane + 0.36],
      ],
      loop.r - inset,
    ).map(([x, z]): Spot => [x, top + 0.04, z])
  const move = before && [before.leaf, refused ? "Refused" : leaf, commands.length % 2].join("-")
  const held = now.charging
  const was = before?.charging
  return h.svg
    .class("iso")
    .attrs({
      viewBox: "0 0 782 456",
      "aria-hidden": "true",
      "data-leaf": leaf,
      "data-move": move ?? undefined,
    })
    .children(
      iso.defs,
      defs,
      ...iso.shadow(base),
      ...iso.solid({ ...base, h: slab }),
      ...iso.screw([base.x + base.hx - 0.42, slab, 4.5]),
      iso.engrave("Order", [base.x - base.hx + 0.45, 0.17, base.z + base.hz], 0.66),
      // Cancel belongs to the order, so its rail is cut into the order and not into either state.
      ...iso.solid({ ...ledge, y: slab, h: tall }),
      ...iso.screw([ledge.x - ledge.hx + 0.42, top, -4.85]),
      iso.inscribe("Cancel", [-10.6, top, rail + 0.25], 0.56),
      ...bridge(crossing, rail, 0.62),
      ...bay("Cancelled", "Done"),
      ...bay("Paid", "Done", 1.2),
      ...tile(open, "Open"),
      ...bridge(gate.x, lane, 0.75),
      ...iso.solid({
        x: gate.x,
        z: (gate.from + gate.to) / 2,
        hx: gate.hx,
        hz: (gate.to - gate.from) / 2,
        y: slab,
        h: tall - 0.06,
        r: 0.12,
        material: "steel",
      }),
      ...tile(charging, "Charging", -2.95),
      ...bridge(crossing, lane, 0.62),
      ...bay("Failed", "Error"),
      ...bridge(crossing, siding.z, 0.48),
      reach(open, "Open"),
      reach(charging, "Charging"),
      iso.dovetail([gate.x, top, lane]),
      iso.dovetail([crossing, top, lane]),
      iso.dovetail([crossing, top, rail]),
      iso.dovetail([crossing, top, siding.z]),
      ...iso.groove("track", top, 0.36, [
        [wells.Open, wells.Paid],
        [[wells.Open[0], rail], wells.Cancelled],
        [[wells.Open[0], rail], wells.Open],
        [[wells.Charging[0], rail], wells.Charging],
        [
          [siding.x, lane],
          [siding.x, siding.z],
        ],
        [[siding.x, siding.z], wells.Failed],
        [wells.Open, wells.Open, 0.56],
        [wells.Charging, wells.Charging, 0.56],
      ]),
      ...end("Cancelled", "reason", now.reason, 1.8),
      ...end("Paid", "receiptId", now.receiptId, 1.2),
      ...end("Failed", "PaymentDeclined", now.declined, 1.8),
      iso.inscribe("SwitchCard", [-2.3, slab, 4.3], 0.5),
      ...[loop.left + 0.18, loop.right - 0.18].flatMap((x) => [
        iso.ring([x, slab, loop.front - 0.18], 0.16, "cr-foot"),
        iso.rule("cr-post", [x, slab, loop.front - 0.18], [x, top, loop.front - 0.18]),
      ]),
      iso.rule("cr-rail cr-rail-under", ...way(-0.2)),
      iso.rule("cr-rail cr-rail-under", ...way(0.2)),
      iso.rule("cr-rail", ...way(-0.2)),
      iso.rule("cr-rail", ...way(0.2)),
      // The guard. Its bolt lies across the lane until the cart is worth charging.
      h.g
        .class("cr-gate")
        .attr("data-open", guarded ? "" : undefined)
        .children(
          h.g
            .class("cr-bolt")
            .children(...iso.solid({ ...bolt, y: top + 0.02, h: 0.34, material: "brass" })),
          ...iso.solid({
            x: gate.x,
            z: (gate.from + gate.to) / 2,
            hx: gate.hx,
            hz: (gate.to - gate.from) / 2,
            y: top - 0.16,
            h: 0.56,
            r: 0.12,
            material: "steel",
          }),
          iso.inscribe(
            "totalCents > 0",
            [gate.x + 0.13, top + 0.4, gate.to - 0.16],
            0.34,
            "iso-ink cr-etched",
            "z",
          ),
          iso.ring([gate.x, top + 0.4, gate.from + 0.24], 0.17, "iso-bezel"),
          iso.ring([gate.x, top + 0.4, gate.from + 0.24], 0.11, "iso-lamp cr-lamp"),
        ),
      ...field([-9.15, slab, 3.95], { name: "orderId", value: now.orderId, hx: 1.36, size: 0.45 }),
      ...field([-9.15, top, -2.15], {
        name: "totalCents",
        value: now.open?.totalCents ?? null,
        last: before?.open?.totalCents,
        hx: 1.42,
      }),
      ...field([-9.15, top, 1.15], {
        name: "itemCount",
        value: now.open?.itemCount ?? null,
        last: before?.open?.itemCount,
        hx: 1.42,
      }),
      h.g.class("cr-held").children(
        ...field([-2.72, top, -2.15], {
          id: "charge",
          name: "totalCents",
          value: held?.totalCents ?? null,
          last: was?.totalCents,
          hx: 1.42,
        }),
        ...pod([1.72, top, -2.1], now.armed, [
          [0.3, top, -2.1 + 0.76],
          [0.3, top, lane],
          [wells.Charging[0] + 0.5, top, lane],
        ]),
        ...field([-0.85, top, 1.15], {
          name: "paymentMethodId",
          value: held?.paymentMethodId ?? null,
          last: was?.paymentMethodId,
          hx: 1.98,
          label: 0.43,
        }),
      ),
      iso.ball([wells[leaf][0], top, wells[leaf][1]], ball),
    )
}

export const OrderLifecyclePlate = Html.component({
  name: "MotiveOrderLifecyclePlate",
  props: Schema.Struct({ title: Schema.String }),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: (): Model => [],
  update({ model }, message): Model {
    if (message === "Reset") return []
    return play(model).now.accepts.includes(message) ? [...model, message] : model
  },
  head: () => [HtmlHead.style([plateStyles, moves].join("\n"))],
  view(h, model) {
    const { now, refused } = play(model)
    const chip = (label: Message, accepted: boolean) =>
      h.button
        .key(label)
        .class("ms-chip")
        .attrs({ type: "button", "data-command": label, "aria-disabled": accepted ? undefined : "true" })
        .on("click", () => (accepted ? label : undefined))
        .children(label)
    const total = now.open ?? now.charging
    const [name, value] = refused
      ? ["Submit", "Refused"]
      : total
        ? ["totalCents", String(total.totalCents)]
        : now.declined
          ? ["Error", "PaymentDeclined"]
          : ["Done", JSON.stringify(now.receiptId ?? now.reason)]
    return h.div
      .class("cr-order")
      .attrs({ "data-explorable": "order-lifecycle", role: "group", "aria-label": h.props.title })
      .children(
        drawing(h, model),
        h.div.class("cr-chips").children(
          Command.literals.map((command) => chip(command, now.accepts.includes(command))),
          now.accepts.length === 0 && chip("Reset", true),
        ),
        h.p
          .class("cr-readout")
          .attr("role", "status")
          .children(
            h.span.children("#" + now.seq + " · " + now.path),
            h.span.children(h.span(name + " "), value),
          ),
      )
  },
})
