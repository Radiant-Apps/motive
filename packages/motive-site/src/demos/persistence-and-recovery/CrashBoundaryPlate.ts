import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Flat, type Footprint, type Spot } from "../../components/isometric.js"
import { parts } from "./kit.js"
import { Command, type Leaf, play, type Reading } from "./run.js"
import { plateStyles } from "./styles.js"

type Tile = Required<Footprint>
const sheet = { scale: 35, x: 311, y: 298 }
/** Storage lies in front. The runners stand on the terrace behind it, one step up. */
const slab = 0.9
const deck = 1.9
const ball = 0.4

const storage: Tile = { x: 0, z: 0, hx: 8.15, hz: 3.4, r: 0.42 }
const terrace: Tile = { x: -2.38, z: -5.9, hx: 5.77, hz: 2.3, r: 0.36 }
const provider: Tile = { x: 7.55, z: -5.9, hx: 2.75, hz: 2.3, r: 0.36 }
/** The glass stands between what Motive commits and what it can only ask for. */
const seam = 4.08
const fence: Tile = { x: seam, z: -5.82, hx: 0.72, hz: 1.72, r: 0.1 }

const lane = 0
const wells: Readonly<Record<Leaf, Flat>> = {
  Pending: [-6.25, lane],
  Charging: [0, lane],
  Settled: [6.25, lane],
}
const area = (x: number, hx: number): Tile => ({ x, z: -0.68, hx, hz: 2.46, r: 0.24 })
const areas: Readonly<Record<Leaf, Tile>> = {
  Pending: area(-6.25, 1.65),
  Charging: area(0, 4.4),
  Settled: area(6.25, 1.65),
}
/** Everything Charging owns stands in one row behind its well. */
const row = -2.2
const amount: Tile = { x: -3.05, z: row, hx: 0.98, hz: 0.6, r: 0.16 }
const outbox: Tile = { x: -0.15, z: row, hx: 1.52, hz: 0.6, r: 0.12 }
const deadline: Tile = { x: 2.98, z: row, hx: 1.2, hz: 0.68, r: 0.2 }
const ledger: Tile = { x: 7.95, z: -5.82, hx: 1.42, hz: 0.68, r: 0.16 }

const runner = (x: number): Tile => ({ x, z: -6.9, hx: 1.65, hz: 1, r: 0.24 })
const runners = { A: runner(-5.65), B: runner(-0.1) }
type Name = keyof typeof runners
const tall = 1.05

const near = runners.A.z + runners.A.hz
/** Both runners call the gate, A in front of the other stand and B from its own side. */
const calls: Readonly<Record<Name, { readonly from: readonly Flat[]; readonly z: number }>> = {
  A: {
    from: [
      [-4.5, near],
      [-4.5, -5.6],
    ],
    z: -5.6,
  },
  B: { from: [[runners.B.x + runners.B.hx, -6.85]], z: -6.85 },
}
/** Where the duty leaves Storage for the runner that owns it. */
const lead = -1.2
const feeds: Readonly<Record<Name, readonly Flat[]>> = {
  A: [
    [lead, -4.16],
    [-5.9, -4.16],
    [-5.9, near],
  ],
  B: [[lead, near]],
}

/** The marble gathers speed out of one well and settles into the next. */
const place = camera(sheet)
const rolls = (
  [
    ["Pending", "Charging"],
    ["Charging", "Settled"],
  ] as const
).map(([from, to]) => {
  const at = (leaf: Leaf) => {
    const [x, z] = wells[leaf]
    const [px, py] = place([x, slab + ball * 0.5, z])
    return `transform: translate(${px.toFixed(1)}px, ${py.toFixed(1)}px);`
  }
  const name = "pr-roll-" + from
  return `@keyframes ${name} { from { ${at(from)} } to { ${at(to)} } }
@scope ([data-explorable="crash-boundary"]) {
  .iso-ball[data-roll="${from}-${to}"] { animation: ${name} 700ms cubic-bezier(.5, 0, .25, 1) backwards; }
}`
})

const Model = Schema.Array(Command)
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset")])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, now: Reading, before: Reading | null) {
  const { leaf, seq, epoch, crash } = now
  const iso = isometric(h, { ...sheet, id: h.id("iso") })
  const { defs, lamp, block, part, housing, tag } = parts(h, iso, h.id("iso"))
  const owner: Name = epoch === 1 ? "A" : "B"
  const charging = leaf === "Charging"
  const stale = charging && now.blocked
  const on = (value: boolean) => (value ? "" : undefined)
  /** Text that belongs to a commit goes with it, and keeps what it said while it leaves. */
  const kept = (field: "amount" | "deadline" | "outbox") => now[field] ?? before?.[field] ?? ""

  // After a takeover the new owner commits its own delivery of Charge before the outcome.
  const resumed = seq > 3
  const stamps: readonly (readonly [string, number, boolean])[] = [
    ["#1", wells.Pending[0], true],
    ["#2", wells.Charging[0], seq > 1],
    ["#3", resumed ? 3.2 : wells.Settled[0], seq > 2],
    ["#4", wells.Settled[0], resumed],
  ]

  const stand = (name: Name) => {
    const at = runners[name]
    const label: Spot = [at.x - at.hx + 0.3, deck + tall / 2 - 0.22, at.z + at.hz]
    const live = owner === name
    return [
      h.g
        .class("pr-vacancy")
        .attr("data-on", on(!live))
        .children(
          iso.score(at, deck, "pr-seat"),
          iso.ghost({ ...at, y: deck, h: tall }),
          iso.score(at, deck + tall, "iso-ghost"),
          iso.engrave("Runner " + name, label, 0.6, "iso-engraving pr-standby"),
        ),
      part("Runner " + name, live, [
        ...housing("Runner " + name, { ...at, y: deck, h: tall }, 0.6),
        iso.inscribe(
          "epoch " + (name === "A" ? 1 : 2),
          [at.x - at.hx + 0.3, deck + tall, at.z + 0.2],
          0.5,
          "iso-ink pr-etched",
        ),
        ...lamp([at.x + at.hx - 0.5, deck + tall, at.z], 0.21),
      ]),
    ]
  }
  const flat = (points: readonly Flat[], y = deck) => points.map(([x, z]): Spot => [x, y, z])
  /** The duty climbs from Storage to its runner. A casing keeps it clear of a wire it crosses. */
  const feed = (name: Name) => {
    const path: readonly Spot[] = [
      [lead, slab, outbox.z - outbox.hz],
      [lead, slab, terrace.z + terrace.hz],
      [lead, deck, terrace.z + terrace.hz],
      ...flat(feeds[name]),
    ]
    return h.g
      .class("pr-feed")
      .attrs({ "data-feed": name, "data-on": on(charging && owner === name) })
      .children(iso.rule("pr-casing", ...path.slice(2)), iso.rule("iso-wire", ...path))
  }
  const called = leaf === "Settled" || (charging && crash === "outcome")
  const call = (made: boolean, ...path: readonly Flat[]) =>
    h.g
      .class("pr-call")
      .attr("data-on", on(made))
      .children(iso.rule("iso-wire", ...flat(path)))
  const ask = (name: Name) =>
    call(called && owner === name, ...calls[name].from, [seam - fence.hx, calls[name].z])
  const half = (side: -1 | 1) =>
    iso.solid({
      ...fence,
      x: seam + (side * fence.hx) / 2,
      hx: fence.hx / 2,
      r: 0.02,
      y: deck - 0.6,
      h: 1.15,
      material: "brass",
    })
  const gate = deck + 0.55
  /** Clear of the other runner, its wire and the gate, from where the reader stands. */
  const stop = 2.6

  const dial = deadline.x - 0.42
  const face = slab + 0.62
  const hand = (turn: number, r: number): Spot => [
    dial + r * Math.cos(turn),
    face,
    deadline.z + r * Math.sin(turn),
  ]
  return h.svg
    .class("iso")
    .attrs({
      viewBox: "0 0 792 478",
      "aria-hidden": "true",
      "data-leaf": leaf,
      "data-epoch": String(epoch),
    })
    .children(
      iso.defs,
      defs,
      ...iso.shadow(terrace),
      ...iso.shadow(storage),
      ...iso.solid({ ...terrace, h: deck }),
      ...iso.screw([terrace.x - terrace.hx + 0.42, deck, terrace.z + terrace.hz - 0.42]),
      ...stand("A"),
      ...stand("B"),
      ask("A"),
      ask("B"),
      // The first runner's late write gets as far as the gate.
      h.g
        .class("pr-stale")
        .attr("data-on", on(stale))
        .children(
          iso.rule("pr-late", ...flat([...calls.A.from, [stop, calls.A.z]])),
          iso.face(
            "pr-stop",
            [stop, deck, calls.A.z + 0.25],
            [stop, deck, calls.A.z - 0.25],
            [stop, deck + 0.7, calls.A.z - 0.25],
            [stop, deck + 0.7, calls.A.z + 0.25],
          ),
          iso.inscribe("epoch 1 blocked", [-0.92, deck, -4.1], 0.41, "iso-ink pr-blocked"),
        ),
      ...half(-1),
      iso.face("iso-glass", [seam, 0.7, -3.7], [seam, 0.7, -8.3], [seam, 4.15, -8.3], [seam, 4.15, -3.7]),
      ...iso.shadow(provider),
      ...iso.solid({ ...provider, h: deck }),
      ...half(1),
      iso.inscribe(
        "ProviderFence",
        [seam - 0.12, gate, fence.z + 1.5],
        0.45,
        "iso-engraving pr-on-brass pr-behind-glass",
        "z",
      ),
      ...[1, 2].map((value) =>
        iso
          .inscribe(
            "epoch " + value,
            [seam + 0.47, gate, fence.z + 1.5],
            0.42,
            "iso-ink pr-on-brass pr-epoch",
            "z",
          )
          .attr("data-on", on(now.fence === value)),
      ),
      iso.engrave("Provider", [provider.x - provider.hx + 0.4, 1.14, provider.z + provider.hz], 0.62),
      ...iso.socket("ledger", { ...ledger, hx: ledger.hx + 0.03, hz: ledger.hz + 0.03 }, deck, 0.24),
      call(leaf === "Settled", [seam + fence.hx, ledger.z], [ledger.x - ledger.hx, ledger.z]),
      part("ledger", now.ledger !== null, [
        ...block({ ...ledger, y: deck, h: 0.66, material: "enamel" }),
        iso.engrave(
          now.ledger ?? before?.ledger ?? "",
          [ledger.x - ledger.hx + 0.22, deck + 0.18, ledger.z + ledger.hz],
          0.47,
          "iso-engraving iso-on-enamel",
        ),
        iso.inscribe("$420", [ledger.x - 0.72, deck + 0.66, ledger.z + 0.2], 0.56, "iso-ink pr-value"),
      ]),

      ...iso.solid({ ...storage, h: slab }),
      iso.engrave("Storage", [-7.72, 0.2, storage.hz], 0.66),
      ...Object.entries(areas).map(([name, at]) =>
        iso.score(at, slab, "pr-score").attrs({ "data-state": name, "data-on": on(leaf === name) }),
      ),
      ...iso.groove("track", slab, 0.38, [
        [wells.Pending, wells.Settled],
        [wells.Pending, wells.Pending, 0.58],
        [wells.Charging, wells.Charging, 0.58],
      ]),
      ...iso.bowl([wells.Settled[0], slab, lane], 0.84),
      iso.inscribe("Pending", [-7.56, slab, 1.47], 0.56),
      iso.inscribe("Charging", [-1.12, slab, 1.47], 0.56),
      iso.inscribe("Settled", [5.12, slab, 1.47], 0.56),
      ...iso.tape({ from: -7.35, to: storage.hx, z: 2.55, y: slab, hang: 0.66, stamps: [] }),
      ...stamps.map(([name, x, printed]) =>
        part(name, printed, [
          iso.ring([x - 0.36, slab, 2.55], 0.36, "iso-stamp"),
          iso.ring([x - 0.36, slab, 2.55], 0.08, "iso-stamp iso-stamp-dot"),
          iso.inscribe(name, [x + 0.2, slab, 2.77], 0.62, "iso-ink pr-printed"),
        ]).class("pr-stamp"),
      ),

      ...iso.socket("amount", { ...amount, hx: amount.hx + 0.03, hz: amount.hz + 0.03 }, slab, 0.24),
      part("amount", now.amount !== null, [
        ...block({ ...amount, y: slab, h: 0.6, material: "enamel" }),
        iso
          .inscribe(kept("amount"), [amount.x, slab + 0.6, amount.z + 0.22], 0.62, "iso-ink pr-value")
          .attr("text-anchor", "middle"),
      ]),
      ...iso.socket("outbox", { ...outbox, hx: outbox.hx + 0.03, hz: outbox.hz + 0.03 }, slab, 0.24),
      feed("A"),
      feed("B"),
      part("outbox", now.outbox !== null, tag(kept("outbox"), { ...outbox, y: slab, h: 0.5 }, 0.46)),
      h.g
        .class("pr-deadline")
        .attr("data-on", on(now.deadline !== null))
        .children(
          ...block({ ...deadline, y: slab, h: 0.62, material: "steel" }),
          iso.ring([dial, face, deadline.z], 0.52, "pr-dial"),
          ...Array.from({ length: 12 }, (_, hour) => (hour * Math.PI) / 6).map((turn) =>
            iso.rule("pr-tick", hand(turn, 0.39), hand(turn, 0.45)),
          ),
          // Ten past two: the hour hand has just moved on from the two that the minute hand points at.
          iso.rule("pr-hand pr-hour", [dial, face, deadline.z], hand(-0.44, 0.22)),
          iso.rule("pr-hand", [dial, face, deadline.z], hand(-Math.PI / 6, 0.36)),
          ...lamp([deadline.x + 0.72, face, deadline.z], 0.19),
          iso.engrave(
            kept("deadline"),
            [deadline.x - 0.74, slab + 0.15, deadline.z + deadline.hz],
            0.5,
            "iso-engraving iso-on-steel pr-due",
          ),
        ),
      iso
        .ball([wells[leaf][0], slab, lane], ball)
        .attr("data-roll", before ? before.leaf + "-" + leaf : undefined),
    )
}

/** The status line, in the words of the last thing that was committed, recovered or refused. */
function status({ leaf, epoch, outbox, deadline, crash }: Reading): readonly [string, string] {
  if (leaf === "Pending") return ["commit", "waiting for Approve"]
  if (leaf === "Settled") return ["settled", `pay-42-a1 committed on epoch ${epoch}`]
  if (crash === "outcome") return ["fenced", `epoch 1 blocked · resumed ${outbox}`]
  return [crash === "delivery" ? "recovered" : "outbox", `${outbox} · deadline ${deadline}`]
}

export const CrashBoundaryPlate = Html.component({
  name: "MotiveCrashBoundaryPlate",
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
  head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
  view(h, model) {
    const { now, before } = play(model)
    const [label, value] = status(now)
    const chip = (name: Message, accepted: boolean) =>
      h.button
        .key(name)
        .class("ms-chip")
        .attrs({ type: "button", "data-command": name, "aria-disabled": accepted ? undefined : "true" })
        .on("click", () => (accepted ? name : undefined))
        .children(name)
    return h.div
      .class("pr-crash")
      .attrs({ "data-explorable": "crash-boundary", role: "group", "aria-label": h.props.title })
      .children(
        drawing(h, now, before),
        h.div.class("pr-chips").children(
          Command.literals.map((command) => chip(command, now.accepts.includes(command))),
          chip("Reset", now.leaf !== "Pending"),
        ),
        h.p
          .class("pr-readout")
          .attr("role", "status")
          .children(
            h.span.children("#" + now.seq + " · " + now.leaf + " · epoch " + now.epoch),
            h.span.children(
              h.span(label + " "),
              // Two facts part at the dot when they don't fit on one line.
              ...value
                .split(" · ")
                .map((fact, i, all) =>
                  h.span.class("pr-fact").children(i + 1 < all.length ? fact + " · " : fact),
                ),
            ),
          ),
      )
  },
})
