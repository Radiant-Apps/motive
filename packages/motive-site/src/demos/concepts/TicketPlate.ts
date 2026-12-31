import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Flat } from "../../components/isometric.js"
import { parts } from "./kit.js"
import { Command, input, type Leaf, opening, read, Reading } from "./reading.js"
import { plateStyles } from "./styles.js"
import { TicketChart } from "./ticket.js"

const Run = Schema.Int
class Send extends Job.Service<Send>()("@radiantops/motive-site/TicketPlateSend", {
  args: { run: Run, command: Command },
  mode: "queue",
  success: Schema.Struct({ run: Run, reading: Reading }),
}) {}

/** Every run is a new Ticket on the page's own memory engine. The first command it gets starts it. */
const desk = Layer.unwrap(
  Effect.gen(function* () {
    const connect = yield* TicketChart.client
    return Send.toLayer(({ run, command }) => {
      const ticket = connect(Statechart.id("ticket-" + run))
      const commands = {
        Assign: ticket.send.Assign({ assignee: "Sam" }),
        Pause: ticket.send.Pause({ reason: "waiting" }),
        Resume: ticket.send.Resume(),
        Resolve: ticket.send.Resolve({ summary: "done" }),
      }
      return ticket.start(input).pipe(
        // A second click on Resolve meets a ticket that has ended. It changes nothing, so read it again.
        Effect.andThen(Effect.ignore(commands[command])),
        Effect.andThen(ticket.snapshot),
        Effect.map((snapshot) => ({ run, reading: read(snapshot) })),
        Effect.orDie,
      )
    })
  }),
).pipe(
  Layer.provide(
    TicketChart.toLayer({ timers: { Reminder: () => "1 day" } }).pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
    ),
  ),
  Layer.orDie,
)

const slab = 0.8
const tall = 0.8
const top = slab + tall
/** Both children of Working leave by the rail at the back. The lane in front runs on to Resolved. */
const rail = -2.1
const lane = 1.2
const ball = 0.4
const sheet = { scale: 36, x: 386, y: 262 }

const base = { x: 0.175, hx: 11.575, hz: 3.4, r: 0.42 }
const paused = { x: -8.6, z: rail, hx: 2.4, hz: 1.06, r: 0.34 }
const working = { x: 0.5, z: -0.05, hx: 6, hz: 2.8, r: 0.36 }
const resolved = { x: 9.25, z: 0.95, hx: 1.95, hz: 1.8, r: 0.34 }
/** The two halves of Working, scored into it, so a lit one shows how far its state reaches. */
const unassigned = { x: -3.4, z: 0.55, hx: 1.8, hz: 1.95, r: 0.24 }
const assigned = { x: 2.38, z: 0.55, hx: 3.8, hz: 1.95, r: 0.24 }
const detent = -4.3
const wells: Readonly<Record<Leaf, Flat>> = {
  Unassigned: [-3.1, lane],
  Assigned: [-0.3, lane],
  Paused: [-7, rail],
  Resolved: [resolved.x, lane],
}

/** The marble gathers speed out of one well and settles into the next, so it never slows in a corner. */
const place = camera(sheet)
const rolls = (
  [
    ["Unassigned", "Assigned"],
    ["Unassigned", "Paused"],
    ["Assigned", "Paused"],
    ["Paused", "Unassigned"],
    ["Paused", "Assigned"],
    ["Assigned", "Resolved"],
  ] as const
).map(([from, to]) => {
  const [a, b] = [wells[from], wells[to]]
  // Paused is on the rail, so its corner is where the other well's stem meets it.
  const corner: readonly Flat[] = from === "Paused" ? [[b[0], rail]] : to === "Paused" ? [[a[0], rail]] : []
  const stops = [a, ...corner, b]
  const legs = stops.slice(1).map(([x, z], i) => Math.hypot(x - stops[i]![0], z - stops[i]![1]))
  const length = legs.reduce((sum, leg) => sum + leg, 0)
  let run = 0
  const frames = stops.map(([x, z], i) => {
    const [px, py] = place([x, top + ball * 0.5, z])
    const share = Math.round((run / length) * 1000) / 10
    run += legs[i] ?? 0
    const ease =
      corner.length === 0
        ? "cubic-bezier(.5, 0, .25, 1)"
        : i === 0
          ? "cubic-bezier(.333, 0, .667, .333)"
          : "cubic-bezier(.333, .667, .667, 1)"
    return `${share}% { transform: translate(${px.toFixed(1)}px, ${py.toFixed(1)}px); animation-timing-function: ${ease}; }`
  })
  const name = "cc-roll-" + from + "-" + to
  return `@keyframes ${name} { ${frames.join(" ")} }
@scope ([data-explorable="ticket-plate"]) {
  .iso-ball[data-roll="${from}-${to}"] { animation: ${name} ${Math.round(320 + length * 62)}ms backwards; }
}`
})

/** `from` is the Snapshot before this one, for the marble and the blocks that are on their way out. */
const Model = Schema.Struct({ run: Run, reading: Reading, from: Schema.NullOr(Reading) })
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset"), Send.success])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, { reading, from }: Model) {
  const iso = isometric(h, { ...sheet, id: h.id("iso") })
  const { defs, field, glow, timer } = parts(h, iso, h.id("iso"))
  const { leaf, armed, remembered } = reading
  const tile = (at: typeof paused, name: string) => [
    ...iso.shadow({ ...at, hx: at.hx + 0.1, hz: at.hz + 0.1 }, slab),
    ...iso.solid({ ...at, y: slab, h: tall }),
    iso.engrave(name, [at.x - at.hx + 0.38, slab + 0.18, at.z + at.hz], 0.66),
  ]
  const between = (left: typeof paused, right: typeof paused) => (left.x + left.hx + right.x - right.hx) / 2
  const [leave, finish] = [between(paused, working), between(working, resolved)]
  const bridge = (x: number, z: number) =>
    iso.solid({ x, z, hx: 0.5, hz: 0.6, y: slab, h: tall, r: 0.02, material: "brass" })
  const [ax, az] = wells.Assigned
  const well = (name: Leaf): readonly [Flat, Flat, number] => [wells[name], wells[name], 0.58]
  const coin = { x: detent, z: rail, hx: 0.47, hz: 0.47, r: 0.47 }
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 0 782 486", "aria-hidden": "true", "data-leaf": leaf })
    .children(
      iso.defs,
      defs,
      ...iso.shadow(base),
      ...iso.solid({ ...base, h: slab }),
      ...[-2.95, 2.95].flatMap((z) => iso.screw([base.x + base.hx - 0.45, slab, z])),
      iso.engrave("Ticket", [base.x - base.hx + 0.45, 0.17, base.hz], 0.66),
      ...tile(paused, "Paused"),
      ...field([-9.3, slab, 1.3], { name: "ticketId", value: reading.ticketId, hx: 1.2 }),
      ...bridge(leave, rail),
      ...tile(working, "Working"),
      ...bridge(finish, lane),
      ...tile(resolved, "Resolved"),
      ...Object.entries({ Unassigned: unassigned, Assigned: assigned }).map(([name, reach]) =>
        iso.score(reach, top, "cc-score").attr("data-on", leaf === name ? "" : undefined),
      ),
      iso.dovetail([leave, top, rail]),
      iso.dovetail([finish, top, lane]),
      ...iso.groove("track", top, 0.38, [
        [wells.Paused, [ax, rail]],
        [[wells.Unassigned[0], rail], wells.Unassigned],
        [[ax, rail], wells.Assigned],
        [wells.Unassigned, wells.Resolved],
        well("Unassigned"),
        well("Assigned"),
        well("Paused"),
      ]),
      ...iso.bowl([wells.Resolved[0], top, lane], 1),
      iso.inscribe("Unassigned", [-4.98, top, 2.36], 0.54),
      iso.inscribe("Assigned", [-1.14, top, 2.36], 0.54),
      ...field([-9.4, top, rail], {
        name: "reason",
        value: reading.reason,
        last: from?.reason,
        hx: 1.4,
        size: 0.45,
      }),
      // The bookmark sits in Working's own rail, outside both children, because Working keeps the history.
      h.g
        .class("cc-bookmark")
        .attrs({
          "data-saved": remembered ? "" : undefined,
          "data-waiting": remembered && leaf === "Paused" ? "" : undefined,
        })
        .children(
          iso.rule("cc-recall", [detent, top, rail], [ax, top, rail], [ax, top, az - 0.4]),
          iso.ring([ax, top, az], 0.4, "cc-recall"),
          glow([detent, top, rail], 1.05),
          ...iso.solid({ ...coin, y: top, h: 0.1, material: "brass" }, true),
          iso.ring([detent, top + 0.1, rail], 0.38, "cc-detent"),
          iso.inscribe("H*", [detent - 0.29, top + 0.1, rail + 0.16], 0.46, "iso-engraving cc-on-brass"),
        ),
      ...field([1.72, top, -0.55], {
        name: "assignee",
        value: reading.assignee,
        last: from?.assignee,
        hx: 1.24,
      }),
      timer([4.75, top, -0.55], "Reminder", armed),
      iso
        .ball([wells[leaf][0], top, wells[leaf][1]], ball)
        .attr("data-roll", from ? from.leaf + "-" + leaf : undefined),
    )
}

export const TicketPlate = Component.provide(
  Html.component({
    name: "MotiveTicketPlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ run: 0, reading: opening, from: null }),
    update($, message) {
      const { run, reading } = $.model
      if (message === "Reset") return { run: run + 1, reading: opening, from: null }
      if (typeof message === "string") return $.run(Send.make({ run, command: message }))
      // An answer from the run before a Reset has nothing left to say.
      if (message.run !== run || message.reading.seq === reading.seq) return $.model
      return { run, reading: message.reading, from: reading }
    },
    head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
    view(h, model) {
      const { reading } = model
      const chip = (label: Command | "Reset", accepted: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({ type: "button", "data-command": label, "aria-disabled": accepted ? undefined : "true" })
          .on("click", () => (accepted ? label : undefined))
          .children(label)
      return h.div
        .class("cc-ticket")
        .attrs({ "data-explorable": "ticket-plate", role: "group", "aria-label": h.props.title })
        .children(
          drawing(h, model),
          h.div.class("cc-chips").children(
            Command.literals.map((command) => chip(command, reading.accepts.includes(command))),
            reading.leaf === "Resolved" && chip("Reset", true),
          ),
          h.p
            .class("cc-readout")
            .attr("role", "status")
            .children(
              h.span.children("#" + reading.seq + " · " + reading.path),
              h.span.children(
                h.span("banner "),
                reading.banner
                  ? `Some({ id: "${reading.banner.id}", who: "${reading.banner.who}" })`
                  : "None",
              ),
            ),
        )
    },
  }),
  desk,
  { local: true },
)
