import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { CodeFrame } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  modes,
  rulesShown,
  source,
  startBench,
  startProbe,
  type Mode,
  type Variant,
  type Evidence,
} from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function lab<T>(
  id: string,
  title: string,
  outcome: string,
  start: () => T,
  dispatch: (state: T, command: string) => void,
  view: (h: UI, state: T) => View.Content<string>[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "Cursor")({}) {
    state = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      if (command === "reset") cursor.state = start()
      else dispatch(cursor.state, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "four-heartbeats" ? [HtmlHead.style(styles)] : []),
    view: (h, { cursor }) =>
      h.div
        .class("hb")
        .attrs({
          "data-explorable": id,
          role: "group",
          "aria-label": title,
        })
        .children(view(h, cursor.state)),
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, command: string, label: string, selected?: boolean, disabled = false) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": selected === undefined ? undefined : selected ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function clock(ms: number) {
  const digits = (n: number) => String(n).padStart(2, "0")
  return digits(Math.floor(ms / 60000)) + ":" + digits((ms / 1000) % 60)
}

const titles = { silent: "No listener", targetless: "Targetless", self: "Self-target", reenter: "Re-enter" }
type Focus = keyof typeof titles
const labels = { bare: "Bare", update: "+ .update(...)", restart: "+ .restart(Keepalive)" }

function column(h: UI, lane: Evidence, focus: Focus, mode: Mode) {
  const { kind, path, event, outcome, before, seq, ref, lifetime, deadline, remaining } = lane
  const id = kind === "silent" || kind === "self" || kind === "reenter" ? kind : "targetless"
  const rule = kind === "update" ? "on(Heartbeat).update(...)" : rulesShown[kind]
  const changed = lifetime === "Replaced"
  const cell = (name: string, value: View.Content<string>, highlight = false) =>
    h.div
      .attrs({ "data-field": name, "data-changed": highlight ? "true" : undefined })
      .children(h.dt(name), h.dd(value))
  return h.div
    .key(id)
    .class("hb-lane")
    .attrs({ "data-lane": id, "data-selected": focus === id ? "true" : undefined })
    .children(
      button(h, id, titles[id], id === focus),
      h.code
        .class("hb-rule")
        .children(
          kind === "silent"
            ? "Disconnected only"
            : rule.split(/(?=\.\w)/u).flatMap((part, i) => (i ? [h.wbr, part] : [part])),
        ),
      h.dl.attr("aria-label", titles[id]).children(
        cell(
          "Last event",
          h.span
            .class("hb-result")
            .attr("data-outcome", outcome)
            .children(
              event && h.small.class(event === "Heartbeat" ? "" : "hb-done").children(event),
              outcome ?? "Ready",
            ),
        ),
        cell("seq", h.span.children(event && before + " → ", String(seq))),
        cell(
          "Active child",
          h.span.children(
            h.span.class("hb-parent").children(path.split(".")[0] + "."),
            path.split(".").at(-1),
          ),
          lane.moved,
        ),
        cell("Exits", h.span.children(lane.exits.join(" → ") || "None")),
        cell("Enters", h.span.children(lane.enters.join(" → ") || "None")),
        cell("Connected entries", h.span(String(lane.entries)), lane.entered),
        mode === "update" &&
          cell(
            "heartbeats",
            h.span(lane.heartbeats === undefined ? "None" : String(lane.heartbeats)),
            kind === "update" && !!lane.heartbeats,
          ),
        cell(
          "Keepalive ref",
          h.span.class("hb-ref").children(ref && h.span(ref), h.strong(lifetime)),
          changed,
        ),
        cell(
          "Deadline",
          h.div.class("hb-timer").children(
            h.strong(deadline === undefined ? "Spent" : clock(deadline)),
            h.small(" " + remaining / 1000 + " s left"),
            h.span
              .class("hb-scale")
              .attr("aria-hidden", "true")
              .children(h.span.style({ width: remaining / 600 + "%" })),
          ),
          changed,
        ),
      ),
    )
}

export const FourHeartbeatBench = lab(
  "four-heartbeats",
  "Four heartbeats",
  "Compare refusal, targetless on(Heartbeat), self-targeting, and .reenter() on an active streaming connection.",
  () => ({
    bench: startBench(),
    mode: "bare" as Mode,
    full: false,
    focus: (typeof window !== "undefined" && window.location.hash === "#beat-1"
      ? "silent"
      : "targetless") as Focus,
  }),
  (s, command) => {
    if (command === "Heartbeat" || command === "StartStream" || command === "advance")
      s.bench.dispatch(command)
    else if (command === "bare" || command === "update" || command === "restart") {
      s.mode = command
      s.focus = "targetless"
    } else if (command === "full") s.full = !s.full
    else if (
      command === "targetless" ||
      command === "silent" ||
      command === "self" ||
      command === "reenter"
    )
      s.focus = command
  },
  (h, { bench, mode, focus, full }) => {
    const lanes = bench.read(mode)
    const selected: Variant = focus === "targetless" ? mode : focus
    const example = selected === "silent" ? "01" : "02"
    return [
      h.div
        .class("hb-controls")
        .children(
          button(h, "Heartbeat", "Send Heartbeat"),
          button(h, "advance", "Advance +20s"),
          h.strong.class("hb-now").attr("role", "status").children(clock(lanes[0]!.now)),
          lanes.some((l) => l.path === "Connected.Idle") && button(h, "StartStream", "Start stream"),
          button(h, "reset", "Reset to 00:20"),
        ),
      h.div
        .class("hb-options")
        .attrs({ role: "group", "aria-label": "Targetless rule on Connected" })
        .children(
          h.strong("Targetless rule"),
          modes.map((m) => button(h, m, labels[m], m === mode)),
        ),
      h.div
        .class("hb-grid")
        .attr("aria-live", "polite")
        .attr("data-update", mode === "update" ? "true" : undefined)
        .children(lanes.map((l) => column(h, l, focus, mode))),
      h.div
        .class("hb-inspector")
        .children(
          h.div
            .class("hb-controls")
            .children(
              h.strong(
                full
                  ? "Full ConnectionChart"
                  : titles[focus] + " · " + (selected === "silent" ? "Disconnected" : "Connected"),
              ),
              button(h, "full", full ? "Show excerpt" : "Full chart", full),
              h.a
                .attr("href", "/playground?example=targetless-on-" + example)
                .children(
                  selected === "silent" || selected === "bare"
                    ? "Open in Playground"
                    : "Open in Playground (bare rule)",
                ),
            ),
          h.figure(CodeFrame(h, { ...source(selected, full), showLabels: false })),
        ),
    ]
  },
)

export const AncestorSwallowProbe = lab(
  "ancestor-swallow",
  "Stopping ancestor lookup vs. refusing",
  "Event dispatch climbs from each active leaf up to the root and stops at the first enabled rule.",
  () => ({ probe: startProbe("none", false, true) }),
  (state, command) => {
    const { local, absorbing, fallback } = state.probe
    if (command === "Heartbeat") state.probe.send()
    else if (command === "absorb") state.probe = startProbe(local, !absorbing, fallback)
    else if (command === "fallback") state.probe = startProbe(local, absorbing, !fallback)
    else if (command === "none" || command === "bare" || command === "guarded")
      state.probe = startProbe(command, absorbing, fallback)
  },
  (h, { probe }) => {
    const { local, absorbing, fallback } = probe
    const { owner, outcome, seq, count } = probe.read()
    const won = owner === "Streaming"
    function stop(name: string, result: string) {
      return h.div
        .attr("data-winner", owner === name ? "true" : undefined)
        .children(h.strong(name), h.span(outcome ? result : "Ready"))
    }
    return [
      h.div
        .class("hb-options")
        .attrs({ role: "group", "aria-label": "Streaming rule" })
        .children(
          h.strong("Streaming"),
          button(h, "none", "None", local === "none"),
          button(h, "bare", "Bare on(Heartbeat)", local === "bare"),
          button(h, "guarded", "on(Heartbeat).when(({ state }) => state.absorbing)", local === "guarded"),
        ),
      h.div
        .class("hb-controls")
        .children(
          button(h, "absorb", "absorbing: " + absorbing, absorbing, local !== "guarded"),
          button(h, "fallback", "Connected fallback: " + (fallback ? "on" : "off"), fallback),
          button(h, "Heartbeat", "Send Heartbeat"),
          button(h, "reset", "Reset"),
        ),
      h.div
        .class("hb-walk")
        .attr("role", "status")
        .children(
          stop(
            "Streaming",
            won ? "Won, stopped walk" : local === "none" ? "Not present" : "Guard false, skip",
          ),
          h.span.attr("aria-hidden", "true").children(won ? "⊣" : "→"),
          stop("Connected", won ? "Skipped" : owner ? "Won fallback" : "No rule → Refused"),
          h.div
            .class("hb-total")
            .children(
              h.strong.attr("data-outcome", outcome).children(outcome ?? "Ready"),
              h.span.class("hb-seq").children("seq " + seq),
              h.span("Connected fallback: " + count),
            ),
        ),
    ]
  },
)
