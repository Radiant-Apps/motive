import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import { savedEditors, startEditors } from "./editor.js"
import { styles } from "./styles.js"

function instrument(lab: "comparison" | "priority", title: string, outcome: string): Explorable {
  const compare = lab === "comparison"
  const columns = [
    ["Sibling rule", "Overview", ""],
    ["Internal descendant", "Workspace", ""],
    ["Re-entering descendant", "Workspace", ".reenter()"],
  ] as const
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("EditorCursor/" + lab)({}) {
    current = startEditors(lab)
  }
  const Panel = Html.component({
    name: "Editor-" + lab,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.Literals(["SelectProfile", "ToggleLock", "Reset"]),
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      cursor.current =
        command === "Reset" ? savedEditors(lab) : cursor.current.map((editor) => editor.send(command))
      return { cursor, revision: revision + 1 }
    },
    head: () => (compare ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      const frames = cursor.current
      const first = frames[0]!
      const lock = first.locked ?? first.priorLock
      type Frame = typeof first
      function work({ ref, revision, lifetime }: Frame["timer"]) {
        return h.span
          .class("ed-ref")
          .attr("title", ref)
          .children(h.code("gen " + revision), h.strong.attr("data-life", lifetime).children(lifetime))
      }
      function row(label: string, cell: (frame: Frame) => ReturnType<typeof work> | string) {
        return h.tr
          .key(label)
          .attr("data-field", label)
          .children(
            h.th
              .attr("scope", "row")
              .children(label === "Workspace.draft" ? ["Workspace.", h.wbr, "draft"] : label),
            frames.map((frame) => h.td(cell(frame))),
          )
      }
      return h.div
        .class("ed-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": "editor-" + lab })
        .children(
          h.div.class("ed-actions").children(
            !compare &&
              h.button
                .attrs({
                  type: "button",
                  "data-command": "ToggleLock",
                  "aria-pressed": lock ? "true" : "false",
                })
                .disabled(first.locked === undefined)
                .on("click", "ToggleLock")
                .children("Overview lock: " + (lock ? "On" : "Off")),
            h.button
              .attrs({ type: "button", "data-command": "SelectProfile" })
              .on("click", "SelectProfile")
              .children(
                compare && first.event === "SelectProfile"
                  ? "Send SelectProfile again"
                  : "Send SelectProfile",
              ),
            h.button
              .attrs({ type: "button", "data-command": "Reset" })
              .on("click", "Reset")
              .children(compare ? "Reset to saved draft" : "Reset"),
          ),
          h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
            h.div
              .class("ed-path")
              .children(
                h.code(first.active.join(" → ")),
                h.span
                  .class("ed-event")
                  .children(
                    "Event: ",
                    h.code(first.event),
                    !compare && first.owner && [" · Rule: ", h.code(first.owner)],
                  ),
              ),
            h.table.attr("aria-label", title).children(
              compare &&
                h.thead(
                  h.tr(
                    h.th.attr("scope", "col").children("Rule"),
                    columns.map(([name, owner, suffix]) =>
                      h.th
                        .attr("scope", "col")
                        .children(
                          h.span(name),
                          h.code
                            .class("ed-rule")
                            .children(owner + ": on(", h.wbr, "SelectProfile, Profile)", h.wbr, suffix),
                        ),
                    ),
                  ),
                ),
              h.tbody(
                row("Outcome", (f) => h.span.attr("data-outcome", f.outcome).children(f.outcome)),
                row("Winning rule owner", (f) => f.owner ?? "none"),
                row("Retained domain", (f) =>
                  h.span.attr("data-domain", f.domain ?? "none").children(f.domain ?? "none"),
                ),
                row("Exited", (f) => f.exits.join(" → ") || "none"),
                row("Entered", (f) => f.entries.join(" → ") || "none"),
                row("Workspace.draft", (f) =>
                  h.span.attr("data-changed", String(f.draftChanged)).children(JSON.stringify(f.draft)),
                ),
                row("Workspace entries", (f) =>
                  h.span.attr("data-changed", String(f.countChanged)).children(String(f.count)),
                ),
                row("DraftTimer", (f) => work(f.timer)),
                row("AutosaveSync", (f) => work(f.activity)),
              ),
            ),
          ),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const comparison = instrument(
  "comparison",
  "Same-Snapshot Exit-Domain Comparator",
  "Once you are in Profile, sending SelectProfile again returns Refused because Overview is no longer active and nothing above Profile handles it.",
)
export const priority = instrument(
  "priority",
  "Leaf Rule vs. Ancestor Rule Priority Lab",
  "When Overview is unlocked, Overview's rule wins and lookup stops before reaching Workspace.",
)
