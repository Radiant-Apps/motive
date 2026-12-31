import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Flat, type Solid, type Spot } from "../../components/isometric.js"
import { CallChart } from "./call.js"
import { parts, roll } from "./kit.js"
import { Command, type Leaf, opening, read, Reading } from "./reading.js"
import { plateStyles } from "./styles.js"

const Run = Schema.Int
class Send extends Job.Service<Send>()("@radiantops/motive-site/CallPlateSend", {
  args: { run: Run, command: Command },
  mode: "queue",
  success: Schema.Struct({ run: Run, command: Command, refused: Schema.Boolean, reading: Reading }),
}) {}

/** Every run is a new Call on the page's own memory engine. The first command it gets starts it. */
const exchange = Layer.unwrap(
  Effect.gen(function* () {
    const connect = yield* CallChart.client
    return Send.toLayer(({ run, command }) => {
      const call = connect(Statechart.id("call-" + (run + 1)))
      return call.start().pipe(
        // A second click on HangUp can reach a call that has ended. It changes nothing, so read it again.
        Effect.andThen(
          Effect.zipWith(Effect.option(call.send[command]()), call.snapshot, (sent, snapshot) => ({
            run,
            command,
            refused: Option.exists(sent, ({ _tag }) => _tag === "Refused"),
            reading: read(snapshot),
          })),
        ),
        Effect.orDie,
      )
    })
  }),
).pipe(
  Layer.provide(CallChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))),
  Layer.orDie,
)

const sheet = { scale: 33, x: 389, y: 256 }
const place = camera(sheet)
const ball = 0.42

/** Connected is a tray, lower than its children. Both of its own edges, in and out, are its rim. */
const slab = 0.85
const tray = slab + 0.78
const top = tray + 0.34
const lane = -1.05
const exit = 1.8

const call = { hx: 12.9, hz: 3.5, r: 0.46 }
const idle: Solid = { x: -10.95, z: -0.85, hx: 1.5, hz: 1.7, y: slab, h: top - slab, r: 0.34 }
const ringing: Solid = { ...idle, x: -6.2, hx: 1.55 }
const connected: Solid = { x: 2.1, z: 0, hx: 4.85, hz: 2.95, y: slab, h: tray - slab, r: 0.4 }
const live: Solid = { x: -0.7, z: -0.85, hx: 1.7, hz: 1.75, y: tray, h: top - tray, r: 0.26 }
const muted: Solid = { ...live, x: 4.9 }
const ended: Solid = { x: 10.85, z: 1.45, hx: 1.6, hz: 1.7, y: slab, h: tray - slab, r: 0.34 }
const left = ({ x = 0, hx }: Solid) => x - hx
const right = ({ x = 0, hx }: Solid) => x + hx

const wells: Readonly<Record<Leaf, Spot>> = {
  Idle: [idle.x! + 0.25, top, lane],
  Ringing: [ringing.x!, top, lane],
  Live: [live.x!, top, lane],
  Muted: [muted.x!, top, lane],
  Ended: [ended.x!, tray, exit],
}
const at = ([x, , z]: Spot): Flat => [x, z]
/** The one way out runs past both children, on the tray's own floor. */
const outlet: readonly [Flat, Flat] = [
  [wells.Live[0], exit],
  [wells.Ended[0], exit],
]

const rest = ([x, y, z]: Spot): Spot => [x, y + ball * 0.5, z]
const rolls = (
  [
    ["Idle", "Ringing"],
    ["Ringing", "Live"],
    ["Live", "Muted"],
    ["Muted", "Live"],
    ["Live", "Ended"],
    ["Muted", "Ended"],
  ] as const
).map(([from, to]) => {
  const [a, b] = [wells[from], wells[to]]
  const leaves = to === "Ended"
  // The marble leaves a child over its front edge and drops to the tray, and the tray lets it out.
  const stops: readonly Spot[] = leaves
    ? [a, [a[0], top + 0.55, (lane + exit) / 2 + 0.2], [a[0], tray, exit], b]
    : [a, b]
  const { css, ms } = roll("gs-roll-" + from + "-" + to, place, stops.map(rest), new Set(leaves ? [0] : []))
  return `${css}
@scope ([data-explorable="call-plate"]) {
  .iso-ball[data-roll="${from}-${to}"] { animation: gs-roll-${from}-${to} ${ms}ms backwards; }
}`
})

const Refusal = Schema.Struct({ command: Command, again: Schema.Boolean })
/** `from` is where the marble was, and `refused` is the last command if the call turned it down. */
const Model = Schema.Struct({
  run: Run,
  reading: Reading,
  from: Schema.NullOr(Reading.fields.leaf),
  refused: Schema.NullOr(Refusal),
})
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset"), Send.success])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, { reading, from }: Model) {
  const iso = isometric(h, { ...sheet, id: h.id("iso") })
  const { block, edge, plank, label, terminal, first } = parts(h, iso)
  const { leaf } = reading
  const inside = leaf === "Live" || leaf === "Muted"
  const state = (name: Leaf, body: Solid) => [
    ...block(body),
    edge(name, body, body.y! + body.h, leaf === name),
  ]
  const name = (text: string, { x = 0, z = 0, hx, hz, y = 0 }: Solid, size = 0.66) =>
    iso.engrave(text, [x - hx + 0.4, y + 0.2, z + hz], size)
  const link = (from: number, to: number) => plank({ from, to, z: lane + 0.03, hz: 1.18, y: top })
  const trace = (command: string, fired: boolean, ...spots: readonly Spot[]) =>
    iso
      .rule("gs-trace", ...spots)
      .attrs({ "data-event": command, "data-fired": fired ? "" : undefined, pathLength: "1" })
  const well = (spot: Spot): readonly [Flat, Flat, number] => [at(spot), at(spot), 0.58]
  const word = (text: string, a: number, b: number, z: number, y = top) =>
    label(text, [(a + b) / 2, y, z], 0.55)
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 0 778 484", "aria-hidden": "true", "data-leaf": leaf })
    .children(
      iso.defs,
      ...block({ ...call, h: slab }),
      edge("Call", call, slab, true),
      ...[-1, 1].flatMap((side) => iso.screw([side * (call.hx - 0.42), slab, side * -(call.hz - 0.42)])),
      iso.engrave("Call", [-call.hx + 0.5, 0.2, call.hz], 0.66),
      ...state("Idle", idle),
      name("Idle", idle),
      ...link(right(idle), left(ringing)),
      ...state("Ringing", ringing),
      name("Ringing", ringing),
      ...block(connected),
      edge("Connected", connected, tray, inside),
      name("Connected", connected),
      ...link(right(ringing), left(live)),
      ...state("Live", live),
      ...link(right(live), left(muted)),
      ...state("Muted", muted),
      ...plank({ from: right(connected), to: left(ended), z: exit + 0.2, hz: 0.88, y: tray }),
      ...state("Ended", ended),
      name("Ended", ended),
      ...iso.groove("lane", top, 0.36, [
        [at(wells.Idle), at(wells.Muted)],
        ...[wells.Idle, wells.Ringing, wells.Live, wells.Muted].map(well),
      ]),
      ...iso.groove("exit", tray, 0.36, [outlet]),
      ...terminal(wells.Ended, 0.8),
      word("Dial", right(idle), left(ringing), 0),
      word("Answer", right(ringing), left(live), 0),
      word("Mute", right(live), left(muted), 0),
      word("Unmute", right(live), left(muted), lane - 0.6),
      word("HangUp", right(connected), left(ended), exit + 0.9, tray),
      first([left(idle) + 0.32, top, lane]),
      first([left(live) + 0.35, top, 0.42]),
      iso.inscribe("Live", [left(live) + 1.2, top, 0.62], 0.6),
      iso.inscribe("Muted", [left(muted) + 0.4, top, 0.62], 0.6),
      trace("Dial", from === "Idle", wells.Idle, wells.Ringing),
      trace("Answer", from === "Ringing", wells.Ringing, wells.Live),
      trace("Mute", from === "Live" && leaf === "Muted", wells.Live, wells.Muted),
      trace("Unmute", from === "Muted" && leaf === "Live", wells.Muted, wells.Live),
      trace("HangUp", leaf === "Ended", [right(connected), tray, exit], wells.Ended),
      iso.ball(wells[leaf], ball).attr("data-roll", from ? from + "-" + leaf : undefined),
    )
}

export const CallPlate = Component.provide(
  Html.component({
    name: "MotiveCallPlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ run: 0, reading: opening, from: null, refused: null }),
    update($, message) {
      const { run, reading, refused } = $.model
      if (message === "Reset") return { run: run + 1, reading: opening, from: null, refused: null }
      if (typeof message === "string") return $.run(Send.make({ run, command: message }))
      // An answer from the call before a Reset has nothing left to say.
      if (message.run !== run) return $.model
      if (message.refused)
        return { ...$.model, refused: { command: message.command, again: !refused?.again } }
      if (message.reading.seq === reading.seq) return $.model
      return { run, reading: message.reading, from: reading.leaf, refused: null }
    },
    head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
    view(h, model) {
      const { reading, refused } = model
      const ended = reading.status !== "Running"
      const chip = (label: Command | "Reset", enabled: boolean, accepted: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({
            type: "button",
            "data-command": label,
            "data-accepted": accepted ? "" : undefined,
            "data-refused": refused?.command === label ? (refused.again ? "again" : "once") : undefined,
            "aria-disabled": enabled ? undefined : "true",
          })
          .on("click", () => (enabled ? label : undefined))
          .children(label)
      return h.div
        .class("gs-call")
        .attrs({ "data-explorable": "call-plate", role: "group", "aria-label": h.props.title })
        .children(
          drawing(h, model),
          h.div.class("gs-chips").children(
            Command.literals.map((command) => chip(command, !ended, reading.accepts.includes(command))),
            chip("Reset", reading.seq > opening.seq, ended),
          ),
          h.p
            .class("gs-readout")
            .attr("role", "status")
            .children(
              h.span.children(reading.path),
              h.span.children(refused ? refused.command + " Refused" : reading.status),
            ),
        )
    },
  }),
  exchange,
  { local: true },
)
