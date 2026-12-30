import type { View } from "effect/ui"
import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  inspectJob,
  inspectTicket,
  jobControls,
  sendJob,
  sendTicket,
  startJob,
  startTicket,
  ticketControls,
} from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function button(h: UI, id: string, label: string, enabled = true, payload?: string) {
  return h.button
    .key(id)
    .attrs({ type: "button", "data-command": id })
    .disabled(!enabled)
    .on("click", id)
    .children(label, payload && h.small(payload))
}

function field(h: UI, label: string, value: string | number, step?: number) {
  return h.div
    .key(label)
    .children(
      h.dt(step !== undefined && h.span.attr("aria-hidden", "true").children(String(step)), label),
      h.dd(String(value)),
    )
}

function route(states: readonly string[]) {
  return states.join(" → ") || "None"
}

function input(value: unknown) {
  return JSON.stringify(value).replace(/^\{"(\w+)":(.+)\}$/u, "{ $1: $2 }")
}

function lab<Run>(
  id: string,
  title: string,
  outcome: string,
  start: () => Run,
  send: (run: Run, command: string) => Run,
  draw: (h: UI, run: Run) => View.Content<string>[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "Cursor")({}) {
    run = start()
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
      cursor.run = command === "Restart" ? start() : send(cursor.run, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "entry-ticket" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("en-lab")
        .attrs({ role: "group", "data-explorable": id, "aria-label": title })
        .children(draw(h, cursor.run))
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function ticketView(h: UI, run: ReturnType<typeof startTicket>) {
  const data = inspectTicket(run)
  return [
    h.div.class("en-top").children(h.h3(route(data.active)), button(h, "Restart", "Reset")),
    h.div
      .class("en-controls")
      .children(
        ticketControls(run).map(({ event, label, enabled }) =>
          button(
            h,
            event._tag,
            label,
            enabled,
            "assignee" in event
              ? JSON.stringify(event.assignee)
              : "text" in event
                ? JSON.stringify(event.text)
                : undefined,
          ),
        ),
      ),
    h.div
      .attrs({ role: "status", "aria-atomic": "true" })
      .children(
        h.dl
          .class("en-counts")
          .children(
            field(h, "Working entries at start", data.initial),
            field(h, "Working entries now", data.working),
            field(h, "Assigned entries", data.assigned),
          ),
        h.dl
          .class("en-data")
          .children(
            field(
              h,
              "Assigned.assignee",
              data.assignee === undefined ? "None" : JSON.stringify(data.assignee),
            ),
            field(h, "Assigned.startedInRound", data.round ?? "None"),
            field(h, "Notes", JSON.stringify(data.notes)),
          ),
        h.dl
          .class("en-paths")
          .children(field(h, "Exited", route(data.exits)), field(h, "Entered", route(data.entries))),
      ),
  ]
}

export const ticketExplorer = lab(
  "entry-ticket",
  "Route, Retention, and .reenter() Explorer",
  "Calling .reenter() exits Assigned, constructs a fresh Assigned instance with the new assignee, and runs Assigned's entry() again (assignedEntries becomes 2).",
  startTicket,
  sendTicket,
  ticketView,
)

export const timingWorkbench = lab(
  "entry-timing",
  "Entry Order & Mount Timing Workbench",
  'Prep.sawWorker during entry(): "none" at birth, "departing" on parallel re-entry, "fresh" on Prep-only re-entry.',
  startJob,
  sendJob,
  (h, run) => {
    const data = inspectJob(run)
    return [
      h.div.class("en-top").children(h.h3("Job → Run"), button(h, "Restart", "Reset to birth")),
      h.div
        .class("en-controls")
        .children(jobControls.map(({ event, label }) => button(h, event._tag, label))),
      h.div
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(
          h.dl.class("en-paths").children(field(h, "Entered (document order)", route(data.entries))),
          h.dl
            .class("en-timeline")
            .children(
              field(h, "ChildProbe captured input", input(data.child), 2),
              field(h, "Prep.sawWorker during entry()", JSON.stringify(data.sawWorker), 3),
              field(h, "Prep.version after entry()", data.version, 3),
              field(h, "AuditWork captured input", input(data.activity), 5),
              field(h, "Timeout captured input", input(data.timer), 5),
            ),
        ),
    ]
  },
)
