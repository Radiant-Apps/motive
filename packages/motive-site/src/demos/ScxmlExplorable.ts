import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { startDesk, sendDesk, inspectDesk } from "./scxml/conflictChart.js"
import { scxmlStyles } from "./scxml/styles.js"

const title = "Parallel Conflict & Exit-Domain Lab"
type Frame = ReturnType<typeof inspectDesk>

function rule({ event, winners }: Frame) {
  switch (event) {
    case "Advance":
      return winners.length === 2
        ? "Left and Right have disjoint exit sets. Both rules run."
        : "Warm has no Advance rule. Only Draft moves to Ready."
    case "Leave":
      return "Both rules leave Pair. Left comes first in document order and preempts Right."
    case "Escalate":
      return winners[0]?.source === "Cold"
        ? "Cold preempts its ancestor Pair. Try Escalate again from Warm."
        : "Warm has no Escalate rule. Pair can now move to Archived."
    case "Pin":
      return winners.length === 2
        ? "Cold’s targetless rule has an empty exit set. It runs alongside Draft\u00A0→\u00A0Sent."
        : "Cold has already exited. Draft moves to Sent without a note or an emit."
    default:
      return "Draft and Cold are active together. Try Advance to move both regions."
  }
}

function tree(h: SiteView<string>, frame: Frame) {
  function node(tag: string) {
    const active = frame.active.includes(tag)
    const exited = frame.exits.includes(tag)
    const entered = frame.entries.includes(tag)
    return h.div
      .class("cc-node")
      .attrs({
        "data-state": tag,
        "data-active": String(active),
        "data-exited": String(exited),
        "data-entered": String(entered),
      })
      .children(
        h.span.attr("aria-hidden", "true").children(entered ? "+" : exited ? "×" : active ? "●" : "○"),
        tag,
        h.span
          .class("ms-sr-only")
          .children(entered ? " entered" : exited ? " exited" : active ? " active" : " inactive"),
      )
  }
  const region = (name: string, initial: string, next: string) =>
    h.div.class("cc-region").children(node(name), node(initial), node(next))
  return h.div
    .class("cc-map")
    .children(
      h.div
        .class("cc-tree")
        .children(
          node("Desk"),
          h.div
            .class("cc-parallel")
            .children(
              node("Pair"),
              h.div
                .class("cc-regions")
                .children(region("Left", "Draft", "Ready"), region("Right", "Cold", "Warm")),
            ),
          h.div.class("cc-outside").children(node("Sent"), node("Archived")),
        ),
      h.div
        .class("cc-legend")
        .attr("aria-hidden", "true")
        .children(h.span("● Active"), h.span("○ Inactive"), h.span("+ Entered"), h.span("× Exited")),
    )
}

function deskRules(h: SiteView<string>) {
  const pair = (event: string, first: string, second: string) =>
    h.div.children(h.dt(event), h.dd(first), h.dd(second))
  return h.div
    .class("cc-rules")
    .children(
      h.strong("DeskChart rules"),
      h.dl(
        pair("Advance", "Draft → Ready", "Cold → Warm"),
        pair("Leave", "Left → Sent", "Right → Archived"),
        pair("Escalate", "Pair → Archived", "Cold → Warm"),
        pair("Pin", "Draft\u00A0→\u00A0Sent", "Cold (targetless) increments Desk.notes and emits Pinned."),
      ),
    )
}

function readout(h: SiteView<string>, frame: Frame) {
  const row = (label: string, values: readonly string[]) =>
    h.div.children(h.dt(label), h.dd(values.length ? values.map((value) => h.div(value)) : "None"))
  return h.div
    .class("cc-readout")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(
      h.strong(frame.event),
      h.div(rule(frame)),
      h.dl(
        row(
          "Winners in selection order",
          frame.winners.map(({ source, domain }) => source + " · domain = " + domain),
        ),
        row("Exits in reverse document order", [frame.exits.join(" → ") || "None"]),
        row("Entries in document order", [frame.entries.join(" → ")]),
        row("Committed changes", ["Desk.notes = " + frame.notes, ...frame.emits]),
      ),
    )
}

// Each mount starts at the same boot frame. Keep the executable simulator off the wire.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("ScxmlCursor")({}) {
  current = startDesk()
}

const Panel = Html.component({
  name: "ParallelConflictLab",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.current = sendDesk(cursor.current, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(scxmlStyles)],
  view(h, { cursor }) {
    const frame = inspectDesk(cursor.current)
    const button = (id: string, enabled = true) =>
      h.button.attrs({ type: "button", "data-command": id }).disabled(!enabled).on("click", id).children(id)
    return h.div
      .class("cc-instrument")
      .attrs({
        role: "group",
        "aria-label": title,
        "data-explorable": "parallel-conflict-lab",
        "data-settled": String(frame.controls.every(({ enabled }) => !enabled)),
      })
      .children(
        h.div.class("cc-bar").children(
          h.div.class("cc-actions").children(
            frame.controls.map(({ id, enabled }) => button(id, enabled)),
            button("Reset"),
          ),
          h.div
            .class("cc-metrics")
            .children(h.strong("Snapshot #" + frame.seq), h.span("Desk.notes: " + frame.notes)),
        ),
        h.div.class("cc-pair").children(tree(h, frame), deskRules(h), readout(h, frame)),
      )
  },
})

export const scxmlConflictLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Advance runs Draft → Ready and Cold → Warm together because their domains (Left and Right) are disjoint. Leave puts Left → Sent and Right → Archived on the same Desk domain, so document order picks Left. Escalate pits Pair → Archived (reached from Draft) against descendant Cold → Warm, so Cold preempts Pair and keeps Pair active. A second Escalate from Warm lets Pair → Archived win. Pin pairs Draft → Sent (domain Desk) with targetless Cold (domain -2), so both win, Desk.notes increments, and Pinned emits.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
