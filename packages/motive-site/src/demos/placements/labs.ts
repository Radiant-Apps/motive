import { eventName } from "@radiantops/motive/driver"
import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { ResetDomain, Switchboard, type Side } from "./models.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const sides = ["Left", "Right"] as const

function button(h: UI, command: string, label: string, enabled = true, description?: string) {
  return h.button
    .attrs({ type: "button", "data-command": command, "aria-label": description })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function path(h: UI, value: string) {
  return h.code.children(value.split(".").flatMap((part, i) => (i ? [".", h.wbr, part] : [part])))
}

function generation(h: UI, timer: NonNullable<ReturnType<Switchboard["read"]>["timer"]>) {
  return h.code
    .attr("title", timer.ref)
    .children([timer.revision, timer.microstep, timer.ordinal].join("."))
}

function indicator(h: UI, run: Switchboard, side: Side) {
  const lane = run.read(side)
  const { timer, original } = lane
  const changed = run.changed.includes(side)
  const name = side + ".Waiting.timers.Reminder"
  return h.div
    .class("rp-lane")
    .attrs({ "data-side": side, "data-changed": changed ? "" : undefined })
    .children(
      h.strong.children(path(h, lane.path)),
      h.div.class("rp-pair").children(h.code("count: " + lane.count), changed && h.b("Changed")),
      h.div
        .class("rp-mount")
        .children(
          path(h, name),
          h.span("Mount #" + lane.mount),
          h.strong(timer ? "Armed · due " + (timer.deadline! / 1000).toFixed(1) + " s" : "Inactive"),
          h.div.children("Ref ", timer ? generation(h, timer) : "none"),
          h.div.class("rp-origin").children("Original ", generation(h, original)),
        ),
      button(h, "fire-" + side.toLowerCase(), "Fire " + side, true, "Fire " + name),
    )
}

class Board extends Schema.Class<Board, { readonly brand: unique symbol }>("PlacementBoard")({}) {
  run = new Switchboard()
}

const Dashboard = Html.component({
  name: "PlacementDashboard",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Board, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Board(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.run.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run } }): View.Content<string> {
    const { snapshot } = run.sim
    const scope =
      run.changed.length === 2
        ? "Both sides changed"
        : run.changed.length
          ? run.changed[0] + " only"
          : run.expression === undefined
            ? "Both timers armed"
            : "No commit · still #" + snapshot.seq
    return h.section
      .class("rp-lab")
      .attrs({
        "data-explorable": "placement-switchboard",
        "aria-label": "Route a ping or fire a reminder",
      })
      .children(
        h.div
          .class("rp-bar")
          .children(
            h.strong("Dashboard"),
            h.span("Parallel"),
            h.code("#" + snapshot.seq),
            h.code(run.seconds + " s"),
            button(h, "reset", "Reset"),
          ),
        h.div.class("rp-actions rp-events").children(
          snapshot.program.chart.accepts
            .map(eventName)
            .map((address) => button(h, address.split("/")[0]!.toLowerCase(), "Send " + address)),
          button(h, "bare-ping", "Probe bare Ping"),
        ),
        h.div.class("rp-columns").children(sides.map((side) => indicator(h, run, side))),
        h.div
          .class("rp-actions")
          .children(
            button(h, "bare-timer", "Probe bare Reminder"),
            button(h, "replay", "Replay original Left ref"),
            button(h, "advance", "Advance 5 s"),
          ),
        h.div
          .class("rp-receipt")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.div.class("rp-pair").children(h.strong(run.outcome), h.span(scope)),
            path(h, run.expression ?? "Effect.runSync(simulation)"),
            run.detail && path(h, run.detail),
          ),
        h.details.class("rp-refs").children(
          h.summary("Full timer refs"),
          sides.map((side) => {
            const { timer, original } = run.read(side)
            return h.div.children(
              h.strong(side),
              h.code(timer?.ref ?? "Inactive"),
              timer?.ref !== original.ref && [h.span("Original"), h.code(original.ref)],
            )
          }),
        ),
      )
  },
})

class Desk extends Schema.Class<Desk, { readonly brand: unique symbol }>("PlacementDesk")({}) {
  run = new ResetDomain()
}

const Reviewing = Html.component({
  name: "PlacementResetDomain",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Desk, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Desk(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.run.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run } }): View.Content<string> {
    const { address, rule, source, domain, exits, entries, crossed } = run.transition
    const right = run.read("Right")
    return h.section
      .class("rp-lab")
      .attrs({
        "data-explorable": "placement-domain",
        "aria-label": "Compare reset rules inside Reviewing",
      })
      .children(
        h.div
          .class("rp-bar")
          .children(h.strong("Desk › Reviewing"), h.span("Parallel"), h.code("#" + run.sim.snapshot.seq)),
        h.div.class("rp-columns").children(
          sides.map((side) => {
            const { path: active, timer } = run.read(side)
            const entered = entries.includes(active)
            return h.div
              .class("rp-lane")
              .attrs({ "data-side": side, "data-changed": entered ? "" : undefined })
              .children(
                h.strong.children(path(h, active)),
                h.b(
                  side === "Right" && crossed
                    ? "Sibling reset"
                    : !entered
                      ? "Preserved"
                      : exits.includes(active)
                        ? "Re-entered"
                        : "Entered",
                ),
                timer && h.div.children("Reminder ref ", generation(h, timer)),
              )
          }),
        ),
        h.div
          .class("rp-actions rp-rules")
          .children(
            button(h, "reset-leaf", "Left/Reset"),
            button(h, "reopen", "Left/Reopen"),
            button(h, "reset-root", "Left/ResetFromRoot"),
            button(h, "approve", "Approve Right", !!right.timer),
            button(h, "restore", "Reset to Right Approved"),
          ),
        h.div
          .class("rp-receipt")
          .attrs({ role: "status", "aria-atomic": "true", "data-crossed": crossed ? "" : undefined })
          .children(
            h.div.class("rp-pair").children(h.code(address), h.strong("Transition domain · " + domain)),
            h.div.children("Selected rule on ", path(h, source)),
            h.code(rule),
            crossed && h.b("Reviewing is parallel. The nearest enclosing compound is Desk."),
            h.div.class("rp-trace").children(
              (
                [
                  ["Exited", exits],
                  ["Entered", entries],
                ] as const
              ).map(([heading, paths]) =>
                h.div.children(
                  h.strong(heading),
                  paths.map((value) =>
                    h.div
                      .attr("data-sibling", crossed && value.includes(".Right") ? "" : undefined)
                      .children(path(h, value)),
                  ),
                ),
              ),
            ),
          ),
      )
  },
})

export const switchboardLab: Explorable = {
  _tag: "Explorable",
  title: "Route a ping or fire a reminder",
  outcome:
    "Left/Ping restarts the left reminder. Global/Ping increments both counters in one step and leaves the timers alone.",
  render: (h, key) => Dashboard(h, { key, props: {} }),
}
export const resetDomainLab: Explorable = {
  _tag: "Explorable",
  title: "Compare reset rules inside Reviewing",
  outcome: "Left/Reopen exits Reviewing.Right.Approved. Left/Reset and Left/ResetFromRoot preserve it.",
  render: (h, key) => Reviewing(h, { key, props: {} }),
}
