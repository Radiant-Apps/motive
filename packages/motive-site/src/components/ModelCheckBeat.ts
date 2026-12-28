import { Effect, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { SiteRoute } from "../contracts.js"
import { exploreOrder, Findings } from "../data/orderGraph.js"
import { afterPaint } from "./afterPaint.js"
import type { SiteView } from "./Html.js"
import { isometric, type Flat, type Spot } from "./isometric.js"

/** Nothing asked yet, then the broken order, then the order with its refund. */
const Phase = Schema.Literals(["Ready", "Checking", "Stuck", "Passed"])
type Phase = typeof Phase.Type
const Model = Schema.Struct({
  phase: Phase,
  refund: Schema.Boolean,
  findings: Schema.NullOr(Findings),
})
type Model = typeof Model.Type
const Message = Schema.Union([Schema.Literals(["Check", "Reset"]), Findings])
type Message = typeof Message.Type

class Explore extends Command.Service<Explore>()("@radiantops/motive-site/ExploreOrder", {
  args: { refund: Schema.Boolean },
  mode: "switch",
  success: Findings,
}) {}
// The button answers first. The checker runs once that has been painted. The refund also gets time to slide in.
const explore = Explore.toLayer(({ refund }) =>
  Effect.promise(afterPaint).pipe(
    Effect.andThen(refund ? Effect.sleep(300) : Effect.void),
    Effect.andThen(Effect.sync(() => exploreOrder(refund))),
  ),
)

const top = 0.95
const plate = { x: 0, z: -0.5, hx: 4.35, hz: 7.75, r: 0.42 }
/** Payment runs down the plate and stock runs across it. Every state is where the two meet. */
const row = { Cancelled: -3.05, Charging: -0.35, Paid: 2.5 }
const column = { Reserved: 5.2, Reserving: 0, SoldOut: -5.2 }
const at = (payment: keyof typeof row, stock: keyof typeof column): Flat => [row[payment], column[stock]]

/** The seven wells. */
export const wells: Readonly<Record<string, Flat>> = {
  "Charging+Reserving": at("Charging", "Reserving"),
  "Charging+Reserved": at("Charging", "Reserved"),
  "Charging+SoldOut": at("Charging", "SoldOut"),
  "Paid+Reserving": at("Paid", "Reserving"),
  "Paid+SoldOut": at("Paid", "SoldOut"),
  Shipped: at("Paid", "Reserved"),
  Cancelled: at("Cancelled", "Reserving"),
}
const start = wells["Charging+Reserving"]!
const deadEnd = wells["Paid+SoldOut"]!
/** The ten transitions. A declined card drains straight back into the trough. */
export const channels: Readonly<Record<string, readonly [Flat, Flat]>> = Object.fromEntries(
  (
    [
      ["Charging+Reserving", "Paid+Reserving"],
      ["Charging+Reserving", "Charging+Reserved"],
      ["Charging+Reserving", "Charging+SoldOut"],
      ["Charging+Reserved", "Shipped"],
      ["Charging+SoldOut", "Paid+SoldOut"],
      ["Paid+Reserving", "Shipped"],
      ["Paid+Reserving", "Paid+SoldOut"],
      ["Charging+Reserving", "Cancelled"],
      ["Charging+Reserved", "Cancelled"],
      ["Charging+SoldOut", "Cancelled"],
    ] as const
  ).map(([from, to]) => {
    const [x, z] = wells[from]!
    return [from + ">" + to, [[x, z], to === "Cancelled" ? [row.Cancelled, z] : wells[to]!]] as const
  }),
)
const bend = column.SoldOut - 1.9
/** The refund leaves the dead end, turns behind the plate's last column, and meets the trough. */
const drain: readonly Flat[] = [
  deadEnd,
  [deadEnd[0], bend],
  [row.Cancelled, bend],
  [row.Cancelled, column.SoldOut],
]
const trough: readonly [Flat, Flat, number] = [
  [row.Cancelled, column.Reserved],
  [row.Cancelled, column.SoldOut],
  0.52,
]
const half = 0.3
const well = 0.72
/** Refunding is cut into the plate where the dead end was. */
const cut = (id: string) => (id === "Refunding" ? "Paid+SoldOut" : id)

const viewBox = "0 0 900 600"
const sheet = { scale: 51, x: 405, y: 292 }

/** Everything that holds still. It is painted once, so nothing that moves redraws its shadow. */
function base(h: SiteView<Message>) {
  const iso = isometric(h, { ...sheet, id: h.id("iso") })
  const flat = "iso-engraving iso-flat"
  const name = (text: string, x: number) => iso.engrave(text, [x, 0.28, plate.z + plate.hz], 0.5)
  const stock = (text: string, z: number) => iso.inscribe(text, [plate.hx - 0.36, top, z], 0.5, flat, "z")
  return h.svg
    .class("iso")
    .attrs({ viewBox, "aria-hidden": "true" })
    .children(
      iso.defs,
      ...iso.shadow({ ...plate, hx: plate.hx + 0.1, hz: plate.hz + 0.1 }, -0.06),
      ...iso.solid({ ...plate, h: top }),
      ...[-1, 1].flatMap((side) =>
        [-3.95, 3.95].flatMap((x) => iso.screw([x, top, plate.z + side * (plate.hz - 0.4)])),
      ),
      ...iso.groove("cut", top, half, [
        trough,
        ...Object.values(channels),
        ...Object.entries(wells)
          .filter(([id]) => id !== "Shipped" && id !== "Cancelled")
          .map(([, spot]): readonly [Flat, Flat, number] => [spot, spot, well]),
      ]),
      ...iso.bowl([wells.Shipped![0], top, wells.Shipped![1]], 0.95),
      name("Cancelled", -4),
      name("Charging", -1.16),
      name("Paid", 2.06),
      iso.inscribe("Shipped", [1.62, top, column.Reserved + 1.62], 0.5),
      stock("Reserved", column.Reserved + 0.4),
      stock("Reserving", column.Reserving + 1),
      stock("Sold out", column.SoldOut + 0.9),
    )
}

/** What the checker found, laid over the plate. Only opacity and transform ever change here. */
function overlay(h: SiteView<Message>, { phase, refund, findings }: Model) {
  const iso = isometric(h, { ...sheet, id: h.id("live") })
  const on = ([x, z]: Flat, y = top): Spot => [x, y, z]
  const floor = top - 0.09
  const lamp = (id: string, order: number) => {
    const stuck = !refund && id === "Paid+SoldOut"
    const spot = on(wells[cut(id)]!)
    const wide = id === "Shipped" ? 0.95 : well
    return h.g
      .key(id)
      .class("ms-check-lit")
      .attrs({ "data-found": id, "data-stuck": stuck ? "" : undefined })
      .style({ "--at": String(order) })
      .children(
        ...(id === "Cancelled"
          ? [iso.rule("ms-check-trough", on(trough[0], floor), on(trough[1], floor))]
          : [iso.ring(spot, wide, "ms-check-halo"), iso.ring(spot, wide * 1.09, "ms-check-rim")]),
      )
  }
  const run = (id: string, order: number) => {
    const line = id === "Refunding>Cancelled" ? drain : channels[id.split(">").map(cut).join(">")]!
    return h.g
      .key(id)
      .class("ms-check-lit")
      .attr("data-found", id)
      .style({ "--at": String(order) })
      .children(iso.rule("ms-check-run", ...line.map((spot) => on(spot, floor))))
  }
  const found = findings?.found ?? []
  const path =
    phase === "Stuck"
      ? findings!.path.map((id) => wells[id]!)
      : phase === "Passed"
        ? drain
        : [refund ? deadEnd : start]
  // The ball is drawn standing on the origin, so a stop is how far it is carried from there.
  const [x0, y0] = iso.place([0, top, 0])
  const stops = path.map((spot) => {
    const [x, y] = iso.place(on(spot))
    return "translate(" + (x - x0).toFixed(1) + "px," + (y - y0).toFixed(1) + "px)"
  })
  const [mouth, corner, turn, meet] = drain as readonly [Flat, Flat, Flat, Flat]
  return h.svg
    .class("iso", "ms-check-live")
    .attrs({ viewBox, "aria-hidden": "true", "data-phase": phase })
    .children(
      iso.defs,
      h.g
        .class("iso-part")
        .attr("data-in", refund ? "true" : "false")
        .children(
          ...iso.open(
            "mouths",
            top,
            [[mouth, mouth, well], trough],
            [
              iso.face(
                "ms-check-brass",
                ...(
                  [
                    [turn[0] - 0.62, turn[1] - 0.62],
                    [corner[0] + 0.62, corner[1] - 0.62],
                    [corner[0] + 0.62, mouth[1] - 0.62],
                    [corner[0] - 0.62, mouth[1] - 0.62],
                    [corner[0] - 0.62, corner[1] + 0.62],
                    [turn[0] + 0.62, turn[1] + 0.62],
                    [turn[0] + 0.62, meet[1] - 0.3],
                    [turn[0] - 0.62, meet[1] - 0.3],
                  ] as const
                ).map((spot) => on(spot)),
              ),
              ...iso.groove("refund", top, half, [
                [mouth, corner],
                [corner, turn],
                [turn, meet],
              ]),
            ],
          ),
        ),
      h.g
        .key(phase)
        .children(found.map((id, order) => (id.includes(">") ? run(id, order) : lamp(id, order)))),
      h.g
        .key("ball-" + phase)
        .class("ms-check-ball")
        .attr("data-stops", String(stops.length))
        .style({
          "--from": stops[0]!,
          "--via": stops.length > 2 ? stops[1]! : stops[0]!,
          "--then": stops.length > 3 ? stops[2]! : (stops.at(-2) ?? stops[0]!),
          transform: stops.at(-1)!,
          "--after": String(found.length),
        })
        .children(iso.ball([0, top, 0], 0.4)),
    )
}

const size = ({ states, transitions }: Findings) => states + " states · " + transitions + " transitions"

/** Every outcome has a rule, and there is still one way to lose. */
export const ModelCheckBeat = Component.provide(
  Html.component({
    name: "MotiveModelCheckBeat",
    props: Schema.Struct({}),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ phase: "Ready" as const, refund: false, findings: null }),
    update: ($, next) => {
      const { model } = $
      if (next === "Reset") return { phase: "Ready" as const, refund: false, findings: null }
      if (next === "Check") {
        const refund = model.phase === "Stuck"
        return $.set({ phase: "Checking", refund, findings: null }).run(Explore.make({ refund }))
      }
      return { ...model, phase: next.status === "Violated" ? "Stuck" : "Passed", findings: next }
    },
    view(h, model) {
      const { phase, refund, findings } = model
      const busy = phase === "Checking"
      return h.section
        .class("ms-beat", "ms-check")
        .attrs({ "aria-labelledby": h.id("title"), "data-phase": phase })
        .children(
          h.header
            .class("ms-beat-head")
            .children(
              h.h2
                .attr("id", h.id("title"))
                .children(h.span("Every outcome handled."), " ", h.span("Still stuck.")),
              h.p.children(
                "TypeScript checks each rule on its own, not how parallel activities interleave. Motive includes an opt-in model checker (",
                h.code("ModelCheck"),
                ") that explores every interleaving of the events, timers, and outcomes you supply, up to your search bound, to surface deadlocks and broken invariants before production, plus livelocks when you add a liveness property.",
              ),
            ),
          h.div.class("ms-check-figure").children(h.lazy(base), overlay(h, model)),
          h.div.class("ms-check-report").children(
            h.div
              .attr("role", "status")
              .children(
                h.p
                  .class("ms-check-count")
                  .children(
                    h.strong(
                      findings
                        ? findings.exhaustive
                          ? "Passed (exhaustive)"
                          : findings.status
                        : busy
                          ? "Checking"
                          : "Not checked yet",
                    ),
                    findings && h.span(size(findings)),
                  ),
                phase === "Stuck" && findings
                  ? [
                      h.ol.children(findings.steps.map((step) => h.li.key(step).children(h.code(step)))),
                      h.p("Nothing can happen next."),
                    ]
                  : phase === "Passed"
                    ? h.p.children(
                        "One new rule in ",
                        h.code("SoldOut"),
                        ": ",
                        h.code.children("always(Refunding)", h.wbr, ".when(Guard.active(Paid))"),
                      )
                    : h.p(
                        refund
                          ? "Trying every order again, with the refund in place."
                          : "Payment and stock run side by side. Either one can finish first, and either one can fail.",
                      ),
              ),
            h.button
              .class("ms-chip")
              .attrs({ type: "button", "aria-disabled": busy ? "true" : undefined })
              .on("click", () => (busy ? undefined : phase === "Passed" ? "Reset" : "Check"))
              .children(
                h.span.class("ms-beacon").attr("aria-hidden", "true"),
                busy
                  ? "Checking"
                  : phase === "Ready"
                    ? "Check every order"
                    : phase === "Stuck"
                      ? "Add the refund"
                      : "Take it out again",
              ),
          ),
          h.p.class("ms-beat-foot").children(
            "Explores reachable interleavings of the inputs you supply without running side-effect handlers and returns a replayable counterexample when an invariant fails. ",
            h.a
              .attr(
                "href",
                SiteRoute.DocsLesson.href({
                  params: { section: "run-and-observe", slug: "model-checking" },
                }),
              )
              .children("Read Model Checking →"),
            " ",
            h.a
              .attr("href", SiteRoute.Playground.href({ search: { example: "stuck-order" } }))
              .children("Try it in the Playground →"),
          ),
        )
    },
  }),
  explore,
)
