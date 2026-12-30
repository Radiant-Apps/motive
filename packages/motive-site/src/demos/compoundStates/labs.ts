import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { button, type Content } from "../scopedInstrument.js"
import { dispatch, enter, inspect, staged, targets, type Placement } from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const configuration = (paths: readonly string[]) =>
  "[" + paths.map((path) => JSON.stringify(path)).join(", ") + "]"
function path(h: UI, names: readonly string[]) {
  return h.div
    .class("cs-path")
    .children(
      names.map((name, i) => h.span.children(i > 0 && h.span.class("cs-arrow").children("→ "), name)),
    )
}

class Bench extends Schema.Class<Bench, { readonly brand: unique symbol }>("PlacementBench")({}) {
  calls = staged
  placement: Placement = "inside"
}

const PlacementPanel = Html.component({
  name: "PlacementBench",
  props: Schema.Struct({}),
  model: Schema.Struct({ bench: Bench, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ bench: new Bench(), revision: 0 }),
  update: ({ model: { bench, revision } }, action) => {
    if (action === "inside" || action === "beside") bench.placement = action
    else bench.calls = dispatch(bench.calls, action)
    return { bench, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { bench }) {
    const { placement, calls } = bench
    const inside = placement === "inside"
    const s = inspect(calls, placement)
    const active = s.bitrate !== undefined
    const selected = s.active[0]!
    const matched = s.restarted
      ? "on(Keepalive.Done).restart(Keepalive)"
      : "on(" + s.trigger + ", " + s.target + ")"
    return h.div
      .class("cs-lab")
      .attrs({ role: "group", "aria-label": "The Placement Bench", "data-explorable": "placement-bench" })
      .children(
        h.div.class("cs-placement").children(
          h.h3("Reconnecting"),
          h.div
            .class("cs-switch")
            .attrs({ role: "group", "aria-label": "Reconnecting placement" })
            .children(
              button(h, "inside", "Inside Connected", true, inside),
              button(h, "beside", "Beside Connected", true, !inside),
            ),
        ),
        h.div
          .class("cs-source")
          .children(
            h.code.children(
              h.strong(inside ? "Connected" : "Call"),
              ".states = States.make(() => [",
              inside ? "Live, Muted, " : "Idle, Connected, ",
              h.strong("Reconnecting"),
              "])",
            ),
          ),
        h.div.class("cs-snapshot").children(
          h.div
            .class("cs-boundary")
            .attr("data-active", String(active))
            .children(
              h.div
                .class("cs-owner")
                .children(
                  h.strong("Connected"),
                  h.span(active ? "Active" : s.cancelled ? "Exited" : "Inactive"),
                ),
              h.dl.children(
                h.div(
                  h.dt("Connected.bitrate"),
                  h.dd(s.bitrate === undefined ? "None" : s.bitrate + " kbps"),
                ),
                h.div(
                  h.dt("Keepalive"),
                  h.dd(
                    s.remaining !== undefined
                      ? "Armed · " + s.remaining + "s"
                      : s.cancelled
                        ? "Cancelled"
                        : "None",
                  ),
                ),
              ),
              active && h.div.class("cs-leaf").children(selected),
            ),
          !active && h.div.class("cs-leaf").children(selected),
        ),
        h.dl
          .class("cs-readings")
          .children(
            h.div(h.dt("configuration"), h.dd(breakIdentifier(h, configuration(s.configuration)))),
            h.div(
              h.dt.children("Query.option(", h.wbr, "Query.compound(", h.wbr, "Connected))"),
              h.dd(
                s.query
                  ? "Some({ state: { bitrate: " +
                      s.query.state.bitrate +
                      " }, substate: " +
                      s.query.substate._tag +
                      " })"
                  : "None",
              ),
            ),
          ),
        h.div.class("cs-lookup").children(h.span("Rule lookup"), path(h, s.active)),
        h.div
          .class("cs-actions")
          .attrs({ role: "group", "aria-label": "Send to both calls" })
          .children(
            ["Connect", "Mute", "Unmute", "DropNetwork", "RestoreNetwork", "HangUp"].map((name) =>
              button(h, name, name),
            ),
            button(h, "Advance", "Advance 30s"),
          ),
        h.div
          .class("cs-log")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.div
              .class("cs-result")
              .children(
                h.strong(
                  s.trigger === "DropNetwork" && s.previous === "Connect" && "Connect → ",
                  s.trigger ?? (s.advanced ? "Advance 30s" : "Idle"),
                ),
                s.trigger
                  ? h.strong.attr("data-result", s.outcome).children(s.outcome)
                  : h.span("No armed timer"),
              ),
            s.trigger &&
              h.div
                .class("cs-walk")
                .children(
                  s.walk.map((tag) =>
                    h.div.children(h.strong(tag), h.span(tag === s.owner ? matched : "no rule")),
                  ),
                ),
            s.trigger === "Mute" &&
              s.outcome === "Refused" &&
              selected === "Reconnecting" &&
              h.span("Live already exited."),
            !s.trigger && s.cancelled && h.span("Keepalive is cancelled on exit."),
            h.div
              .class("cs-after")
              .children(
                s.outcome === "Refused" ? "Stayed in " : "→ ",
                breakIdentifier(h, configuration(s.configuration)),
              ),
          ),
        h.div
          .class("cs-footer")
          .children(button(h, "Reset", "Reset to Idle"), button(h, "Jump", "Jump to DropNetwork")),
      )
  },
})

export const placementBench: Explorable = {
  _tag: "Explorable",
  title: "The Placement Bench",
  outcome: "Both versions receive every event so you can compare the same moment in each call.",
  render: (h, key) => PlacementPanel(h, { key, props: {} }),
}

const EntryPanel = Html.component({
  name: "EntryPathExplorer",
  props: Schema.Struct({}),
  model: Schema.Struct({
    connectedFirst: Schema.Boolean,
    mutedFirst: Schema.Boolean,
    initial: Schema.Literals(targets),
  }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ connectedFirst: false, mutedFirst: false, initial: "None" as const }),
  update: ({ model }, command) => {
    if (command === "Reorder") return { ...model, connectedFirst: true, initial: "None" as const }
    if (command === "idle" || command === "connected")
      return { ...model, connectedFirst: command === "connected" }
    if (command === "live" || command === "muted") return { ...model, mutedFirst: command === "muted" }
    return { ...model, initial: targets.find((t) => t === command) ?? model.initial }
  },
  view(h, { connectedFirst, mutedFirst, initial }) {
    const result = enter(connectedFirst, mutedFirst, initial)
    const node = (name: string, children?: readonly string[]): Content =>
      h.div
        .class("cs-node")
        .attr("data-entered", String(result.entries?.includes(name) ?? false))
        .children(
          h.span(name),
          children &&
            h.div
              .class("cs-branches")
              .children(
                children.map((child) => node(child, child === "Connected" ? result.connected : undefined)),
              ),
        )
    const order = (label: string, first: string, second: string, reversed: boolean) =>
      h.div
        .class("cs-order")
        .attrs({ role: "group", "aria-label": label })
        .children(
          h.strong(label),
          h.div
            .class("cs-switch")
            .children(
              button(h, first.toLowerCase(), first, true, !reversed),
              button(h, second.toLowerCase(), second, true, reversed),
            ),
        )
    return h.div
      .class("cs-lab")
      .attrs({ role: "group", "aria-label": "Entry Path Explorer", "data-explorable": "entry-path" })
      .children(
        h.h3("Entry Path Explorer"),
        h.div.class("cs-entry").children(
          h.div.class("cs-choices").children(
            order("First in Call", "Idle", "Connected", connectedFirst),
            order("First in Connected", "Live", "Muted", mutedFirst),
            h.div
              .class("cs-order")
              .attrs({ role: "group", "aria-label": "Call initial" })
              .children(
                h.strong("Call initial"),
                h.div.class("cs-switch").children(targets.map((t) => button(h, t, t, true, t === initial))),
              ),
          ),
          h.div.class("cs-tree").attr("aria-hidden", "true").children(node("Call", result.call)),
        ),
        h.div
          .class("cs-birth")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            result.error
              ? h.div
                  .class("cs-error")
                  .children(
                    h.strong(breakIdentifier(h, result.error.message, true)),
                    "Tuple order already chooses a direct child.",
                    button(h, "Reorder", "Reorder tuple instead"),
                  )
              : h.div.children(
                  path(h, result.entries),
                  h.div.class("cs-after").children(breakIdentifier(h, configuration(result.configuration))),
                ),
          ),
        h.div
          .class("cs-source")
          .children(
            h.code.children(
              "Call.states = States.make(() => ",
              h.strong("[" + result.call.join(", ") + "]"),
              initial !== "None" && h.span(", { initial: () => ", h.strong(initial), " }"),
              ")",
            ),
            h.code.children(
              "Connected.states = States.make(() => ",
              h.strong("[" + result.connected.join(", ") + "]"),
              ")",
            ),
          ),
      )
  },
})

export const entryExplorer: Explorable = {
  _tag: "Explorable",
  title: "Entry Path Explorer",
  outcome: "Compare the default entry path with an explicit target on Call.",
  render: (h, key) => EntryPanel(h, { key, props: {} }),
}
