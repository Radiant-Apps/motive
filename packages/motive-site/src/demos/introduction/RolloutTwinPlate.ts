import { Effect, Layer, Schema, ScopedRef } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Shapes } from "../../components/isometric.js"
import { parts } from "./kit.js"
import { connect, read, Reading } from "./reading.js"
import { plateStyles } from "./styles.js"

const Command = Schema.Literals(["web: 50%", "web: Promote", "api: 25%", "api: Halt", "Reset"])
type Command = typeof Command.Type
const Pair = Schema.Struct({ web: Reading, api: Reading })

/** Both instances on one new engine, each after its own `start`. */
const launch = Effect.gen(function* () {
  const { web, api } = yield* connect
  yield* web.start({ version: "2.4.0" })
  yield* api.start({ version: "1.9.2" })
  const reading = Effect.all({ web: Effect.map(web.snapshot, read), api: Effect.map(api.snapshot, read) })
  return { web, api, reading }
})
/** The first two Snapshots, for a page whose own engine has not been asked for anything yet. */
const opening = Effect.scoped(Effect.flatMap(launch, ({ reading }) => reading))

class Send extends Job.Service<Send>()("@radiantops/motive-site/RolloutTwinSend", {
  args: { command: Command },
  mode: "queue",
  success: Pair,
}) {}

const desk = Layer.unwrap(
  Effect.gen(function* () {
    const runs = yield* ScopedRef.fromAcquire(launch)
    return Send.toLayer(({ command }) =>
      Effect.gen(function* () {
        // The same two ids start again, on a new engine.
        if (command === "Reset") yield* ScopedRef.set(runs, launch)
        const { web, api, reading } = yield* ScopedRef.get(runs)
        if (command === "web: 50%") yield* web.send.SetTraffic({ percent: 50 })
        if (command === "web: Promote") yield* web.send.Promote()
        if (command === "api: 25%") yield* api.send.SetTraffic({ percent: 25 })
        if (command === "api: Halt") yield* api.send.Halt({ reason: "5xx spike" })
        return yield* reading
      }).pipe(Effect.orDie),
    )
  }),
).pipe(Layer.orDie)

const sheet = { scale: 43, x: 349, y: 292 }
const top = 1
const floor = 0.55
/** How far the active pad stands above the other two. */
const lift = 0.28
const flush = 1.06
const deck = { z: 0.42, hx: 7.85, hz: 3.63, r: 0.42 }
const bay = { hx: 3.5, hz: 2.71, r: 0.34 }
/** The three states, laid out alike in the definition and in every instance of it. */
const plan = {
  Active: { x: 0, z: -1.31, hx: 3.28, hz: 1.18, r: 0.24 },
  Promoted: { x: -1.86, z: 1.29, hx: 1.42, hz: 1.2, r: 0.24 },
  Halted: { x: 1.53, z: 1.29, hx: 1.75, hz: 1.2, r: 0.24 },
}
/** It hangs over both bays, so a line from each end of it lands on the rim of one. */
const definition = { x: 2.6, z: -1.42, hx: 4.2, hz: 1.78, r: 0.3 }
const height = 5.1

const Model = Schema.Struct({ now: Pair, from: Schema.NullOr(Pair) })
type Model = typeof Model.Type
const Message = Schema.Union([Command, Pair])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, { now, from }: Model) {
  const id = h.id("iso")
  const iso = isometric(h, { ...sheet, id })
  const { above, field, glyph, sheet: glass } = parts(h, iso, id)

  function instance(name: "web" | "api", x: number) {
    const reading = now[name]
    const last = from?.[name]
    const recess = { ...bay, x }
    const value = (
      field: "version" | "percent" | "released" | "reason",
      print: (value: unknown) => string,
    ) => {
      const [value, before] = [reading[field], last?.[field] ?? null]
      return { value: value === null ? null : print(value), last: before === null ? null : print(before) }
    }
    const pad = (state: Reading["state"], ...on: Shapes<Message>) => {
      const at = plan[state]
      // Set back on Active, clear of what stands up in front of it.
      const front = state === "Active" ? 0.46 : 0.2
      const box = { ...at, x: x + at.x }
      return above(name + state, box, floor, [
        h.g
          .class("in-pad")
          .attrs({ "data-state": state, "data-on": reading.state === state ? "" : undefined })
          .children(
            ...iso.solid({ ...box, y: floor - lift, h: flush - floor + 2 * lift }),
            iso.inscribe(state, [box.x - box.hx + 0.28, flush + lift, box.z + box.hz - front], 0.48),
            ...on,
          ),
      ])
    }
    const high = flush + lift
    const back = plan.Active.z - 0.42
    const fore = plan.Promoted.z - 0.21
    const share = (reading.percent ?? last?.percent ?? 0) / 100
    const bar = [x - 0.9, x + 2.98] as const
    const tag = { x: x + 1.42, z: 3.4, hx: 2.04, hz: 0.4, r: 0.08 }
    return [
      ...iso.socket(name, recess, top, top - floor),
      above(name + "-bay", recess, top, [
        ...Object.values(plan).flatMap((at) => iso.shadow({ ...at, x: x + at.x }, floor)),
        pad(
          "Active",
          ...field([x - 1.5, high, back], {
            id: name + "-version",
            name: "version",
            hx: 1.5,
            ...value("version", (it) => "v" + it),
          }),
          ...field([x + 1.64, high, back], {
            id: name + "-percent",
            name: "percent",
            hx: 1.36,
            ...value("percent", (it) => it + "%"),
          }),
          iso.rule("in-track", [bar[0], high, -0.68], [bar[1], high, -0.68]),
          iso
            .rule("in-traffic", [bar[0], high, -0.68], [bar[1], high, -0.68])
            .attrs({ pathLength: "1", "stroke-dasharray": share + " 1" }),
        ),
        pad(
          "Promoted",
          ...field([x - 1.86, high, fore], {
            id: name + "-value",
            name: "value",
            hx: 1.16,
            ...value("released", (it) => "v" + it),
          }),
        ),
        pad(
          "Halted",
          ...field([x + 1.53, high, fore], {
            id: name + "-error",
            name: "error",
            hx: 1.48,
            size: 0.39,
            ...value("reason", (it) => '"' + it + '"'),
          }),
        ),
      ]),
      iso.inscribe(`id("${name}")`, [x - bay.hx + 0.1, top, 3.57], 0.48, "iso-engraving iso-flat in-code"),
      ...iso.solid({ ...tag, y: top, h: 0.08, material: "paper" }),
      h.g
        .class("in-stamp")
        .attr("data-status", reading.status)
        .children(
          ...glyph(reading.status, [tag.x - 1.66, top + 0.08, tag.z], 0.23),
          iso.inscribe(
            "#" + reading.seq + " · " + reading.status,
            [tag.x - 1.22, top + 0.08, 3.55],
            0.43,
            "iso-ink",
          ),
        ),
    ]
  }

  /** From where it clears the sheet above, down to the rim of a bay. */
  const drop = (x: number, from: number) => [
    iso.ring([x, top, -2.95], 0.14, "in-pin"),
    iso.rule("in-drop", [x, from, -2.95], [x, top, -2.95]),
  ]
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 8 696 496", "aria-hidden": "true" })
    .style({
      "--in-lift": (camera(sheet)([0, 0, 0])[1] - camera(sheet)([0, lift, 0])[1]).toFixed(1) + "px",
    })
    .children(
      iso.defs,
      ...iso.shadow(deck),
      ...iso.solid({ ...deck, h: top }),
      ...[deck.z - deck.hz + 0.25, deck.z + deck.hz - 0.25].flatMap((z) =>
        iso.screw([deck.hx - 0.25, top, z]),
      ),
      iso.engrave("StatechartEngine", [-deck.hx + 0.45, 0.24, deck.z + deck.hz], 0.7),
      ...drop(-1.23, 2.06),
      ...drop(6.47, 4.8),
      ...instance("web", -3.85),
      ...instance("api", 3.85),
      ...glass(definition, height, 0.7),
      iso.engrave(
        "RolloutChart",
        [definition.x - definition.hx + 0.36, height + 0.17, definition.z + definition.hz],
        0.56,
      ),
      ...Object.entries(plan).flatMap(([state, { x, z, hx, hz }]) => {
        const at = {
          x: definition.x + x * 1.14,
          z: definition.z + z * 0.66 + 0.02,
          hx: hx * 1.14,
          hz: hz * 0.63,
          r: 0.18,
        }
        return [
          iso.score(at, height + 0.7, "in-plan"),
          iso.inscribe(state, [at.x - at.hx + 0.3, height + 0.7, at.z + at.hz - 0.32], 0.52),
        ]
      }),
    )
}

export const RolloutTwinPlate = Component.provide(
  Html.component({
    name: "MotiveRolloutTwinPlate",
    props: Schema.Struct({ title: Schema.String }),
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
      const { web, api } = model.now
      const chip = (label: Command, open: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({ type: "button", "data-command": label, "aria-disabled": open ? undefined : "true" })
          .on("click", () => (open ? label : undefined))
          .children(label)
      return h.div
        .class("in-twin")
        .attrs({ "data-explorable": "rollout-twin", role: "group", "aria-label": h.props.title })
        .children(
          drawing(h, model),
          h.div.class("in-chips").children(
            // Traffic only goes up, so the chart would refuse the same share twice.
            chip("web: 50%", web.percent !== null && web.percent < 50),
            chip("web: Promote", web.status === "Running"),
            chip("api: 25%", api.percent !== null && api.percent < 25),
            chip("api: Halt", api.status === "Running"),
            web.seq + api.seq > 2 && chip("Reset", true),
          ),
          h.p
            .class("in-readout")
            .attr("role", "status")
            .children(
              Object.entries({ web, api }).map(([name, { seq, state }]) =>
                h.span.key(name).children(h.span(name + " "), "#" + seq + " · " + state),
              ),
            ),
        )
    },
  }),
  desk,
  { local: true },
)
