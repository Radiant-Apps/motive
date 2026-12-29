import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { detour, probe, probes, type Probe } from "./mutuallyRecursive/boundaries.js"
import { refusalOf, TaskStack } from "./mutuallyRecursive/stack.js"
import { styles } from "./mutuallyRecursive/styles.js"

type UI = SiteView<string>
type Content = View.Content<string>

function instrument<S>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  update: (state: S, command: string) => S,
  draw: (h: UI, state: S) => Content,
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "/Cursor")({}) {
    current = start()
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
      cursor.current = update(cursor.current, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "mutual-stack" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("mr-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(h.h3(title), draw(h, cursor.current))
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label: string | Content, pressed?: boolean, disabled = false) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(label)
}
function choices(h: UI, label: string, ...buttons: Content[]) {
  return h.div
    .class("mr-choices")
    .attrs({ role: "group", "aria-label": label })
    .children(h.strong(label), h.div.class("mr-buttons").children(...buttons))
}
function identifier(h: UI, text: string) {
  return h.code.children(
    text.split(/(?<=[a-z])(?=[A-Z])|(?<=\()/u).flatMap((part, i) => (i ? [h.wbr, part] : [part])),
  )
}
function lane(
  h: UI,
  rows: { name: string; depth: number | string; ancestryDepth: number; detail?: Content }[],
) {
  return h.div
    .class("mr-lane")
    .attrs({ role: "table", "aria-label": "Call stack" })
    .children(
      h.div
        .class("mr-track")
        .attr("role", "row")
        .children(
          ["Frame", "Group depth", "Ancestry depth"].map((label) =>
            h.span.attr("role", "columnheader").children(label),
          ),
        ),
      rows.map(({ name, depth, ancestryDepth, detail }) =>
        h.div
          .class("mr-track")
          .key(String(ancestryDepth))
          .attr("role", "row")
          .attr("data-outside", String(depth === "None"))
          .children(
            h.div
              .attr("role", "rowheader")
              .children(h.strong(name), depth === "None" && h.small("Outside group"), detail),
            h.b.attr("role", "cell").children(String(depth)),
            h.span.attr("role", "cell").children(String(ancestryDepth)),
          ),
      ),
    )
}

const stack = instrument(
  "mutual-stack",
  "Planner ↔ Executor call stack and depth limit",
  "With maximumDepth: 3 and subtasksRemaining: 1, Planner@0 → Executor@1 → Planner@2 → Executor@3 returns a four-step WorkReport. With two sub-tasks, the guard stops at depth 3. Without it, planner.Defect carries RecursiveDepthExceeded for Planner at depth 4. Catch it for a capped report or let it escalate to the root.",
  () => new TaskStack(2, "catch").finish(),
  (run, id) => {
    if (id === "Reset") return new TaskStack(run.subtasks, run.strategy)
    if (id === "sub-0" || id === "sub-1" || id === "sub-2")
      return new TaskStack(Number(id.slice(4)), run.strategy).finish()
    if (id === "guard" || id === "catch" || id === "escalate")
      return new TaskStack(run.subtasks, id).finish()
    if (id === "step") run.next()
    if (id === "run") run.finish()
    return run
  },
  (h, run) => {
    const { root, subtasks, strategy, frames } = run
    const done = root._tag !== "Running"
    const leaf = frames.at(-1)!.snapshot
    const hit = refusalOf(leaf)
    const waiting = frames.findLast((f) => f.snapshot._tag === "Running")
    return h.div.children(
      h.div
        .class("mr-controls")
        .children(
          choices(
            h,
            "Task depth",
            ...[0, 1, 2].map((n) =>
              button(
                h,
                "sub-" + n,
                h.span.children(n + " ", h.span(n === 1 ? "sub-task" : "sub-tasks")),
                subtasks === n,
              ),
            ),
          ),
          choices(
            h,
            "Limit strategy",
            button(h, "guard", "Guard executor.depth < 3", strategy === "guard"),
            button(h, "catch", "Catch planner.Defect", strategy === "catch"),
            button(h, "escalate", "Unhandled defect", strategy === "escalate"),
          ),
        ),
      h.div
        .class("mr-bar")
        .children(
          h.div
            .class("mr-buttons")
            .children(
              button(h, "Reset", done ? "Replay step by step" : "Restart"),
              button(h, "step", "Step next", undefined, done),
              button(h, "run", "Run to end", undefined, done),
            ),
          h.span("Step " + run.step + " · maximumDepth 3"),
        ),
      h.div
        .class("mr-output")
        .attr("role", "status")
        .children(
          h.div.class("mr-flow").children(
            lane(
              h,
              frames.map(({ snapshot, depth, ancestryDepth, task }) => ({
                name: snapshot.chartName,
                depth,
                ancestryDepth,
                detail: h.div
                  .class("mr-detail")
                  .children(
                    h.span.attr("data-status", snapshot._tag).children(snapshot._tag),
                    h.span.class("mr-state").children(snapshot.configuration.at(-1)),
                    h.small(task),
                    snapshot.children.length > 0 && h.small("Child mounted"),
                    snapshot === leaf && hit && h.small.class("mr-defect").children("Spawn refused"),
                  ),
              })),
            ),
            hit &&
              h.div
                .class("mr-refusal")
                .children(
                  h.strong("Refused before birth"),
                  h.span(hit.chart + " (depth " + hit.depth + " > " + hit.maximumDepth + ")"),
                ),
          ),
          h.div
            .class("mr-result")
            .children(
              h.div.children(
                h.strong("planner.Defect"),
                hit
                  ? h.div
                      .class("mr-defect")
                      .children(
                        identifier(h, hit._tag),
                        h.div(
                          "chart: " +
                            hit.chart +
                            " · maximumDepth: " +
                            hit.maximumDepth +
                            " · depth: " +
                            hit.depth,
                        ),
                      )
                  : h.div(done && subtasks < 2 ? "None (depth stayed within maximumDepth 3)" : "None"),
              ),
              h.div.children(
                h.strong("Root Planner · " + root._tag),
                root._tag === "Done"
                  ? h.div
                      .class("mr-report")
                      .children(h.strong("WorkReport"), h.pre(JSON.stringify(root.value, null, 2)))
                  : root._tag === "Escalated"
                    ? h.div.children(identifier(h, hit!._tag), h.div("The memory engine parks the root."))
                    : h.div(
                        "Waiting for " +
                          waiting!.snapshot.chartName +
                          " at depth " +
                          waiting!.depth +
                          " to finish.",
                      ),
              ),
            ),
        ),
    )
  },
)

interface Boundaries {
  readonly route: ReturnType<typeof detour>
  readonly selected?: Probe
  readonly result?: string
}
const boundaries = instrument<Boundaries>(
  "mutual-boundaries",
  "Wrapper detour and closure checks",
  "A direct spawn puts Executor at ancestry depth 1 and group depth 1. Via Wrapper, Executor reaches ancestry depth 2 and group depth 0. Query.option(planner.depth) returns None inside Wrapper. Test group membership, closure, maximumDepth and renaming with Statechart.contract and Statechart.named.",
  () => ({ route: detour(true) }),
  (state, id) => {
    if (id === "detour") return { route: state.route }
    if (id === "direct" || id === "wrap") return { route: detour(id === "wrap") }
    const selected =
      id === "closure" ? "empty" : Object.keys(probes).find((key): key is Probe => key === id)
    return selected ? { route: state.route, selected, result: probe(selected) } : state
  },
  (h, { route, selected, result }) => {
    const { frames, strict } = route
    return h.div.children(
      h.div
        .class("mr-bar")
        .children(
          h.div
            .class("mr-buttons")
            .children(
              button(h, "detour", "Wrapper detour", !selected),
              button(h, "closure", "Closure checks", !!selected),
            ),
        ),
      selected
        ? h.div.class("mr-probes").children(
            h.div
              .class("mr-buttons")
              .children(
                Object.entries(probes).map(([id, { label }]) => button(h, id, label, id === selected)),
              ),
            h.div
              .class("mr-verdict")
              .attr("role", "status")
              .children(
                h.div.class("mr-call").children(identifier(h, probes[selected].code)),
                h.strong("Rejected · " + probes[selected].stage),
                identifier(h, result!),
              ),
          )
        : h.div.children(
            h.div
              .class("mr-controls")
              .children(
                choices(
                  h,
                  "Route",
                  button(h, "direct", "Planner → Executor", !strict),
                  button(h, "wrap", "Planner → Wrapper → Executor", !!strict),
                ),
              ),
            h.div
              .class("mr-output")
              .attr("role", "status")
              .children(
                lane(h, frames),
                h.div
                  .class("mr-result")
                  .children(
                    h.strong(frames.map((f) => f.name).join(" → ")),
                    h.div.children(
                      h.code("Query.ancestryDepth"),
                      " = " + frames.at(-1)!.ancestryDepth,
                      h.div.children(h.code("executor.depth"), " = " + frames.at(-1)!.depth),
                    ),
                    strict &&
                      h.div.children(
                        h.strong("Inside Wrapper"),
                        h.div.children(h.code("Query.option(planner.depth)"), " = None"),
                        h.div.children(h.code("planner.depth"), " throws"),
                        h.div.class("mr-defect").children(identifier(h, strict)),
                      ),
                  ),
              ),
          ),
    )
  },
)

export const mutuallyRecursiveExplorables = { stack, boundaries }
