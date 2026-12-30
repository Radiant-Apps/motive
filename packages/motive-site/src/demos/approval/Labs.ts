import type { View } from "effect/ui"
import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { escalatedOrder } from "./approval-runtime-data.js"
import { Comparison, manifestDigest, OrderRun } from "./orders.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function button(h: UI, command: string, label: string, enabled = true, current = false) {
  return h.button
    .attrs({ type: "button", "data-command": command, "aria-current": current ? "true" : undefined })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function lane(h: UI, run: OrderRun): View.Content<string> {
  const { snapshot } = run.sim
  const { program, configuration, seq } = snapshot
  const runtime = run.chart === escalatedOrder
  const accepted = program.manifest.accepts
  const active = configuration.at(-1)!
  const title = runtime ? snapshot.instanceId : 'assembleOrder("' + run.name + '")'
  const done = snapshot._tag === "Done"
  const rejected = run.sim.trace.at(-1)?.outcome === "AlreadyTerminal"
  const reviewer = runtime && !done ? run.reviewer : undefined
  const action = (name: string, label: string, enabled = true) =>
    button(h, run.name + "-" + name, label, enabled, name === reviewer)
  return h.div
    .class("ap-order")
    .attrs({ role: "group", "aria-label": title, "data-order": run.name })
    .children(
      h.div.class("ap-title").children(h.h3(h.code(title)), action("reset", "Reset")),
      !runtime &&
        h.div.class("ap-tree").children(
          program.nodes
            .filter((n) => n.path)
            .map((n) =>
              h.div
                .attrs({
                  "data-child": n.path.includes(".") ? "" : undefined,
                  "data-extra": n.tag === "Escalated" ? "" : undefined,
                  "aria-current": n.path === active ? "step" : undefined,
                })
                .children(h.code(n.path), n.kind === "Done" && h.span("Done")),
            ),
          !accepted.includes("Confirm") && h.div.class("ap-absent").children("No Escalated state"),
          h.div.class("ap-accepts").children(h.span("Accepts"), h.code(accepted.join(", "))),
        ),
      h.div
        .class("ap-actions")
        .children(
          runtime &&
            ["Ada", "Grace"].map((name) => action(name, (done ? "Probe Assign " : "Assign ") + name)),
          action("approve", "Approve", active === "OrderApproval.Pending"),
          accepted.includes("Confirm") &&
            action("confirm", "Confirm", active === "OrderApproval.Escalated"),
        ),
      h.div
        .class("ap-readout")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(
          h.div
            .class("ap-status")
            .children(
              h.strong.attr("data-done", done ? "" : undefined).children(snapshot._tag),
              h.code(active),
              h.code("#" + seq),
            ),
          runtime &&
            h.dl.children(
              h.dt("OrderApproval.reviewer"),
              h.dd(
                h.code(done ? "Exited" : reviewer === undefined ? "Unassigned" : JSON.stringify(reviewer)),
              ),
              h.dt("snapshot.value"),
              h.dd(h.code(done ? JSON.stringify(snapshot.value) : "Unsettled")),
            ),
          h.div
            .class("ap-step")
            .children(
              h.span(rejected ? "Last step · Assign rejected" : "Last step"),
              h.code.attr("data-rejected", rejected ? "" : undefined).children(run.lastStep),
            ),
        ),
    )
}

class Modes extends Schema.Class<Modes, { readonly brand: unique symbol }>("ApprovalModes")({}) {
  comparison = new Comparison()
}

const Structural = Html.component({
  name: "ApprovalStructures",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Modes, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Modes(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.comparison.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { comparison: c } }): View.Content<string> {
    return h.section
      .class("ap-lab")
      .attrs({
        "data-explorable": "approval-modes",
        "aria-label": "Structural modes and pre-assembly validation",
      })
      .children(
        h.div.class("ap-header ap-gate").children(
          button(h, "urgent", 'Probe invalid "urgent"'),
          h.div
            .class("ap-probe")
            .attrs({ role: "status", "aria-atomic": "true", "data-error": c.error ? "" : undefined })
            .children(
              c.error
                ? [
                    h.strong.children(
                      h.span.attr("aria-hidden", "true").children("✕ "),
                      "SchemaError · Statechart.make not called",
                    ),
                    h.code(c.error),
                  ]
                : [h.span("ApprovalMode accepts"), h.code('"standard" or "escalated"')],
            ),
        ),
        h.div.class("ap-columns").children(lane(h, c.standard), lane(h, c.escalated)),
      )
  },
})

class Orders extends Schema.Class<Orders, { readonly brand: unique symbol }>("ApprovalOrders")({}) {
  first = new OrderRun(escalatedOrder, "PO-1042")
  second = new OrderRun(escalatedOrder, "PO-1043")
}

const Reviewers = Html.component({
  name: "ApprovalReviewers",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Orders, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Orders(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    const order = command.startsWith(cursor.first.name) ? cursor.first : cursor.second
    order.dispatch(command.slice(order.name.length + 1))
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { first, second } }): View.Content<string> {
    const unchanged = first.unchanged && second.unchanged
    return h.section
      .class("ap-lab")
      .attrs({
        "data-explorable": "approval-reviewers",
        "aria-label": "Runtime reviewer data across live instances",
      })
      .children(
        h.div
          .class("ap-header")
          .children(
            h.strong(h.code("escalatedOrder")),
            h.div
              .class("ap-path")
              .children(
                first.sim.snapshot.program.nodes
                  .filter((n) => n.path)
                  .map((n) => h.code(n.tag + (n.kind === "Done" ? " (Done)" : ""))),
              ),
            h.div
              .class("ap-digest")
              .children(
                h.span("Manifest SHA-256"),
                h.code.attr("title", manifestDigest).children(manifestDigest.slice(0, 16)),
                h.strong
                  .attr("data-done", unchanged ? "" : undefined)
                  .children(unchanged ? "Unchanged across both orders" : "Manifest changed"),
              ),
          ),
        h.div.class("ap-columns").children(lane(h, first), lane(h, second)),
      )
  },
})

export const structuralLab: Explorable = {
  _tag: "Explorable",
  title: "Structural modes and pre-assembly validation",
  outcome:
    'Approve settles a standard order immediately. An escalated order waits for Confirm. Decoding "urgent" throws SchemaError before Statechart.make runs.',
  render: (h, key) => Structural(h, { key, props: {} }),
}
export const reviewerLab: Explorable = {
  _tag: "Explorable",
  title: "Runtime reviewer data across live instances",
  outcome:
    "PO-1042 and PO-1043 share one manifest. Assign changes the reviewer without changing the active leaf. Confirm settles the order with a receipt. A later Assign returns AlreadyTerminal.",
  render: (h, key) => Reviewers(h, { key, props: {} }),
}
