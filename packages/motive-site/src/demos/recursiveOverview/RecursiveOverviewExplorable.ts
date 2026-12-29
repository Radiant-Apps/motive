import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  createExpansionRun,
  framesOf,
  MAX_DEPTH,
  runToEnd,
  stepExpansion,
  type Expansion,
} from "./taskTree.js"
import { styles } from "./styles.js"

const id = "recursive-overview-expansion"
const title = "TaskNode definition and runtime instances"
const commands = Schema.Literals(["base", "cap-caught", "cap-unhandled", "step", "next", "run", "reset"])
type Command = typeof commands.Type
type UI = SiteView<Command>
type Task = ReturnType<typeof framesOf>[number]

function act(run: Expansion, command: Command) {
  switch (command) {
    case "step":
      return createExpansionRun(run.mode)
    case "next":
      return stepExpansion(run)
    case "run":
      return runToEnd(run)
    case "reset":
      return runToEnd(createExpansionRun("base"))
    default:
      return runToEnd(createExpansionRun(command))
  }
}

function controls(h: UI, run: Expansion, frames: Task[]) {
  const ended = frames[0]!.status !== "Running"
  const leaf = frames.at(-1)!
  // All three scenarios have one root birth and a birth and reply per child.
  const step = run.runs.reduce((count, node) => count + node.trace.length, 0)
  const action = ended
    ? "Complete"
    : leaf.status === "Running"
      ? `Next: spawn at depth ${leaf.depth + 1}`
      : `Next: Subtask.${leaf.status === "Escalated" ? "Defect" : "Done"}`

  function button(command: Command, label: string, scenario = false) {
    return h.button
      .attrs({
        type: "button",
        "data-command": command,
        "aria-label": command === "reset" ? "Reset to completed base case" : undefined,
        "aria-pressed": scenario ? (run.mode === command ? "true" : "false") : undefined,
      })
      .on("click", command)
      .children(label)
  }
  return h.div.class("ro-bar").children(
    h.div
      .class("ro-scenarios")
      .attrs({ role: "group", "aria-label": "Scenario" })
      .children(
        button("base", "Base case (stop at 2)", true),
        button("cap-caught", "Exceed cap (catch Defect)", true),
        button("cap-unhandled", "Exceed cap (unhandled)", true),
      ),
    h.div.class("ro-controls").children(
      ended ? button("step", "Step from start") : button("next", "Step next"),
      !ended && button("run", "Run to end"),
      (!ended || run.mode !== "base") && button("reset", "Reset"),
      h.small
        .class("ro-progress")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(`Step ${step} / ${2 * MAX_DEPTH + 1} · ${action}`),
    ),
  )
}

function definition(h: UI, run: Expansion, frontier: Task) {
  function state(name: string, detail: string) {
    return h.div
      .class("ro-state")
      .attrs({
        "data-state": name,
        "aria-current": frontier.state === name ? "true" : undefined,
      })
      .children(h.strong(name), h.code(detail))
  }
  return h.div
    .class("ro-definition")
    .children(
      h.h3("Finite definition"),
      h.div
        .class("ro-graph")
        .children(
          h.code.class("ro-root").children("TaskNode"),
          state("Evaluating", run.mode === "base" ? "remaining > 0 && Self.depth < 2" : "remaining > 0"),
          state("Delegating", "spawn(Subtask)"),
          h.div
            .class("ro-loop")
            .children(
              h.svg
                .attrs({ width: "100%", height: "100%", stroke: "currentColor", "aria-hidden": "true" })
                .children(
                  h.path.attrs({ d: "M0 0L8 -4V4Z", fill: "currentColor", stroke: "none" }),
                  h.line.attrs({ x1: "7", x2: "100%" }),
                  h.line.attrs({ x1: "100%", x2: "100%", y2: "100%" }),
                  h.path.attrs({ class: "ro-outgoing", d: "M0 0H-40" }),
                ),
              h.code("maximumDepth: " + MAX_DEPTH),
            ),
          state("Finished", "Returns TaskSummary"),
        ),
      h.small("1 definition · 3 states · maximumDepth: " + MAX_DEPTH),
    )
}

function tree(h: UI, run: Expansion, frames: Task[]) {
  const leaf = frames.at(-1)!
  const hit = leaf.defect
  const starts = run.runs.at(-1)!.trace[0]!.step!.plan.filter((intent) => intent._tag === "Start")
  return h.div.class("ro-tree").children(
    h.h3("Runtime instances"),
    frames.map(({ id, depth, state, status, label, remaining, defect }) =>
      h.div
        .class("ro-node")
        .key(id)
        .attr("data-depth", String(depth))
        .children(
          h.div
            .class("ro-line")
            .children(
              h.strong(label),
              h.span
                .attr("data-ink", status === "Escalated" ? "error" : status === "Running" ? "active" : "ok")
                .children(status === "Escalated" ? status : defect ? "Finished (caught Defect)" : state),
            ),
          h.code.attr("title", id).children(depth ? id.slice(0, 14) : id),
          h.div
            .class("ro-fields")
            .children(h.code("Self.depth = " + depth), h.code("remaining: " + remaining)),
        ),
    ),
    hit &&
      h.div
        .class("ro-refusal")
        .attr("data-ink", "error")
        .children(
          h.strong(`Depth ${hit.depth} > maximumDepth (${hit.maximumDepth}) · Refused before birth`),
          h.div
            .class("ro-fields")
            .children(
              h.code(
                "childOption: " +
                  (run.runs.at(-1)!.snapshot.children.some((m) => !m.refusal) ? "Some" : "None"),
              ),
              h.code("Scheduled births: " + starts.length),
            ),
          h.code(JSON.stringify(hit, null, 2)),
        ),
  )
}

function status(h: UI, frames: Task[]) {
  const root = frames[0]!
  const leaf = frames.at(-1)!
  const trail = root.summary?.trail.map((item) => JSON.stringify(item)).join(", ")
  return h.div
    .class("ro-status")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(
      h.div
        .class("ro-counts")
        .children(
          h.span(
            "Live / total instances ",
            h.b(frames.filter((f) => f.status === "Running").length + " / " + frames.length),
          ),
          h.span("Max depth reached ", h.b(String(leaf.depth))),
          h.span("Refusals ", h.b(leaf.defect ? "1" : "0")),
        ),
      h.div
        .class("ro-result")
        .children(
          h.strong("Root"),
          h.code
            .attr(
              "data-ink",
              root.summary ? (root.summary.capped ? "warn" : "ok") : root.defect ? "error" : "active",
            )
            .children(
              root.summary
                ? `Done · trail: [${trail}] · capped: ${root.summary.capped}`
                : root.defect
                  ? `Escalated · ${root.defect._tag}`
                  : "Running",
            ),
        ),
      root.defect && h.small("The memory engine parks the root at its last commit."),
    )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "/Cursor")({}) {
  run = runToEnd(createExpansionRun("base"))
}
const Panel = Html.component({
  name: id,
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: commands,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.run = act(cursor.run, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run } }) {
    const frames = framesOf(run)
    const frontier = frames.findLast((frame) => frame.status === "Running") ?? frames[0]!
    return h.div
      .class("ro-instrument")
      .attrs({ "data-explorable": id, role: "group", "aria-label": title })
      .children(
        controls(h, run, frames),
        h.div.class("ro-split").children(definition(h, run, frontier), tree(h, run, frames)),
        status(h, frames),
      )
  },
})

export const recursiveOverviewExplorable: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    'One finite 3-state TaskNode definition expands into three distinct runtime instances across depths 0 → 1 → 2 (each with its own deterministic instance ID and Self.depth value) and returns the three-step TaskSummary when guarded at Self.depth < 2. Requesting depth 3 against maximumDepth: 2 refuses the spawn before child birth (childOption: None, zero depth-3 instances created) and delivers { _tag: "RecursiveDepthExceeded", chart: "TaskNode", maximumDepth: 2, depth: 3 } on Subtask.Defect, unwinding a capped summary when caught or escalating to the root when unhandled.',
  render: (h, key) => Panel(h, { key, props: {} }),
}
