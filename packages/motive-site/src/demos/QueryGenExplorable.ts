import { Selection } from "@radiantops/motive"
import { Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../components/CodeFrame.js"
import { breakIdentifier, breakLongIdentifier, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { invoiceExample, siblingExample } from "./queryGen/examples.js"
import {
  anchors,
  Approved,
  Blocked,
  Drafting,
  dispatchInvoice,
  evaluateQueryAtAnchor,
  proofs,
  queryIds,
  querySpecs,
  selectRemainingBudget,
  startInvoice,
  type Anchor,
  type QueryId,
  type Run,
} from "./queryGen/invoice.js"
import { styles } from "./queryGen/styles.js"

const title = "Query.gen Requirements, Reuse, and Sibling Proofs"
const commands = ["AddLine", "Hold", "Resume", "Approve"] as const
const labels = {
  AddLine: "AddLine (+$350)",
  Hold: 'Hold ("Missing PO")',
  Resume: "Resume ($450, 2 lines)",
  Approve: "Approve",
}
const Message = Schema.Union([
  Schema.TaggedStruct("Send", { action: Schema.Literals(commands) }),
  Schema.TaggedStruct("Query", { id: Schema.Literals(queryIds) }),
  Schema.TaggedStruct("Anchor", { value: Schema.Literals(anchors) }),
  Schema.TaggedStruct("Reset", {}),
])
type UI = SiteView<typeof Message.Type>

// The server draws the same first snapshot without serializing the simulator.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("QueryGenCursor")({}) {
  run = startInvoice()
  queryId: QueryId = "canApprove"
  anchor: Anchor = "Drafting"
  lastOutcome: "Initial" | ReturnType<typeof dispatchInvoice>["lastOutcome"] = "Initial"
}

function bar(h: UI, { run: { snapshot }, lastOutcome }: Cursor) {
  const draft = Option.isSome(snapshot.at(Drafting))
  const blocked = Option.isSome(snapshot.at(Blocked))
  return h.div.class("qg-bar").children(
    h.div.class("qg-actions").children(
      commands.map((action) =>
        h.button
          .key(action)
          .attrs({ type: "button", "data-command": action })
          .disabled(action === "Resume" ? !blocked : !draft)
          .on("click", { _tag: "Send", action })
          .children(labels[action]),
      ),
    ),
    h.div.class("qg-feedback").children(
      h.div
        .class("qg-status")
        .attrs({ role: "status", "data-outcome": lastOutcome })
        .children(
          h.code("Snapshot #" + snapshot.seq),
          " ",
          h.strong(lastOutcome === "Refused" ? "Refused: canApprove returned false" : lastOutcome),
        ),
      " ",
      h.button
        .attrs({ type: "button", "data-command": "Reset" })
        .on("click", { _tag: "Reset" })
        .children("Reset"),
    ),
  )
}

function tree(h: UI, snapshot: Run["snapshot"]) {
  const remaining = Selection.option(selectRemainingBudget, snapshot)
  return h.div.class("qg-tree").children(
    snapshot.active.map((index) => {
      const node = snapshot.program.nodes[index]!
      const fields =
        node.tag === "Approved" ? Option.getOrThrow(snapshot.at(Approved)).value : snapshot.data[index]!
      return h.div
        .key(node.tag)
        .class("qg-node")
        .children(
          h.strong(node.tag),
          node.tag === "Approved" && h.small("Produced by approvalRecord"),
          Object.entries(fields)
            .filter(([key]) => key !== "_tag")
            .map(([key, value]) =>
              h.div.class("qg-field").children(h.span(key), " ", h.code(JSON.stringify(value))),
            ),
        )
    }),
    Option.isSome(remaining) &&
      h.div
        .class("qg-balance")
        .attr("data-over", String(remaining.value < 0))
        .children(
          h.code("remainingBudget"),
          " ",
          h.strong(
            remaining.value < 0 ? "$" + -remaining.value + " over" : "$" + remaining.value + " left",
          ),
        ),
  )
}

function states(h: UI, { run, anchor }: Cursor) {
  return h.div.class("qg-states").children(
    h.h3("Live states"),
    tree(h, run.snapshot),
    h.h3("Selection anchor"),
    h.div
      .class("qg-anchors")
      .attrs({ role: "group", "aria-label": "Selection anchor" })
      .children(
        anchors.map((value) =>
          h.button
            .key(value)
            .attrs({
              type: "button",
              "aria-pressed": anchor === value ? "true" : "false",
              "data-anchor": value,
            })
            .on("click", { _tag: "Anchor", value })
            .children(h.code("at(" + value + ")")),
        ),
      ),
    h.div.class("qg-proof").children("Provably active: ", h.code(proofs[anchor].join(" | "))),
  )
}

// Use the same declarations as the two copyable, compiler-checked examples.
function querySource(h: UI, id: QueryId) {
  const example = id === "blockedReason" ? siblingExample : invoiceExample
  const start = example.indexOf("const " + id + " = Query.gen")
  const code = example.slice(start, example.indexOf("\n})", start) + 3)
  return h.pre.class("qg-source", "ms-source").children(
    tokenizeTypeScript(code).map((line, i) =>
      h.span.children(
        i > 0 ? "\n" : "",
        line.map((token) => h.span.attr("data-token", token.kind).children(token.text)),
      ),
    ),
  )
}

function inspect(h: UI, { run, queryId, anchor }: Cursor) {
  const spec = querySpecs[queryId]
  const result = evaluateQueryAtAnchor(run.snapshot, queryId, anchor)
  const call = "InvoiceChart.at(" + anchor + ").select(" + queryId + ")"
  const runUpdate = Option.isSome(run.snapshot.at(Drafting))
    ? "Click AddLine (+$350)"
    : Option.isSome(run.snapshot.at(Blocked))
      ? "Resume Drafting (or Reset) and click AddLine (+$350)"
      : "Reset and click AddLine (+$350)"
  return h.div.class("qg-inspector").children(
    h.h3("Query.gen inspector"),
    h.div
      .class("qg-queries")
      .attrs({ role: "group", "aria-label": "Query" })
      .children(
        queryIds.map((id) =>
          h.button
            .key(id)
            .attrs({ type: "button", "aria-pressed": queryId === id ? "true" : "false", "data-query": id })
            .on("click", { _tag: "Query", id })
            .children(h.code(id), " ", h.small(querySpecs[id].role)),
        ),
      ),
    h.div
      .class("qg-verdict")
      .attrs({ role: "status", "data-valid": String(!result.diagnostic) })
      .children(
        result.value
          ? [
              h.strong(
                h.span.attr("aria-hidden", "true").children("✓"),
                " Type checks at ",
                h.code(breakIdentifier(h, call)),
              ),
              " ",
              h.div.children("Selection.option", result.branch && " · " + result.branch),
              " ",
              h.code(
                Option.isNone(result.value)
                  ? "Option.none()"
                  : "Option.some(" + JSON.stringify(result.value.value, null, 2) + ")",
              ),
            ]
          : [
              h.strong(
                h.span.attr("aria-hidden", "true").children("✕"),
                " Type error at ",
                h.code(breakIdentifier(h, call)),
              ),
              " ",
              h.code(breakLongIdentifier(h, result.diagnostic)),
              " ",
              h.div(
                spec.event
                  ? "A selection has no AddLine event. " + runUpdate + " to run the update."
                  : "at(" +
                      anchor +
                      ") cannot prove " +
                      result.missing +
                      " is active. Try at(" +
                      result.missing +
                      ").",
              ),
            ],
      ),
    h.dl.class("qg-channels").children(
      h.dt("Strict (S)"),
      h.dd(
        h.code(
          spec.strict.flatMap((name, i) => [
            i > 0 ? " | " : "",
            h.span.attr("data-missing", String(name === result.missing)).children(name),
          ]),
        ),
      ),
      h.dt("Optional (O)"),
      h.dd(h.code(spec.optional?.join(" | ") ?? "never")),
      h.dt("Event (E)"),
      h.dd(h.code.attr("data-missing", String(!!spec.event)).children(spec.event ?? "never")),
      h.dt("Plugged into"),
      h.dd(
        spec.use && h.code(breakIdentifier(h, spec.use)),
        Object.keys(spec.selections).map((name) =>
          h.code(breakIdentifier(h, "at(" + name + ").select(" + queryId + ")")),
        ),
      ),
    ),
    querySource(h, queryId),
  )
}

const Panel = Html.component({
  name: "QueryGenExplorable",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Message,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, message) => {
    switch (message._tag) {
      case "Reset":
        return { cursor: new Cursor(), revision: revision + 1 }
      case "Send":
        Object.assign(cursor, dispatchInvoice(cursor.run, message.action))
        break
      case "Query":
        cursor.queryId = message.id
        break
      case "Anchor":
        cursor.anchor = message.value
        break
    }
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    return h.div
      .class("qg-instrument")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "query-gen" })
      .children(bar(h, cursor), h.div.class("qg-pair").children(states(h, cursor), inspect(h, cursor)))
  },
})

export const queryGenExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
