import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import {
  camera,
  isometric,
  type Flat,
  type Footprint,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"
import { AccessGateChart } from "./accessGate.js"
import { parts } from "./kit.js"
import { inputs, type Leaf, opening, read, Reading } from "./reading.js"
import { plateStyles } from "./styles.js"

const Gate = Schema.Literals(["lobby", "vault"])
type Gate = typeof Gate.Type
const names = { lobby: "north-lobby", vault: "server-room" } as const

const Command = Schema.Literals([
  "Lobby: Swipe L2",
  "Lobby: Latch",
  "Lobby: Decommission",
  "Vault: Swipe L2",
  "Vault: Swipe L3",
  "Vault: Latch",
])
type Command = typeof Command.Type
/** Which gate a command goes to, and the event that gate has to accept. */
const targets = {
  "Lobby: Swipe L2": ["lobby", "SwipeBadge"],
  "Lobby: Latch": ["lobby", "Latch"],
  "Lobby: Decommission": ["lobby", "Decommission"],
  "Vault: Swipe L2": ["vault", "SwipeBadge"],
  "Vault: Swipe L3": ["vault", "SwipeBadge"],
  "Vault: Latch": ["vault", "Latch"],
} as const satisfies Record<Command, readonly [Gate, Reading["accepts"][number]]>

const Run = Schema.Int
class Send extends Job.Service<Send>()("@radiantops/motive-site/GateInstancesSend", {
  args: { run: Run, command: Command },
  mode: "queue",
  success: Schema.Struct({ run: Run, gate: Gate, refused: Schema.Boolean, reading: Reading }),
}) {}

/** One registration serves every run, and every run is two new gates on the page's own memory engine. */
const building = Layer.unwrap(
  Effect.gen(function* () {
    const connect = yield* AccessGateChart.client
    return Send.toLayer(({ run, command }) => {
      const gates = {
        lobby: connect(Statechart.id("north-lobby-" + run)),
        vault: connect(Statechart.id("server-room-" + run)),
      }
      const commands = {
        "Lobby: Swipe L2": gates.lobby.send.SwipeBadge({ badgeId: "A-104", level: 2 }),
        "Lobby: Latch": gates.lobby.send.Latch(),
        "Lobby: Decommission": gates.lobby.send.Decommission({ reason: "remodel" }),
        "Vault: Swipe L2": gates.vault.send.SwipeBadge({ badgeId: "A-104", level: 2 }),
        "Vault: Swipe L3": gates.vault.send.SwipeBadge({ badgeId: "V-901", level: 3 }),
        "Vault: Latch": gates.vault.send.Latch(),
      }
      const [gate] = targets[command]
      return Effect.gen(function* () {
        // Both start together, and starting a gate again with the same input changes nothing.
        yield* gates.lobby.start(inputs.lobby)
        yield* gates.vault.start(inputs.vault)
        // A second click can reach a gate that has ended. It changes nothing, so read it again.
        const sent = yield* Effect.option(commands[command])
        const refused = Option.exists(sent, ({ outcome }) => outcome === "Refused")
        return { run, gate, refused, reading: read(yield* gates[gate].snapshot) }
      }).pipe(Effect.orDie)
    })
  }),
).pipe(
  Layer.provide(AccessGateChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))),
  Layer.orDie,
)

/** A gate now, what it was before its own last step, and how often it has refused. */
const Side = Schema.Struct({
  now: Reading,
  from: Schema.NullOr(Reading),
  refused: Schema.Boolean,
  refusals: Schema.Int,
})
type Side = typeof Side.Type
const Model = Schema.Struct({ run: Run, lobby: Side, vault: Side })
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset"), Send.success])
type Message = typeof Message.Type

const fresh = (now: Reading): Side => ({ now, from: null, refused: false, refusals: 0 })
const start = (run: number): Model => ({ run, lobby: fresh(opening.lobby), vault: fresh(opening.vault) })

const deck = 0.95
const ball = 0.4
const car = { hx: 5.5, hz: 2.5, r: 0.42 }
/** Everything on a carriage is placed from its middle, so the two are cut alike. */
const zones: Readonly<Record<Leaf, Required<Footprint>>> = {
  Secured: { x: -4.05, z: 1.04, hx: 1.17, hz: 1.24, r: 0.22 },
  Unlocked: { x: -0.67, z: 1.04, hx: 2.02, hz: 1.24, r: 0.22 },
  Decommissioned: { x: 3.4, z: 1.04, hx: 1.86, hz: 1.24, r: 0.22 },
}
const wells: Readonly<Record<Leaf, Flat>> = {
  Secured: [-4.05, 0.72],
  Unlocked: [-1.95, 0.72],
  Decommissioned: [3.4, 0.62],
}
/** The way out belongs to AccessGate, so both of its children leave by it, whichever is active. */
const lane = -0.62
const row = -1.72

/** The marble gathers speed out of one well and settles into the next, so it never slows in a corner. */
const rolls = (
  [
    ["Secured", "Unlocked"],
    ["Unlocked", "Secured"],
    ["Secured", "Decommissioned"],
    ["Unlocked", "Decommissioned"],
  ] as const
).map(([from, to]) => {
  const [a, b] = [wells[from], wells[to]]
  const corners: readonly Flat[] =
    to === "Decommissioned"
      ? [
          [a[0], lane],
          [b[0], lane],
        ]
      : []
  const stops = [a, ...corners, b]
  const legs = stops.slice(1).map(([x, z], i) => Math.hypot(x - stops[i]![0], z - stops[i]![1]))
  const length = legs.reduce((sum, leg) => sum + leg, 0)
  // Offsets from the well it rolls to, in units of the drawing, serve every carriage in both drawings.
  const place = camera({ scale: 1, x: 0, y: 0 })
  const [ex, ey] = place([b[0], 0, b[1]])
  let run = 0
  const frames = stops.map(([x, z], i) => {
    const [px, py] = place([x, 0, z])
    const share = Math.round((run / length) * 1000) / 10
    run += legs[i] ?? 0
    const ease =
      corners.length === 0
        ? "cubic-bezier(.5, 0, .25, 1)"
        : i === 0
          ? "cubic-bezier(.333, 0, .667, .333)"
          : i === legs.length - 1
            ? "cubic-bezier(.333, .667, .667, 1)"
            : "linear"
    const by = (offset: number) => `calc(var(--ci-unit) * ${offset.toFixed(3)})`
    return `${share}% { translate: ${by(px - ex)} ${by(py - ey)}; animation-timing-function: ${ease}; }`
  })
  const name = "ci-roll-" + from + "-" + to
  return `@keyframes ${name} { ${frames.join(" ")} }
@scope ([data-explorable="gate-instances"]) {
  .iso-ball[data-roll="${from}-${to}"] { animation: ${name} ${Math.round(320 + length * 62)}ms backwards; }
}`
})

interface Bench {
  readonly iso: Isometric<Message>
  readonly fit: ReturnType<typeof parts<Message>>
}

/** The definition: its plan is cut into the slab, and nothing on it can move. `name` is where its name starts. */
function definition(
  { iso }: Bench,
  at: Required<Footprint>,
  height: number,
  name: number,
): Shapes<Message> {
  const across = (at.hx - 0.4) / car.hx
  // Its rows are drawn closer together, because nothing has to fit between them.
  const [bay, well, exit] = [at.z + 0.3, at.z + 0.2, at.z - 0.98]
  const on = ([x]: Flat, z: number): Spot => [at.x + x * across, height, z]
  const { Secured, Unlocked, Decommissioned } = wells
  return [
    ...iso.shadow({ ...at, hx: at.hx + 0.05, hz: at.hz + 0.05 }),
    ...iso.solid({ ...at, h: height }),
    iso.engrave("AccessGate", [name, height - 0.98, at.z + at.hz], 0.72),
    ...Object.values(zones).map(({ x, hx, r }) =>
      iso.score({ x: at.x + x * across, z: bay, hx: hx * across, hz: 0.82, r }, height, "ci-plan"),
    ),
    iso.rule("ci-plan", on(Secured, well), on(Unlocked, well)),
    iso.rule(
      "ci-plan",
      on(Secured, well),
      on(Secured, exit),
      on(Decommissioned, exit),
      on(Decommissioned, well),
    ),
    iso.rule("ci-plan", on(Unlocked, well), on(Unlocked, exit)),
    ...[Secured, Unlocked].map((at) => iso.ring(on(at, well), 0.3, "ci-plan")),
    ...[0.42, 0.26].map((radius) => iso.ring(on(Decommissioned, well), radius, "ci-plan")),
  ]
}

/** One instance on a carriage of its own. `lead` is the rail that comes from the definition. */
function carriage(
  { iso, fit }: Bench,
  gate: Gate,
  { now, from, refused, refusals }: Side,
  [x, z]: Flat,
  lead: Shapes<Message>,
): Shapes<Message> {
  const on = ([dx, dz]: Flat): Flat => [x + dx, z + dz]
  const zone = (leaf: Leaf) => ({ ...zones[leaf], x: x + zones[leaf].x, z: z + zones[leaf].z })
  const label = (leaf: Leaf, size: number) =>
    iso.inscribe(leaf, [zone(leaf).x - zone(leaf).hx + 0.18, deck, z + 2.06], size)
  const [secured, unlocked, end] = [on(wells.Secured), on(wells.Unlocked), on(wells.Decommissioned)]
  const exit = z + lane
  const at = on(wells[now.leaf])
  return [
    ...iso.shadow({ ...car, x, z, hx: car.hx + 0.05, hz: car.hz + 0.05 }),
    ...iso.solid({ ...car, x, z, h: deck }),
    iso.engrave(names[gate], [x - car.hx + 0.45, 0.24, z + car.hz], 0.68),
    ...lead,
    // The lines stop at the piece of deck that the grooves leave standing between two wells.
    ...iso.open(
      gate + "-zones",
      deck,
      [[[secured[0], (secured[1] + exit) / 2], [unlocked[0], (secured[1] + exit) / 2], 0.34]],
      [
        ...(["Secured", "Unlocked", "Decommissioned"] as const).map((leaf) =>
          iso.score(zone(leaf), deck, "ci-score").attr("data-on", now.leaf === leaf ? "" : undefined),
        ),
        iso
          .score(zone("Secured"), deck, "ci-detent")
          .attr("data-refused", refused ? (refusals % 2 ? "once" : "again") : undefined),
      ],
    ),
    ...iso.groove(gate + "-track", deck, 0.34, [
      [secured, unlocked],
      [secured, [secured[0], exit]],
      [unlocked, [unlocked[0], exit]],
      [
        [secured[0], exit],
        [end[0], exit],
      ],
      [[end[0], exit], end],
      [secured, secured, 0.54],
      [unlocked, unlocked, 0.54],
    ]),
    ...iso.bowl([end[0], deck, end[1]], 0.84),
    label("Secured", 0.5),
    label("Unlocked", 0.5),
    label("Decommissioned", 0.42),
    iso.inscribe("minLevel " + now.minLevel, [x - 5.18, deck, z + row + 0.2], 0.49),
    ...iso.tape({ from: x + 2.6, to: x + car.hx, z: z + row, y: deck, hang: 0.5, stamps: [x + 3.36] }),
    iso.inscribe("#" + now.seq, [x + 3.94, deck, z + row + 0.21], 0.62, "iso-ink"),
    ...fit.block([x + 0.1, deck, z + row], {
      name: "openCount",
      value: String(now.openCount),
      hx: 1.43,
      material: "steel",
    }),
    iso.ball([at[0], deck, at[1]], ball).attr("data-roll", from ? from.leaf + "-" + now.leaf : undefined),
    ...fit.field(
      gate + "-badgeId",
      [x + 0.01, deck, z + 0.72],
      { name: "badgeId", hx: 1.2 },
      now.badgeId,
      from?.badgeId,
    ),
  ]
}

function drawing(
  h: SiteView<Message>,
  name: "wide" | "stacked",
  viewBox: string,
  sheet: Omit<Sheet, "id">,
  draw: (bench: Bench) => Shapes<Message>,
) {
  const id = h.id(name)
  const iso = isometric(h, { ...sheet, id })
  return h.svg
    .class("iso", "ci-" + name)
    .attrs({ viewBox, "aria-hidden": "true" })
    .style({ "--ci-unit": sheet.scale + "px" })
    .children(iso.defs, ...draw({ iso, fit: parts(h, iso, id) }))
}

/** A brass rail lying along z. Its near end is let into the deck of the carriage it carries. */
const rail = ({ iso }: Bench, x: number, from: number, to: number): Shapes<Message> => [
  ...iso.solid({
    x,
    z: (from + to) / 2,
    hx: 0.27,
    hz: (to - from) / 2,
    y: deck - 0.3,
    h: 0.36,
    r: 0.05,
    material: "brass",
  }),
  ...iso.screw([x, deck + 0.06, to - 0.26]),
]

const wide = (h: SiteView<Message>, { lobby, vault }: Model) =>
  drawing(h, "wide", "0 0 782 474", { scale: 38, x: 391, y: 258 }, (bench) => {
    const slab = { x: 0, z: -5.1, hx: 6.6, hz: 1.45, r: 0.36 }
    const [front, apart] = [slab.z + slab.hz, 5.92]
    return [
      ...definition(bench, slab, 1.7, -2.6),
      ...carriage(bench, "lobby", lobby, [-apart, 0], rail(bench, 1.9 - apart, front, -1.95)),
      ...carriage(bench, "vault", vault, [apart, 0], rail(bench, apart - 2.05, front, -1.95)),
    ]
  })

/** Stacked for a narrow page, where two carriages side by side would be too small to read. */
const stacked = (h: SiteView<Message>, { lobby, vault }: Model) =>
  drawing(h, "stacked", "0 0 430 490", { scale: 33, x: 198, y: 226 }, (bench) => {
    const { iso } = bench
    const slab = { x: -2.9, z: -4.9, hx: 4.7, hz: 1.3, r: 0.36 }
    const front = slab.z + slab.hz
    const [turn, side] = [-3.05, 6.2]
    const run = (from: number, to: number) => ({
      z: turn,
      x: (from + to) / 2,
      hx: (to - from) / 2,
      hz: 0.2,
      y: deck - 0.3,
      h: 0.36,
      r: 0.05,
      material: "brass" as const,
    })
    return [
      ...definition(bench, slab, 1.7, slab.x - slab.hx + 0.4),
      // It goes round the first carriage, and never touches it.
      ...iso.solid(run(0.9, side + 0.27)),
      ...carriage(bench, "lobby", lobby, [0, 0], rail(bench, -2.05, front, -1.95)),
      ...carriage(bench, "vault", vault, [5.8, 5.8], rail(bench, side, turn - 0.2, 3.85)),
    ]
  })

export const GateInstancesPlate = Component.provide(
  Html.component({
    name: "MotiveGateInstancesPlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => start(0),
    update($, message) {
      const { model } = $
      if (message === "Reset") return start(model.run + 1)
      if (typeof message === "string") return $.run(Send.make({ run: model.run, command: message }))
      // An answer from the run before a Reset has nothing left to say.
      if (message.run !== model.run) return model
      const { gate, refused, reading } = message
      const side = model[gate]
      const next =
        reading.seq === side.now.seq
          ? { ...side, refused, refusals: side.refusals + (refused ? 1 : 0) }
          : { ...side, now: reading, from: side.now, refused }
      return gate === "lobby" ? { ...model, lobby: next } : { ...model, vault: next }
    },
    head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
    view(h, model) {
      const chip = (label: Command | "Reset", open: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({ type: "button", "data-command": label, "aria-disabled": open ? undefined : "true" })
          .on("click", () => (open ? label : undefined))
          .children(label)
      const status = (gate: Gate) => {
        const { now, refused } = model[gate]
        const { seq, leaf, openCount, badgeId } = now
        const rest = [
          "openCount=" + openCount,
          badgeId !== null && `badgeId="${badgeId}"`,
          now.status === "Done" && "Done",
          refused && "Refused",
        ]
        return h.span
          .key(gate)
          .children(
            h.span.children(h.b(names[gate]), " #" + seq + " " + leaf + " "),
            h.span.children(rest.filter(Boolean).join(" ")),
          )
      }
      return h.div
        .class("ci-instances")
        .attrs({ "data-explorable": "gate-instances", role: "group", "aria-label": h.props.title })
        .children(
          wide(h, model),
          stacked(h, model),
          h.div.class("ci-chips").children(
            Command.literals.map((command) => {
              const [gate, event] = targets[command]
              return chip(command, model[gate].now.accepts.includes(event))
            }),
            chip("Reset", true),
          ),
          h.p
            .class("ci-readout")
            .attrs({ role: "status", "aria-live": "polite" })
            .children(status("lobby"), status("vault")),
        )
    },
  }),
  building,
  { local: true },
)
