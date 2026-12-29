import { Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  activePath,
  anchors,
  type Anchor,
  type CombinatorId,
  combinators,
  isCommand,
  controls,
  dispatchPacking,
  evaluateCombinator,
  proof,
  startPacking,
} from "./composingQueries/packing.js"
import { styles } from "./composingQueries/styles.js"

const title = "Live Query Composition & Requirement Unions"
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("CompositionCursor")({}) {
  run = startPacking()
  anchor: Anchor = "Collecting"
  id: CombinatorId = "all-record"
}

type UI = SiteView<string>
function button(h: UI, id: string, label = id, enabled = true, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", id)
    .children(h.span(label))
}

function literal(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(literal).join(", ") + "]"
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, v]) => key + ": " + literal(v))
    return entries.length ? "{ " + entries.join(", ") + " }" : "{}"
  }
  return JSON.stringify(value)
}

function evaluation(h: UI, cursor: Cursor) {
  const { query, results, diagnostic, missing, branch } = evaluateCombinator(
    cursor.run.snapshot,
    cursor.id,
    cursor.anchor,
  )
  return h.div.class("cq-query").children(
    h.strong("Combinator"),
    h.div
      .class("cq-options")
      .attrs({ role: "group", "aria-label": "Combinator" })
      .children(combinators.map(({ id, label }) => button(h, id, label, true, cursor.id === id))),
    h.div.class("cq-expression").children(query.expression),
    h.div
      .class("cq-requirements")
      .children(
        h.strong("Query.Of requirements"),
        h.div(
          h.span("Strict (S): "),
          h.span.children(
            query.strict.length
              ? query.strict.map((name, i) =>
                  h.span.children(
                    i > 0 && " | ",
                    h.span.attr("data-ink", missing.includes(name) ? "error" : undefined).children(name),
                  ),
                )
              : "never",
          ),
        ),
        h.div(h.span("Optional (O): "), h.span(query.optional.join(" | ") || "never")),
      ),
    h.div
      .class("cq-verdict")
      .attrs({ role: "status", "aria-atomic": "true", "data-ink": diagnostic ? "error" : undefined })
      .children(
        h.strong(diagnostic ? "TypeScript" : "Selection.option"),
        diagnostic
          ? [
              h.div.class("cq-diagnostic").children(breakLongIdentifier(h, diagnostic)),
              h.div("at(" + cursor.anchor + ") cannot prove " + missing.join(" and ") + " active."),
            ]
          : h.div
              .class("cq-results")
              .children(
                results?.map((result, i) =>
                  h.div.children(
                    query.resultNames && h.small(query.resultNames[i]),
                    h.div
                      .attr("data-ink", Option.isSome(result) ? "ok" : "muted")
                      .children(
                        Option.isSome(result)
                          ? "Option.some(" + literal(result.value) + ")"
                          : "Option.none()",
                      ),
                  ),
                ),
              ),
        branch && h.small.class("cq-branch").children(branch),
      ),
  )
}

const Panel = Html.component({
  name: "ComposingQueries",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, event) => {
    const anchor = anchors.find((a) => a === event)
    const query = combinators.find((q) => q.id === event)
    if (anchor) cursor.anchor = anchor
    else if (query) cursor.id = query.id
    else if (event === "Reset") cursor.run = startPacking()
    else if (isCommand(event)) cursor.run = dispatchPacking(cursor.run, event)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const { snapshot } = cursor.run
    const path = activePath(snapshot)
    const { collecting, populated, ready } = controls(snapshot)
    return h.div
      .class("cq")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "composing-queries" })
      .children(
        h.div.class("cq-bar").children(
          h.div.class("cq-actions").children(
            h.div
              .class("cq-options")
              .attrs({ role: "group", "aria-label": "SetItems" })
              .children(
                button(h, "Populated", 'Items: ["label", "seal"]', collecting, populated),
                button(h, "Empty", "Items: []", collecting, collecting && !populated),
              ),
            button(h, "FinishPacking", "FinishPacking", collecting),
            button(h, "ReopenPacking", "ReopenPacking", ready),
            button(h, "Ship", "Ship", ready),
          ),
          h.div.class("cq-snapshot").children(
            h.div
              .class("cq-path")
              .attr("role", "status")
              .children(h.strong("Snapshot #" + snapshot.seq), h.div(path.join(" → "))),
            button(h, "Reset"),
          ),
        ),
        h.div.class("cq-workspace").children(
          h.div.class("cq-state").children(
            h.strong("Active states"),
            h.div.class("cq-tree").children(
              snapshot.states.map((state, i) =>
                h.div.key(path[i]!).children(
                  h.strong(path[i]),
                  Object.entries(state)
                    .filter(([key]) => key !== "_tag")
                    .map(([key, value]) => h.div(key + ": " + literal(value))),
                ),
              ),
            ),
            h.strong("Perspective anchor"),
            h.div
              .class("cq-options")
              .attrs({ role: "group", "aria-label": "Perspective anchor" })
              .children(anchors.map((a) => button(h, a, "at(" + a + ")", true, cursor.anchor === a))),
            h.div
              .class("cq-proof")
              .children("Provably active at anchor: ", h.div(proof(cursor.anchor).join(" | "))),
          ),
          evaluation(h, cursor),
        ),
      )
  },
})

export const composingQueriesExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
