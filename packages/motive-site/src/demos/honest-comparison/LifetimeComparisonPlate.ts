import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Footprint, Shapes, Spot } from "../../components/isometric.js"
import { input } from "../concepts/reading.js"
import { TicketChart } from "../concepts/ticket.js"
import { opening, read, Reading, sam } from "./reading.js"
import { type Bench, islands } from "./stage.js"
import { pageStyles } from "./styles.js"

const Command = Schema.Literals(["Pause", "Resume"])
class Send extends Job.Service<Send>()("@radiantops/motive-site/LifetimeComparisonSend", {
  args: { command: Command },
  mode: "queue",
  success: Reading,
}) {}

/** One Ticket on the page's own memory engine. It is started and given to Sam before its first command. */
const desk = Layer.unwrap(
  Effect.gen(function* () {
    const ticket = (yield* TicketChart.client)(Statechart.id("compared"))
    const assigned = yield* Effect.cached(ticket.start(input).pipe(Effect.andThen(ticket.send.Assign(sam))))
    const commands = { Pause: ticket.send.Pause({ reason: "waiting" }), Resume: ticket.send.Resume() }
    return Send.toLayer(({ command }) =>
      assigned.pipe(
        Effect.andThen(commands[command]),
        Effect.andThen(ticket.snapshot),
        Effect.map(read),
        Effect.orDie,
      ),
    )
  }),
).pipe(
  Layer.provide(
    TicketChart.toLayer({ timers: { Reminder: () => "1 day" } }).pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
    ),
  ),
  Layer.orDie,
)

/** `from` is the Snapshot before this one, so a state can leave with its values still on it. */
const Model = Schema.Struct({ reading: Reading, from: Schema.NullOr(Reading) })
type Model = typeof Model.Type
const Message = Schema.Union([Command, Reading])
type Message = typeof Message.Type
type Part = Shapes<Message>

/** The same ticket as one object. Every slot is there in every phase, and `hold` says what is in it. */
function sharedContext(
  h: SiteView<Message>,
  { iso }: Bench<Message>,
  floor: number,
  { reading }: Model,
): Part {
  const paused = reading.leaf === "Paused"
  const slab = { hx: 3.62, hz: 2.3 }
  const top = floor + 0.8
  const slot = (
    name: string,
    [x, z]: readonly [number, number],
    value: string,
    hold: "current" | "leftover" | "empty",
  ) => {
    const box = { x, z, hx: 1.52, hz: 0.58, r: 0.16, y: top, h: 0.6 }
    return h.g
      .class("hc-slot")
      .attrs({ "data-slot": name, "data-hold": hold })
      .children(
        ...iso.shadow(box, top),
        iso.ghost(box),
        ...iso.solid({ ...box, material: "enamel" }),
        iso.engrave(name, [x - 1.24, top + 0.17, z + box.hz], 0.48, "iso-engraving iso-on-enamel"),
        iso.inscribe(value, [x - 1.2, top + box.h, z + 0.16], 0.43, "iso-ink cc-value"),
      )
  }
  return [
    ...iso.shadow(slab, floor),
    ...iso.solid({ ...slab, y: floor, h: 0.8, r: 0.36 }),
    iso.engrave("context", [-slab.hx + 0.42, floor + 0.19, slab.hz], 0.62),
    slot("status", [-1.75, -1.3], paused ? '"paused"' : '"assigned"', "current"),
    slot(
      "assignee?",
      [1.75, -1.3],
      `"${reading.assignee ?? reading.bookmark}"`,
      paused ? "leftover" : "current",
    ),
    slot(
      "reason?",
      [-1.75, 1.12],
      paused ? `"${reading.reason}"` : "undefined",
      paused ? "current" : "empty",
    ),
    slot("timer?", [1.75, 1.12], paused ? "cleared?" : "active", paused ? "empty" : "current"),
  ]
}

function scopedTree(h: SiteView<Message>, { iso, fit }: Bench<Message>, floor: number, model: Model): Part {
  const { reading, from } = model
  const paused = reading.leaf === "Paused"
  const ticket = { hx: 5.75, hz: 2.6 }
  const deck = floor + 0.7
  const working = { x: 2.2, z: -0.05, hx: 3.2, hz: 2.15, r: 0.36 }
  const top = deck + 0.7
  /** A state's parent keeps the pocket. The state itself comes and goes, and takes what it owns with it. */
  const state = (
    name: string,
    at: Footprint,
    y: number,
    active: boolean,
    owns: (top: number) => Part,
  ): Part => {
    const { x = 0, z = 0, hx, hz } = at
    return [
      ...iso.socket(name, { ...at, hx: hx + 0.04, hz: hz + 0.04, r: 0.26 }, y, 0.24),
      iso.inscribe(name, [x - hx + 0.3, y - 0.24, z + 0.2], 0.54, "iso-engraving iso-flat cc-vacant"),
      h.g
        .class("iso-part", "hc-state")
        .attrs({ "data-state": name, "data-in": String(active) })
        .children(
          ...iso.shadow(at, y),
          ...iso.solid({ ...at, y, h: 0.52, r: 0.24 }),
          iso.engrave(name, [x - hx + 0.3, y + 0.13, z + hz], 0.46),
          ...owns(y + 0.52),
        ),
    ]
  }
  const bookmark = { x: 3.62, z: 1.25, hx: 1.38, hz: 0.52, r: 0.14 }
  const page = { x: bookmark.x + 0.46, z: bookmark.z, hx: 0.78, hz: 0.34, r: 0.06 }
  const saved: Spot = [bookmark.x, top, bookmark.z]
  return [
    ...iso.shadow(ticket, floor),
    ...iso.solid({ ...ticket, y: floor, h: 0.7, r: 0.4 }),
    iso.engrave("Ticket", [-ticket.hx + 0.45, floor + 0.15, ticket.hz], 0.6),
    ...state("Paused", { x: -3.4, z: -1.3, hx: 1.9, hz: 0.88 }, deck, paused, (y) =>
      fit.field([-3.4, y, -1.3], {
        name: "reason",
        value: reading.reason ?? from?.reason ?? "",
        hx: 1.42,
        size: 0.45,
      }),
    ),
    ...fit.field([-3.95, deck, 1.45], { name: "ticketId", value: reading.ticketId, hx: 1.2 }),
    ...iso.shadow(working, deck),
    ...iso.solid({ ...working, y: deck, h: 0.7 }),
    iso.engrave("Working", [working.x - working.hx + 0.42, deck + 0.15, working.z + working.hz], 0.6),
    iso
      .score({ ...working, hx: working.hx - 0.14, hz: working.hz - 0.14, r: 0.26 }, top, "cc-score")
      .attr("data-on", paused ? undefined : ""),
    h.g
      .class("hc-bookmark")
      .attrs({
        "data-saved": reading.bookmark !== null ? "" : undefined,
        "data-waiting": paused ? "" : undefined,
      })
      .children(
        fit.glow(saved, 1.95),
        iso.rule("cc-recall", [bookmark.x - bookmark.hx, top, 1.25], [0.6, top, 1.25], [0.6, top, 0.1]),
        ...iso.shadow(bookmark, top),
        ...iso.solid({ ...bookmark, y: top, h: 0.26, material: "brass" }),
        iso.inscribe("H*", [bookmark.x - 1.14, top + 0.26, 1.42], 0.5, "iso-engraving cc-on-brass"),
        iso.score(page, top + 0.26, "iso-cut-4"),
        h.g
          .class("hc-page")
          .children(
            iso.score(page, top + 0.26, "iso-paper-top"),
            iso.inscribe(`"${reading.bookmark ?? ""}"`, [page.x - 0.62, top + 0.26, 1.4], 0.42, "iso-ink"),
          ),
      ),
    ...state("Assigned", { x: 2.2, z: -1.02, hx: 2.86, hz: 0.9 }, top, !paused, (y) => [
      ...fit.field([0.86, y, -1.02], {
        name: "assignee",
        value: reading.assignee ?? from?.assignee ?? "",
        hx: 1.2,
      }),
      fit.timer([3.56, y, -1.02], "Reminder", reading.armed),
    ]),
  ]
}

export const LifetimeComparisonPlate = Component.provide(
  Html.component({
    name: "MotiveLifetimeComparisonPlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ reading: opening, from: null }),
    update($, message) {
      if (typeof message === "string") return $.run(Send.make({ command: message }))
      const { reading } = $.model
      return message.seq === reading.seq ? $.model : { reading: message, from: reading }
    },
    head: () => [HtmlHead.style(pageStyles)],
    view(h, model) {
      const { seq, path, accepts } = model.reading
      return h.div
        .class("cc-ticket", "hc-plate")
        .attrs({ "data-explorable": "lifetime-comparison", role: "group", "aria-label": h.props.title })
        .children(
          islands(
            h,
            [5.95, -8.4],
            [
              {
                name: "Shared context",
                hx: 3.82,
                hz: 2.5,
                thick: 0.62,
                rise: 1.5,
                draw: (bench, floor) => sharedContext(h, bench, floor, model),
              },
              {
                name: "State-scoped tree",
                hx: 5.95,
                hz: 2.8,
                thick: 0.62,
                rise: 1.5,
                draw: (bench, floor) => scopedTree(h, bench, floor, model),
              },
            ],
          ),
          h.div.class("cc-chips").children(
            Command.literals.map((command) => {
              const accepted = accepts.includes(command)
              return h.button
                .key(command)
                .class("ms-chip")
                .attrs({
                  type: "button",
                  "data-command": command,
                  "aria-disabled": accepted ? undefined : "true",
                })
                .on("click", () => (accepted ? command : undefined))
                .children(command)
            }),
          ),
          h.p
            .class("cc-readout")
            .attr("role", "status")
            .children("#" + seq + " · " + path),
        )
    },
  }),
  desk,
  { local: true },
)
