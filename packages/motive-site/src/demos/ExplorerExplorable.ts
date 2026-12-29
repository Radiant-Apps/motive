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
  return h.div.class("ex-controls").children(
    h.div.class("ex-line").children(
      h.div
        .class("ex-line")
        .attr("role", "status")
        .children(
          h.strong("Ticket " + inspection.selected.identity.instanceId),
          h.strong.attr("data-ink", pinned ? "warn" : "ok").children(view.badge),
          h.span.class("ex-mono").children("#" + selectedSeq + " / #" + liveHeadSeq),
          view.truncated && h.span("Pinned step no longer retained. Following live."),
        ),
      h.div.class("ex-actions").children(button(h, "live", "Live ↗", pinned), button(h, "reset", "Reset")),
    ),
    h.div.class("ex-line").children(
      h.div
        .class("ex-actions")
        .attrs({ role: "group", "aria-label": "Timeline" })
        .children(
          button(h, "#" + (selectedSeq - 1), "‹ Prev", selectedSeq > view.retainedStartSeq),
          rows.map(({ seq, event }) =>
            h.button
              .key(String(seq))
              .attrs({
                type: "button",
                "aria-current": seq === selectedSeq ? "step" : undefined,
                "data-seq": String(seq),
              })
              .on("click", "#" + seq)
              .children(h.span("#" + seq), Predicate.hasProperty(event, "_tag") ? String(event._tag) : ""),
          ),
          button(h, "#" + (selectedSeq + 1), "Next ›", selectedSeq < liveHeadSeq),
        ),
      h.button
        .attrs({ type: "button", "aria-pressed": view.state.hidePredecessor ? "true" : "false" })
        .disabled(selectedSeq <= 1)
        .on("click", "drop")
        .children("Drop predecessor"),
    ),
  )
}

function tree(
  h: UI,
  view: Explorer,
  nodes: readonly ReadModel.ConfigurationFact[],
): View.Content<string>[] {
  return nodes.flatMap(({ state, children }) => [
    h.div
      .class("cc-branch")
      .attrs({
        "data-leaf": children.length === 0 ? "true" : undefined,
        "data-entered": view.signals.entered.some((id) => id.value === DiagramModel.semanticId(state).value)
          ? "true"
          : undefined,
      })
      .children(state.identity.id),
    ...tree(h, view, children),
  ])
}

function transitionLabel(step: ReadModel.TransitionActionsFact) {
  return (
    step.transition.identity.traceId +
    " → " +
    (step.movement === "Move" ? step.targets.map((target) => target.path).join(", ") : step.movement)
  )
}

function forkPanel(h: UI, view: Explorer) {
  const { fork, selectedSeq } = view
  if (!fork)
    return h.div.class("ex-inset").children(button(h, "fork", "Fork at #" + selectedSeq, view.canFork))
  const { comparison, session, accepted } = fork
  const point = (name: string, frame: typeof comparison.live) =>
    h.div.children(
      h.strong(name),
      h.div.class("ex-mono").children(frame.status + " · " + frame.activeStates.at(-1)?.split(".").at(-1)),
    )
  return h.div.class("ex-inset ex-fork").children(
    h.div
      .class("ex-comparison")
      .attr("role", "status")
      .children(
        point("FORK @ #" + session.baseSeq + " · SIMULATED", comparison.fork),
        point("LIVE @ #" + comparison.live.seq, comparison.live),
      ),
    h.div(comparison.facetDiffs.length + " facet changes", comparison.statusChanged && " · status differs"),
    h.strong("Send to fork"),
    h.div.class("ex-actions").children(
      Object.entries(forkCommands).map(([key, event]) =>
        button(
          h,
          key,
          event._tag === "Resolve"
            ? "Resolve (" + display(event.summary) + ")"
            : event._tag === "Pause"
              ? "Pause (" + display(event.reason) + ")"
              : "Reassign (" + display(event.assignee) + ")",
          accepted.has(event._tag),
        ),
      ),
      button(h, "close", "Close fork"),
    ),
  )
}

function configuration(h: UI, view: Explorer) {
  const { now, step } = view.inspection.views
  return h.div.class("ex-config").children(
    h.div.class("ex-inset ex-drawing").children(
      h.div
        .class("ex-line")
        .children(
          h.strong("Active at #" + view.selectedSeq),
          h.span.class("ex-mono").children(step.cause.event._tag),
        ),
      h.div.class("cc-tree").children(tree(h, view, now.configuration)),
      step.microsteps.flatMap((m) =>
        m.transitions.map((t) => h.div.class("ex-mono").children(transitionLabel(t))),
      ),
    ),
    h.div
      .class("ex-inset")
      .children(
        h.strong("Targets LIVE head (#" + view.liveHeadSeq + ")"),
        h.div
          .class("ex-actions")
          .children(
            Object.entries(liveCommands).map(([key, event]) =>
              button(
                h,
                key,
                event._tag === "Assign" ? "Reassign (Ada)" : event._tag,
                view.accepted.has(event._tag),
              ),
            ),
          ),
      ),
    forkPanel(h, view),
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
    state: { tab },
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
          .attr("data-ink", "warn")
          .children("Exact predecessor unavailable. Facet changes cannot be determined.")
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
        h.div.class("ex-body").children(configuration(h, current), inspector(h, current)),
      )
  },
})

export const explorerWorkbench: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => ExplorerWorkbench(h, { key, props: {} }),
}
