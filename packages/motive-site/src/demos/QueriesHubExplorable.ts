import { Selection } from "@radiantops/motive"
import { Option, Result, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, type SiteView } from "../components/Html.js"
import { tabList } from "../components/Tabs.js"
import type { Explorable } from "../contracts.js"
import {
  events,
  label,
  listReads,
  nonEmptySummary,
  startList,
} from "../lessons/wave2a/charts/queriesHub.js"
import {
  sendStation,
  shapeIds,
  shapes,
  startStation,
  stationReads,
  type Shape,
  type StationCommand,
} from "./queriesHub/station.js"
import { styles } from "./queriesHub/styles.js"

// Keep the nested Option constructors and the immediate state tags visible.
export function show(value: unknown, tagsOnly = false): string {
  if (Option.isOption(value))
    return Option.isSome(value) ? "Some(" + show(value.value, tagsOnly) + ")" : "None"
  if (typeof value !== "object" || value === null) return JSON.stringify(value)
  if (Array.isArray(value)) return "[" + value.map((item) => show(item)).join(", ") + "]"
  const tag = "_tag" in value ? String(value._tag) : ""
  if (tag && tagsOnly) return tag
  const fields = Object.entries(value)
    .filter(([key]) => key !== "_tag")
    .map(([key, v]) => key + ": " + show(v, tagsOnly))
  const record = "{ " + fields.join(", ") + " }"
  return tag ? (fields.length ? tag + "(" + record + ")" : tag) : record
}

const anchors = ["Collecting", "when", "PackingList", "Ready"] as const
const discoveries = ["Active with items", "Active but empty", "Inactive anchor", "Rejected anchor"] as const
type Anchor = (typeof anchors)[number]
const ListMessage = Schema.Union([
  Schema.TaggedStruct("Anchor", { anchor: Schema.Literals(anchors) }),
  Schema.TaggedStruct("Event", {
    name: Schema.Literals(["AddItem", "ClearItems", "FinishPacking", "ReopenPacking"]),
  }),
  Schema.TaggedStruct("Reset", {}),
])
type ListUI = SiteView<typeof ListMessage.Type>

function activity(count: Option.Option<number>) {
  return Option.isNone(count)
    ? "Inactive anchor"
    : count.value === 0
      ? "Active but empty"
      : "Active with items"
}
class ListCursor extends Schema.Class<ListCursor, { readonly brand: unique symbol }>("PackingListCursor")(
  {},
) {
  run = startList()
  anchor: Anchor = "Collecting"
  readonly seen = new Set<(typeof discoveries)[number]>([activity(listReads(this.run).count)])
}

function perspective(h: ListUI, { anchor, run }: ListCursor) {
  const call =
    anchor === "when" ? "when(Guard.and(Guard.active(Collecting), hasItems))" : "at(" + anchor + ")"
  const selection = anchor === "Collecting" ? label : anchor === "when" ? nonEmptySummary : undefined
  return h.div.class("qh-perspective").children(
    h.h3("Try anchoring ", h.code("summary"), " somewhere else"),
    h.div
      .class("qh-choices")
      .attrs({ role: "group", "aria-label": "Perspective for summary" })
      .children(
        anchors.map((id) =>
          h.button
            .key(id)
            .attrs({ type: "button", "data-anchor": id, "aria-pressed": id === anchor ? "true" : "false" })
            .on("click", { _tag: "Anchor", anchor: id })
            .children(id === "when" ? "when(…)" : "at(" + id + ")"),
        ),
      ),
    h.div
      .class("qh-proof")
      .attrs({ role: "status", "aria-atomic": "true", "data-valid": String(!!selection) })
      .children(
        h.code("PackingListChart", h.wbr, ".", breakLongIdentifier(h, call), h.wbr, ".select(summary)"),
        selection
          ? [
              h.strong("✓ Compiles"),
              h.code.class("qh-answer").children(show(Selection.option(selection, run.snapshot))),
            ]
          : [
              h.strong("Type error"),
              h.code(breakLongIdentifier(h, 'StrictReadMustBeProvablyActive<"Collecting", "perspective">')),
              h.span(
                anchor === "Ready"
                  ? "Ready is mutually exclusive with Collecting."
                  : "Anchoring at PackingList proves only PackingList, not Collecting.",
              ),
            ],
      ),
  )
}

const ListPanel = Html.component({
  name: "QueriesPackingList",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: ListCursor, revision: Schema.Int }),
  message: ListMessage,
  restore: false,
}).make({
  init: () => ({ cursor: new ListCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, message) => {
    switch (message._tag) {
      case "Reset":
        return { cursor: new ListCursor(), revision: revision + 1 }
      case "Event":
        cursor.run = Result.getOrThrow(cursor.run.send(events[message.name]))
        cursor.seen.add(activity(listReads(cursor.run).count))
        break
      case "Anchor":
        cursor.anchor = message.anchor
        if (message.anchor === "Ready" || message.anchor === "PackingList")
          cursor.seen.add("Rejected anchor")
        break
    }
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const reads = listReads(cursor.run)
    const { state, substate } = Option.getOrThrow(reads.root)
    const ready = substate._tag === "Ready"
    const event = (name: keyof typeof events, disabled = false) =>
      h.button
        .attrs({ type: "button", "data-command": name })
        .disabled(disabled)
        .on("click", { _tag: "Event", name })
        .children(name === "AddItem" ? 'AddItem ("tape")' : name)
    return h.div
      .class("qh-lab")
      .attrs({ role: "group", "aria-label": "PackingListChart", "data-explorable": "packing-list-queries" })
      .children(
        h.div
          .class("qh-bar")
          .children(
            h.div.class("qh-path").children(h.strong(state._tag), " → ", h.strong(substate._tag)),
            h.code("orderId: " + show(state.orderId)),
            !ready && h.code("items: " + show(substate.items)),
          ),
        h.div
          .class("qh-actions")
          .children(
            event("AddItem", ready),
            event("ClearItems", ready),
            event(ready ? "ReopenPacking" : "FinishPacking"),
            h.button
              .attrs({ type: "button", "data-command": "Reset" })
              .on("click", { _tag: "Reset" })
              .children("Reset"),
          ),
        h.div
          .class("qh-results")
          .attrs({ role: "status", "aria-label": "Selection.option" })
          .children(
            h.h3(h.code("Selection.option")),
            h.dl.children(
              Object.entries(reads).map(([key, option]) =>
                h.div
                  .key(key)
                  .children(
                    h.dt(h.code(key)),
                    h.dd.attr("data-read", key).children(h.code(show(option, key === "root"))),
                  ),
              ),
            ),
          ),
        perspective(h, cursor),
        h.div
          .class("qh-discoveries")
          .attrs({ role: "group", "aria-label": "Discoveries" })
          .children(
            discoveries.map((name) =>
              h.span
                .attr("data-seen", String(cursor.seen.has(name)))
                .children(cursor.seen.has(name) ? "✓ " : "○ ", name),
            ),
          ),
      )
  },
})

class StationCursor extends Schema.Class<StationCursor, { readonly brand: unique symbol }>(
  "PackingStationCursor",
)({}) {
  run = startStation()
  shape: Shape = "atomic"
}
const StationMessage = Schema.Literals([
  ...shapeIds,
  "FinishPacking",
  "ReopenPacking",
  "PrintLabel",
  "VoidLabel",
])
const StationPanel = Html.component({
  name: "QueriesPackingStation",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: StationCursor, revision: Schema.Int }),
  message: StationMessage,
  restore: false,
}).make({
  init: () => ({ cursor: new StationCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, message) => {
    switch (message) {
      case "FinishPacking":
      case "ReopenPacking":
      case "PrintLabel":
      case "VoidLabel":
        cursor.run = sendStation(cursor.run, message)
        break
      default:
        cursor.shape = message
    }
    return { cursor, revision: revision + 1 }
  },
  view(h, { cursor: { run, shape } }) {
    const reads = stationReads(run)
    const { state, substates } = Option.getOrThrow(reads.parallel)
    const picking = Option.getOrThrow(reads.child)
    const labeling = Option.getOrThrow(reads.labeling)
    const [, expression, type] = shapes[shape]
    const region = (parent: string, child: string, command: StationCommand) =>
      h.div
        .class("qh-region")
        .children(
          h.div.children(h.strong(parent), " → ", h.code(child)),
          h.button
            .attrs({ type: "button", "data-command": command })
            .on("click", command)
            .children(command),
        )
    return h.div
      .class("qh-lab", "qh-station")
      .attrs({ role: "group", "aria-label": "PackingStationChart", "data-explorable": "station-queries" })
      .children(
        h.div
          .class("qh-bar")
          .children(
            h.strong(state._tag),
            h.code("stationId: " + show(state.stationId)),
            h.code("picker: " + show(substates.Picking.picker)),
          ),
        h.div
          .class("qh-regions")
          .children(
            region(
              substates.Picking._tag,
              picking._tag,
              picking._tag === "Ready" ? "ReopenPacking" : "FinishPacking",
            ),
            region(
              substates.Labeling._tag,
              labeling._tag === "Printed" ? labeling._tag + " (" + labeling.carrier + ")" : labeling._tag,
              labeling._tag === "Printed" ? "VoidLabel" : "PrintLabel",
            ),
          ),
        tabList<typeof StationMessage.Type, Shape>(h, {
          label: "Shape read",
          selected: shape,
          tabs: shapeIds.map((id) => [id, [shapes[id][0]]]),
        }),
        h.div
          .class("qh-panel")
          .attrs({
            role: "tabpanel",
            id: h.id("panel"),
            "aria-labelledby": h.id("tab", shape),
            tabindex: "0",
          })
          .children(
            h.dl
              .attrs({ "aria-live": "polite", "aria-atomic": "true" })
              .children(
                h.div.children(h.dt("Selection"), h.dd(h.code(breakLongIdentifier(h, expression)))),
                h.div.children(h.dt("Inferred type"), h.dd(h.code(type))),
                h.div.children(
                  h.dt(h.code("Selection.option")),
                  h.dd.class("qh-answer").children(h.code(show(reads[shape]))),
                ),
              ),
          ),
      )
  },
})

export const packingListLab: Explorable = {
  _tag: "Explorable",
  title: "PackingListChart",
  outcome:
    "Collecting is active with items: [] -> Selection.option(count, snapshot) returns Some(0). Collecting has exited (Ready is active) -> both return None.",
  render: (h, key) => ListPanel(h, { key, props: {} }),
}
export const stationLab: Explorable = {
  _tag: "Explorable",
  title: "PackingStationChart",
  outcome:
    "StationChart.at(PackingStation).select() returns { state: PackingStation, substates: { Picking, Labeling } }, the same shape as Query.parallel(PackingStation).",
  render: (h, key) => StationPanel(h, { key, props: {} }),
}
