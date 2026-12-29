import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import { inspectVault, sendVault, startVault } from "./vaultChart.js"
import { styles } from "./styles.js"

const title = "on(...) Dispatch & Producer Lab"

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("VaultCursor")({}) {
  current = startVault()
}

const Panel = Html.component({
  name: "VaultDispatch",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, event) => {
    cursor.current = event === "Reset" ? startVault() : sendVault(cursor.current, event)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const frame = inspectVault(cursor.current)
    const { outcome, command, winner, declined } = frame
    const refused = outcome === "Refused"
    return h.div
      .class("on-lab")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "on" })
      .children(
        h.div.class("on-controls").children(
          frame.controls.map(({ id, payload }) =>
            h.button
              .key(id)
              .attrs({
                type: "button",
                "data-command": id,
                "data-primary": id === (command ?? "Unlock") ? "" : undefined,
              })
              .on("click", id)
              .children(id, payload && h.small(payload)),
          ),
          h.button
            .attrs({ type: "button", "data-command": "Reset" })
            .on("click", "Reset")
            .children("Reset"),
        ),
        h.div.class("on-panels").children(
          h.div.class("on-tree").children(
            h.h3("Active states and data"),
            frame.tree.map(({ tag, depth, fields }) =>
              h.div.key(tag).attr("data-depth", String(depth)).children(h.strong(tag), h.code(fields)),
            ),
          ),
          h.div
            .class("on-rules")
            .children(
              h.table.children(
                h.caption("Rules on ", h.code(frame.rules[0]!.source)),
                h.tbody(
                  frame.rules.map(({ code, selected }) =>
                    h.tr
                      .key(code)
                      .children(
                        h.td(
                          h.div
                            .attr("data-winner", selected ? "" : undefined)
                            .children(h.code(code), selected && h.strong("Matched")),
                        ),
                      ),
                  ),
                ),
              ),
            ),
        ),
        h.div
          .class("on-step")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.div
              .class("on-result")
              .children(
                command && h.code(command),
                h.strong.attr("data-outcome", outcome ?? "Ready").children(outcome ?? "Ready"),
                h.code
                  .class("on-seq")
                  .children("Seq ", command && String(frame.before) + " → ", String(frame.after)),
                winner && h.span(winner.form),
                refused && h.span("No enabled rule on active states"),
              ),
            winner &&
              !frame.rules.some((rule) => rule.selected) &&
              h.div
                .class("on-match")
                .children("Matched on ", h.strong(winner.source), " ", h.code(winner.code)),
            refused &&
              h.div
                .class("on-reason")
                .children(
                  declined
                    ? "The Unlock guard returned false. The complement excludes Unlock, even when its sibling declines."
                    : "No active state listens for " + command + ".",
                ),
            command
              ? h.div
                  .class("on-changes")
                  .children(
                    h.span("Exited ", h.code(frame.exits.join(", ") || "none")),
                    h.span("Entered ", h.code(frame.entries.join(", ") || "none")),
                  )
              : h.div(
                  "Try Ping while Sealed. Then send Unlock, Ping and Unlock again. Compare the exits and entries.",
                ),
          ),
      )
  },
})

export const onExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
