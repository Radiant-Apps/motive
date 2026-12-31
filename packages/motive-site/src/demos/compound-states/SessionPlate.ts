import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, type Flat, type Footprint, isometric } from "../../components/isometric.js"
import { parts } from "./kit.js"
import { accepts, Command, firstLease, input, lease, type Leaf, opening, read, Reading } from "./reading.js"
import { SessionChart } from "./session.js"
import { plateStyles } from "./styles.js"

class Send extends Job.Service<Send>()("@radiantops/motive-site/SessionPlateSend", {
  args: { command: Command, leaseId: Schema.String },
  mode: "queue",
  success: Reading,
}) {}

/** One Session on the page's own memory engine. The first command starts it. */
const desk = Layer.unwrap(
  Effect.gen(function* () {
    const session = (yield* SessionChart.client)(Statechart.id(input.sessionId))
    return Send.toLayer(({ command, leaseId }) => {
      const commands = {
        Subscribe: session.send.Subscribe({ topic: "events" }),
        Drain: session.send.Drain({ pending: 4 }),
        Reset: session.send.Reset(),
        Disconnect: session.send.Disconnect({ reason: "idle" }),
        Reconnect: session.send.Reconnect({ leaseId }),
      }
      return session
        .start(input)
        .pipe(
          Effect.andThen(commands[command]),
          Effect.andThen(session.snapshot),
          Effect.map(read),
          Effect.orDie,
        )
    })
  }),
).pipe(
  Layer.provide(
    SessionChart.toLayer({ timers: { Heartbeat: () => "30 seconds" } }).pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
    ),
  ),
  Layer.orDie,
)

type Tile = Required<Footprint>
const slab = 0.8
const tall = 0.8
const top = slab + tall
const ball = 0.4
const sheet = { scale: 38, x: 406, y: 262 }

/** Session's own tray. Online and Offline stand on it, joined by one bridge. */
const base: Tile = { x: -0.55, z: 0.025, hx: 9.25, hz: 4.625, r: 0.42 }
const online: Tile = { x: -2.55, z: 0, hx: 6.75, hz: 4.1, r: 0.36 }
const offline: Tile = { x: 6.7, z: -0.75, hx: 1.5, hz: 2.1, r: 0.34 }
/** Channel and Draining are scored to one depth, because they are siblings. Channel's children sit within it. */
const channel: Tile = { x: -4.8, z: 1.3, hx: 4.2, hz: 2.45, r: 0.28 }
const draining: Tile = { x: 1.85, z: 1.3, hx: 2.1, hz: 2.45, r: 0.28 }
const standby: Tile = { x: -7.25, z: 0.97, hx: 1.5, hz: 1.93, r: 0.2 }
const streaming: Tile = { x: -3.1, z: 0.97, hx: 2.3, hz: 1.93, r: 0.2 }

/** Every way out of a child, and the way back in, runs on Online's own rail behind its children. */
const rail = -1.75
const lane = 1.6
const wells: Readonly<Record<Leaf, Flat>> = {
  Standby: [-7.25, lane],
  Streaming: [-4.55, lane],
  Draining: [0.6, lane],
  Offline: [offline.x, rail],
}
const stem = (leaf: Leaf): Flat => [wells[leaf][0], rail]

type Line = readonly Flat[]
const line = (from: Leaf, to: Leaf): Line =>
  from === "Offline" || to === "Offline" || from === "Draining"
    ? [wells[from], stem(from), stem(to), wells[to]]
    : [wells[from], wells[to]]

/** The marble gathers speed out of one well and settles into the next, and stays in the groove all the way. */
const place = camera(sheet)
const wait = 130
const rolls = (
  [
    ["Standby", "Streaming"],
    ["Streaming", "Standby"],
    ["Streaming", "Draining"],
    ["Draining", "Standby"],
    ["Standby", "Offline"],
    ["Streaming", "Offline"],
    ["Draining", "Offline"],
    ["Offline", "Standby"],
  ] as const
).map(([from, to]) => {
  const spots: Array<{ readonly at: Flat; readonly run: number }> = []
  let length = 0
  let last: Flat | undefined
  for (const at of line(from, to)) {
    if (last) {
      const [x, z] = last
      const [dx, dz] = [at[0] - x, at[1] - z]
      const leg = Math.hypot(dx, dz)
      if (leg === 0) continue
      const pieces = Math.max(2, Math.round(leg / 0.9))
      for (let piece = 1; piece <= pieces; piece++)
        spots.push({
          at: [x + (dx * piece) / pieces, z + (dz * piece) / pieces],
          run: length + (leg * piece) / pieces,
        })
      length += leg
    } else spots.push({ at, run: 0 })
    last = at
  }
  const frames = spots.map(({ at: [x, z], run }) => {
    // The inverse of a smooth start and stop, so that equal steps along the groove get their own times.
    const time = 0.5 - Math.sin(Math.asin(1 - (2 * run) / length) / 3)
    const [px, py] = place([x, top + ball * 0.5, z])
    return `${(time * 100).toFixed(1)}% { transform: translate(${px.toFixed(1)}px, ${py.toFixed(1)}px); }`
  })
  const name = "cs-roll-" + from + "-" + to
  const time = Math.round(300 + length * 52)
  return `@keyframes ${name} { ${frames.join(" ")} }
@scope ([data-explorable="session-plate"]) {
  .iso[data-roll="${from}-${to}"] { --cs-land: ${Math.round(wait + time * 0.86)}ms; }
  .iso[data-roll="${from}-${to}"] .iso-ball { animation: ${name} ${time}ms linear ${wait}ms backwards; }
}`
})

/** `from` is the Snapshot before this one, for the marble and the blocks that are on their way out. */
const Model = Schema.Struct({
  reading: Reading,
  from: Schema.NullOr(Reading),
  /** The number on the last lease that Online held. */
  lease: Schema.Int,
})
type Model = typeof Model.Type
const Message = Schema.Union([Command, Reading])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, { reading, from }: Model) {
  const iso = isometric(h, { ...sheet, id: h.id("iso") })
  const { defs, field, timer } = parts(h, iso, h.id("iso"))
  const { leaf } = reading
  const tile = (at: Tile, name: string) => [
    ...iso.shadow({ ...at, hx: at.hx + 0.1, hz: at.hz + 0.1 }, slab),
    ...iso.solid({ ...at, y: slab, h: tall }),
    iso.engrave(name, [at.x - at.hx + 0.4, slab + 0.18, at.z + at.hz], 0.66),
  ]
  const score = (at: Tile, on: boolean, name = "cs-score") =>
    iso.score(at, top, name).attr("data-on", on ? "" : undefined)
  const word = (name: string, { x, z, hx, hz }: Tile, size: number) =>
    iso.inscribe(name, [x - hx + 0.2, top, z + hz - 0.2], size)
  const well = (name: Leaf): readonly [Flat, Flat, number] => [wells[name], wells[name], 0.58]
  const crossing = (online.x + online.hx + offline.x - offline.hx) / 2
  return h.svg
    .class("iso")
    .attrs({
      viewBox: "0 0 782 476",
      "aria-hidden": "true",
      "data-leaf": leaf,
      "data-roll": from ? from.leaf + "-" + leaf : undefined,
    })
    .children(
      iso.defs,
      defs,
      ...iso.shadow(base),
      ...iso.solid({ ...base, h: slab }),
      ...[-1, 1].flatMap((side) =>
        iso.screw([base.x + base.hx - 0.42, slab, base.z + side * (base.hz - 0.42)]),
      ),
      iso.engrave("Session", [base.x - base.hx + 0.45, 0.17, base.z + base.hz], 0.66),
      ...tile(online, "Online"),
      ...iso.solid({
        x: crossing,
        z: rail,
        hx: 0.55,
        hz: 0.6,
        y: slab,
        h: tall,
        r: 0.02,
        material: "brass",
      }),
      ...tile(offline, "Offline"),
      score(channel, leaf === "Standby" || leaf === "Streaming", "cs-score cs-outer"),
      score(standby, leaf === "Standby"),
      score(streaming, leaf === "Streaming"),
      score(draining, leaf === "Draining"),
      iso.dovetail([crossing, top, rail]),
      ...iso.groove("track", top, 0.36, [
        [stem("Standby"), wells.Offline],
        [stem("Standby"), wells.Standby],
        [stem("Streaming"), wells.Streaming],
        [stem("Draining"), wells.Draining],
        [wells.Standby, wells.Draining],
        well("Standby"),
        well("Streaming"),
        well("Draining"),
        well("Offline"),
      ]),
      word("Standby", standby, 0.54),
      word("Streaming", streaming, 0.54),
      word("Channel", channel, 0.54),
      word("Draining", draining, 0.54),
      ...field([-5.5, top, -3.12], {
        name: "leaseId",
        value: reading.online?.lease ?? null,
        last: from?.online?.lease,
        hx: 1.3,
      }),
      timer([-1.75, top, -3.12], "Heartbeat", reading.armed),
      ...field([-2.4, top, -0.1], {
        name: "topic",
        value: reading.topic,
        last: from?.topic,
        hx: 1.4,
        size: 0.47,
      }),
      ...field([2.55, top, -0.1], {
        name: "pending",
        value: reading.pending,
        last: from?.pending,
        hx: 1.22,
      }),
      ...field([offline.x, top, 0.35], {
        name: "reason",
        value: reading.reason,
        last: from?.reason,
        hx: 1.18,
      }),
      ...field([6.75, slab, 2.95], { name: "sessionId", value: reading.sessionId, hx: 1.36, size: 0.5 }),
      iso.ball([wells[leaf][0], top, wells[leaf][1]], ball),
    )
}

export const SessionPlate = Component.provide(
  Html.component({
    name: "MotiveSessionPlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ reading: opening, from: null, lease: firstLease }),
    update($, message) {
      const { model } = $
      if (typeof message === "string")
        return $.run(Send.make({ command: message, leaseId: lease(model.lease + 1) }))
      // A second click on a command that has already moved the marble is refused, and commits nothing.
      if (message.leaf === model.reading.leaf) return model
      return {
        reading: message,
        from: model.reading,
        lease: model.reading.leaf === "Offline" ? model.lease + 1 : model.lease,
      }
    },
    head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
    view(h, model) {
      const { reading } = model
      const open = accepts[reading.leaf]
      return h.div
        .class("cs-session")
        .attrs({ "data-explorable": "session-plate", role: "group", "aria-label": h.props.title })
        .children(
          drawing(h, model),
          h.div.class("cs-chips").children(
            Command.literals.map((command) =>
              h.button
                .key(command)
                .class("ms-chip")
                .attrs({
                  type: "button",
                  "data-command": command,
                  "aria-disabled": open.includes(command) ? undefined : "true",
                })
                .on("click", () => (open.includes(command) ? command : undefined))
                .children(command),
            ),
          ),
          h.p
            .class("cs-readout")
            .attr("role", "status")
            .children(
              h.span.children("#" + reading.seq + " · " + reading.path),
              h.span.children(
                h.span("online "),
                reading.online
                  ? `Some({ lease: "${reading.online.lease}", child: "${reading.online.child}" })`
                  : "None",
              ),
            ),
        )
    },
  }),
  desk,
  { local: true },
)
