import type { View } from "effect/ui"
import { Violation } from "@radiantops/motive"
import { Cause, Exit, Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { keys, project, start, step, type Members } from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Projection = ReturnType<typeof project>

function button(h: UI, command: string, label: string, enabled = true, key?: string, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-label": key && label + " " + key,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function outcome(member: Members[string]) {
  if (Option.isNone(member.exit)) return "None"
  const exit = member.exit.value
  return Exit.isSuccess(exit)
    ? "Some(Exit.succeed(" + JSON.stringify(exit.value) + "))"
    : "Some(Exit.fail(" + JSON.stringify(Cause.squash(exit.cause)) + "))"
}

function shortRef(ref: string) {
  return "[" + ref.split(",").slice(-3).join(",")
}

function record(members: Members) {
  const rows = Object.entries(members).map(
    ([key, member]) => key + ": { ref: " + shortRef(member.ref) + ", exit: " + outcome(member) + " }",
  )
  return rows.length ? "{\n  " + rows.join(",\n  ") + "\n}" : "{}"
}

function nested(value: Projection["optional"]) {
  if (Option.isNone(value)) return "None"
  return Option.isNone(value.value) ? "Some(None)" : "Some(Some(" + record(value.value.value) + "))"
}

function lenses(h: UI, { strict, optional, watching, members }: Projection) {
  const mounted = members ? "mounted" : "unmounted"
  const violation = strict instanceof Violation
  return h.div
    .class("fv-pair", "fv-lenses")
    .attr("role", "status")
    .children(
      h.div.class("fv-lens").children(
        h.strong("Strict"),
        h.code("at(Watching) · Query.each"),
        h.div
          .class("fv-path")
          .children(
            Option.isNone(watching) ? "Watching absent → query skipped" : "Watching present → " + mounted,
          ),
        h.code
          .class("fv-value")
          .attr("data-error", String(violation))
          .children(
            violation && "Throws ",
            h.b(violation ? String(strict._tag) : Option.isNone(strict) ? "None" : "Some("),
            violation && h.wbr,
            violation ? '("' + strict.detail + '")' : Option.isSome(strict) && record(strict.value),
            !violation && Option.isSome(strict) && h.b(")"),
          ),
      ),
      h.div
        .class("fv-lens")
        .children(
          h.strong("Optional"),
          h.code("at(Workspace) · Query.option"),
          h.div
            .class("fv-path")
            .children(
              Option.isNone(optional)
                ? "Workspace absent → query skipped"
                : "Workspace present → " + mounted,
            ),
          h.code
            .class("fv-value")
            .children(
              h.b(Option.isNone(optional) ? "None" : "Some("),
              Option.isSome(optional) && h.em(Option.isNone(optional.value) ? "None" : "Some("),
              members && record(members),
              members && h.em(")"),
              Option.isSome(optional) && h.b(")"),
            ),
        ),
    )
}

function roster(h: UI, view: Projection): View.Content<string>[] {
  const { members, before, snapshot } = view
  const running = snapshot._tag === "Running"
  return [
    h.div.class("fv-pair", "fv-roster").children(
      keys.map((key) => {
        const member = members?.[key]
        const pending = !!member && Option.isNone(member.exit)
        const changed = member && before?.[key] && member.ref !== before[key].ref
        const suffix = key === "guide" ? "" : "-spec"
        return h.div
          .class("fv-member")
          .key(key)
          .children(
            h.div
              .class("fv-key")
              .children(
                h.strong(key),
                h.span(member ? "Mounted" : members ? "Key absent" : "Unmounted"),
                member &&
                  h.code
                    .attr("data-new", String(!!changed))
                    .children(changed ? "New ref " : "ref ", shortRef(member.ref)),
              ),
            h.code
              .class("fv-exit")
              .children(
                member ? "exit: " + outcome(member) : members ? "No entry for " + key : "Family unmounted",
              ),
            h.div
              .class("fv-buttons")
              .children(
                button(h, "finish-" + key, "Finish", pending, key),
                button(h, "fail-" + key, "Fail", pending, key),
                button(h, "replace" + suffix, "Replace", !!member, key),
                member
                  ? button(h, "remove" + suffix, "Remove", true, key)
                  : button(h, "add-" + key, "Add", !!members, key),
              ),
          )
      }),
    ),
    h.div
      .class("fv-controls")
      .children(
        view.paused ? button(h, "resume", "Resume empty", running) : button(h, "pause", "Pause", running),
        button(h, "interrupt", "Interrupt", running),
        button(h, "reset", "Reset"),
      ),
  ]
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("WatcherCursor")({}) {
  run = start()
}
const title = "Watchers in the current snapshot"
const Panel = Html.component({
  name: "FamilyViews",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.run = step(cursor.run, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const view = project(cursor.run)
    const { snapshot, members, watching, current, counted } = view
    const interrupted = snapshot._tag === "Interrupted"
    const size = Object.keys(members ?? {}).length
    const drift = current !== undefined && counted !== current
    return h.div
      .class("fv")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "family-views" })
      .children(
        h.div
          .class("fv-presets")
          .attrs({ role: "group", "aria-label": "Start with a fresh snapshot" })
          .children(
            button(h, "populated", "Populated", true, undefined, !!members && size > 0),
            button(h, "empty", "Active empty", true, undefined, !!members && !size),
            button(h, "paused", "Paused", true, undefined, view.paused && !interrupted),
            button(h, "interrupted", "Interrupted", true, undefined, interrupted),
          ),
        h.div
          .class("fv-snapshot")
          .attr("role", "status")
          .children(
            h.strong("Snapshot #" + snapshot.seq),
            h.b.attr("data-error", String(interrupted)).children(snapshot._tag),
            h.div.children(
              h.code("data"),
              snapshot.configuration.map((path) => path || snapshot.chartName).join(" → "),
              interrupted && " (retained)",
            ),
            h.div.children(
              h.code("work"),
              members ? "Watchers mounted (" + size + ")" : "Watchers unmounted",
            ),
          ),
        lenses(h, view),
        roster(h, view),
        h.div
          .class("fv-totals")
          .attrs({ "data-drift": String(drift), role: "status" })
          .children(
            h.div.children("Settled now", h.strong(String(current ?? "Unmounted"))),
            h.div.children("Settled in the trace", h.strong(String(counted))),
            drift && h.span("The trace still counts watchers that have been replaced or removed."),
          ),
        h.details.class("fv-detail").children(
          h.summary("Compare anchors and inspect full refs"),
          h.code("Selection.option(watcherView, snap)"),
          h.code(
            view.strict instanceof Violation
              ? view.strict.message
              : Option.isNone(view.strict)
                ? "None"
                : "Some(" + record(view.strict.value) + ")",
          ),
          h.code("Selection.option(workspaceView, snap)"),
          h.code(nested(view.optional)),
          h.code.children("at(Watching).select(", h.wbr, "Query.optionEach(Watchers))"),
          h.code(nested(watching)),
          members &&
            Object.entries(members).map(([key, member]) =>
              h.div
                .class("fv-ref")
                .key(key)
                .children(h.strong(key + ".ref"), h.code(member.ref)),
            ),
        ),
      )
  },
})

export const familyViewsLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Compare strict and optional reads of the same snapshot, then replace a finished watcher.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
