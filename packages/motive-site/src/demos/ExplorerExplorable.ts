import { DiagramModel, type ReadModel } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  evaluateExplorer,
  type Explorer,
  initialExplorer,
  updateExplorer,
  liveCommands,
  forkCommands,
  tabs,
} from "./explorer/explorerModel.js"
import { styles } from "./explorer/styles.js"

type UI = SiteView<string>
const title = "Workbench cursor, inspector, and simulation fork"

function button(h: UI, id: string, label: string, enabled = true) {
  return h.button
    .attrs({ type: "button", "data-command": id })
    .disabled(!enabled)
    .on("click", id)
    .children(label)
}

function timeline(h: UI, view: Explorer) {
  const { selectedSeq, liveHeadSeq, pinned, inspection, rows } = view
  // Keep the selected step visible as live commands extend the diary.
  const start = Math.max(0, Math.min(selectedSeq - view.retainedStartSeq - 2, rows.length - 5))
  return h.div.class("ex-controls").children(
    h.div.class("ex-line ex-header").children(
      h.div
        .class("ex-line ex-status")
        .attr("role", "status")
        .children(
          h.strong("Ticket " + inspection.selected.identity.instanceId),
          h.strong
            .class("ex-badge")
            .attr("data-ink", pinned ? "warn" : "ok")
            .children(view.badge),
          h.span.class("ex-mono").children("#" + selectedSeq + " / #" + liveHeadSeq),
          view.truncated && h.span("Pinned step no longer retained. Following live."),
        ),
      h.div
        .class("ex-actions")
        .children(button(h, "live", "Return to live", pinned), button(h, "reset", "Reset")),
    ),
    h.div
      .class("ex-timeline")
      .attrs({ role: "group", "aria-label": "Timeline" })
      .children(
        h.div.class("ex-steps").children(
          rows.slice(start, start + 5).map(({ seq, event }) =>
            h.button
              .key(String(seq))
              .attrs({
                type: "button",
                "aria-current": seq === selectedSeq ? "step" : undefined,
                "data-seq": String(seq),
              })
              .on("click", "#" + seq)
              .children(
                h.span("#" + seq),
                seq === 1 ? "Start" : Predicate.hasProperty(event, "_tag") ? String(event._tag) : "",
              ),
          ),
        ),
        h.div
          .class("ex-actions")
          .children(
            button(h, "#" + (selectedSeq - 1), "‹ Prev", selectedSeq > view.retainedStartSeq),
            button(h, "#" + (selectedSeq + 1), "Next ›", selectedSeq < liveHeadSeq),
          ),
        h.button
          .attrs({ type: "button", "aria-pressed": view.state.withholdPredecessor ? "true" : "false" })
          .disabled(!view.hasPredecessor)
          .on("click", "withhold")
          .children("Withhold predecessor from diff"),
      ),
  )
}

function node(h: UI, view: Explorer, state: ReadModel.StateFact): View.Content<string> {
  const { value } = DiagramModel.semanticId(state)
  const active = view.signals.active.some((id) => id.value === value)
  const entered = view.signals.entered.some((id) => id.value === value)
  return h.div
    .class("ex-node")
    .attrs({
      "data-kind": state.kind,
      "data-active": active ? "true" : undefined,
      "data-entered": entered ? "true" : undefined,
    })
    .children(
      h.span.children(
        state.kind === "History" && h.abbr.attr("title", "Deep history").children("H*"),
        state.identity.id,
        active && h.span.class("ms-sr-only").children(entered ? " (entered)" : " (active)"),
      ),
      state.children.map((child) => node(h, view, child)),
    )
}

function transitionLabel({ transition, targets, movement }: ReadModel.TransitionActionsFact) {
  const source = transition.identity.sourcePath.split(".").at(-1)
  const destination = targets.map((target) => target.path.split(".").at(-1)).join(", ")
  return (
    (transition.trigger ?? transition.identity.family) +
    " · " +
    source +
    (movement === "Stay" ? " stays active" : " → " + destination)
  )
}

function diagram(h: UI, view: Explorer) {
  const { step } = view.inspection.views
  return h.div.class("ex-inset ex-drawing").children(
    h.div
      .class("ex-line")
      .children(
        h.strong("Ticket at #" + view.selectedSeq),
        h.span.class("ex-key").children("● Entered", "  ○ Active"),
      ),
    node(h, view, view.root),
    h.div.class("ex-rule ex-mono").children(
      step.microsteps.flatMap((microstep) => microstep.transitions.map(transitionLabel)),
      !view.signals.executed.length && "Start · Unassigned",
    ),
  )
}

function commands(h: UI, view: Explorer) {
  return h.div.class("ex-inset ex-line ex-send").children(
    h.strong("Targets LIVE head (#" + view.liveHeadSeq + ")"),
    h.div
      .class("ex-actions")
      .attrs({ role: "group", "aria-label": "Send to live" })
      .children(
        Object.entries(liveCommands).map(([key, event]) =>
          button(
            h,
            key,
            event._tag === "Assign" ? "Assign (Ada)" : event._tag,
            view.accepted.has(event._tag),
          ),
        ),
      ),
    view.fork
      ? button(h, "close", "Close fork")
      : button(h, "fork", "Fork at #" + view.selectedSeq, view.canFork),
  )
}

function facet(value: unknown) {
  if (!Predicate.isReadonlyObject(value)) return display(value)
  const data = value._tag === "Resolved" && Predicate.isReadonlyObject(value.value) ? value.value : value
  const fields = Object.entries(data).filter(([name]) => name !== "_tag")
  return fields.length
    ? fields.map(([name, fieldValue]) => name + " = " + display(fieldValue)).join(", ")
    : "present"
}

function forkPanel(h: UI, { comparison, session, accepted }: NonNullable<Explorer["fork"]>) {
  const point = (name: string, frame: typeof comparison.live) =>
    h.div.children(
      h.strong(name),
      h.div.class("ex-mono").children(frame.status + " · " + frame.activeStates.at(-1)?.split(".").at(-1)),
    )
  const count = comparison.facetDiffs.length
  return h.div.class("ex-inset ex-fork").children(
    h.div
      .class("ex-comparison")
      .attr("role", "status")
      .children(
        point("LIVE @ #" + comparison.live.seq, comparison.live),
        point("FORK @ #" + session.baseSeq + " · SIMULATED", comparison.fork),
      ),
    h.div(
      count + (count === 1 ? " facet change" : " facet changes"),
      comparison.statusChanged && " · status differs",
    ),
    comparison.facetDiffs.map(({ owner, live, fork }) =>
      h.div
        .class("ex-diff")
        .children(
          h.strong(owner || "Ticket"),
          h.div
            .class("ex-comparison")
            .children(field(h, "Live", facet(live)), field(h, "Fork", facet(fork))),
        ),
    ),
    h.div.class("ex-line").children(
      h.strong("Send to fork"),
      h.div
        .class("ex-actions")
        .attrs({ role: "group", "aria-label": "Send to fork" })
        .children(
          Object.entries(forkCommands).map(([key, event]) =>
            button(h, key, event._tag === "Assign" ? "Assign (Ada)" : event._tag, accepted.has(event._tag)),
          ),
        ),
    ),
    comparison.fork.status === "Done" && h.div("Done. This fork is terminal."),
  )
}

function display(value: unknown) {
  return value === undefined ? "absent" : JSON.stringify(value)
}
function field(h: UI, name: string, value: string) {
  return h.div.class("ex-field").children(h.span(name), h.span.class("ex-mono").children(value))
}
function panel(
  h: UI,
  {
    inspection: {
      views: { now, step, json },
    },
    state: { tab, withholdPredecessor },
    selectedSeq,
  }: Explorer,
) {
  if (tab === "JSON")
    return h.pre
      .attrs({ tabindex: "0", "aria-label": "Snapshot at #" + selectedSeq })
      .children(h.code(JSON.stringify(json.value, null, 2)))
  if (tab === "State")
    return h.div.class("ex-facts").children(
      field(h, "Status", now.snapshot._tag + " · #" + selectedSeq),
      field(
        h,
        "Active",
        [
          now.configuration[0]!.state.identity.id,
          ...now.snapshot.configuration.slice(1).map((path) => path.split(".").at(-1)),
        ].join(" → "),
      ),
      now.data.flatMap(({ ownerPath, value }) =>
        Predicate.isReadonlyObject(value)
          ? Object.entries(value)
              .filter(([k]) => k !== "_tag")
              .map(([key, data]) =>
                field(h, (ownerPath ? ownerPath.split(".").at(-1) + "." : "") + key, display(data)),
              )
          : [],
      ),
    )
  const { result } = step
  return h.div.class("ex-facts").children(
    field(h, "Cause", step.causeKind._tag + " · " + step.cause.event._tag + " #" + selectedSeq),
    step.microsteps.map((m) =>
      h.div.class("ex-phases").children(
        m.exited.map(({ state }) => field(h, "Exit", state.identity.id)),
        m.transitions.map((t) => field(h, "Rule", transitionLabel(t))),
        m.entered.map(({ state }) => field(h, "Enter", state.identity.id)),
      ),
    ),
    h.strong("Facet changes"),
    !result.predecessorAvailable
      ? h.div
          .class("ex-warning")
          .attr("data-ink", "warn")
          .children(
            h.strong(withholdPredecessor ? "Predecessor withheld. " : "Exact predecessor unavailable. "),
            "Facet changes cannot be determined.",
          )
      : !result.dataChanges.length
        ? h.div("No facet changes.")
        : result.dataChanges.map((change) =>
            field(h, change.name, display(change.before) + " → " + display(change.after)),
          ),
  )
}

function inspector(h: UI, view: Explorer) {
  const { tab } = view.state
  return h.div.class("ex-inset ex-inspector").children(
    h.div.attrs({ role: "tablist", "aria-label": "Inspector" }).children(
      tabs.map((name, i) =>
        h.button
          .key(name)
          .attrs({
            type: "button",
            id: h.id("tab", name),
            role: "tab",
            "aria-selected": tab === name ? "true" : "false",
            "aria-controls": h.id("panel"),
            tabindex: tab === name ? "0" : "-1",
          })
          .on("click", name)
          .on(
            "keydown",
            ({ key, meta, ctrl, alt, composing }) => {
              if (meta || ctrl || alt || composing) return undefined
              const next =
                key === "Home"
                  ? tabs[0]
                  : key === "End"
                    ? tabs.at(-1)
                    : key === "ArrowLeft"
                      ? tabs.at(i - 1)
                      : key === "ArrowRight"
                        ? tabs[(i + 1) % tabs.length]
                        : undefined
              if (next) document.getElementById(h.id("tab", next))?.focus({ preventScroll: true })
              return next
            },
            { preventDefault: true },
          )
          .children(name),
      ),
    ),
    h.div
      .attrs({ role: "tabpanel", id: h.id("panel"), "aria-labelledby": h.id("tab", tab), tabindex: "0" })
      .children(panel(h, view)),
  )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("ExplorerCursor")({}) {
  current = evaluateExplorer(initialExplorer)
}

const ExplorerWorkbench = Html.component({
  name: "ExplorerWorkbench",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, event) => {
    cursor.current = evaluateExplorer(updateExplorer(cursor.current, event))
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { current } }) {
    return h.div
      .class("ex-workbench")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "workbench-explorer" })
      .children(
        timeline(h, current),
        h.div.class("ex-body").children(diagram(h, current), inspector(h, current)),
        commands(h, current),
        current.fork && forkPanel(h, current.fork),
      )
  },
})

export const explorerWorkbench: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => ExplorerWorkbench(h, { key, props: {} }),
}
