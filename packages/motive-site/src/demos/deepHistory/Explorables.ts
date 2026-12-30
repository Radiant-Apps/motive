import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { compare, Draft, initial, preview } from "./model.js"
import { inspectReview, sendReview, startReview } from "./review.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Lane = ReturnType<typeof compare>["full"]["result"]

function button(h: UI, command: string, label: string, selected?: boolean, disabled = false) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": selected === undefined ? undefined : selected ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function field(h: UI, name: string, value: string, disabled: boolean) {
  return h.label.key(name).children(
    name,
    h.input
      .attrs({ name, type: "text", autocomplete: "off", spellcheck: "false" })
      .disabled(disabled)
      .value(disabled ? "" : value)
      .on("input", ({ value }) => name + ":" + value),
  )
}

function table(h: UI, lanes: (Lane | undefined)[]) {
  const row = (label: string, draw: (lane: Lane) => View.Content<string> | string) =>
    h.tr
      .key(label)
      .attr("data-row", label)
      .children(
        h.th.attr("scope", "row").children(breakIdentifier(h, label, true)),
        lanes.map((lane) => h.td(lane ? draw(lane) : label === "Active tree" ? "Unavailable" : "N/A")),
      )
  const quote = (value?: string) => (value === undefined ? "None" : JSON.stringify(value))
  return h.table.attr("aria-label", "Resume and fork results").children(
    h.thead(
      h.tr(
        h.th.attr("scope", "col").children("Editor"),
        ["Shallow resume", "Deep resume", "Checkpoint fork"].map((label) =>
          h.th.attr("scope", "col").children(label),
        ),
      ),
    ),
    h.tbody(
      row("Active tree", ({ tree }) => h.div.class("dh-tree").children(tree.map((tag) => h.span(tag)))),
      row("Body.bodyText", ({ body }) => h.strong(quote(body))),
      row("Editor.entries", ({ entries, delta }) => h.span(String(entries), " (+" + delta + ")")),
      row("Autosave.ref", ({ generation, same }) =>
        generation === undefined ? "None" : h.span(h.strong(same ? "Same" : "New"), " · #" + generation),
      ),
      row("seq", ({ seq }) => String(seq)),
      row("Workspace.workspaceLabel", ({ workspace }) => quote(workspace)),
      row("Editing.draftTitle", ({ title }) => quote(title)),
      row("snapshot.history", ({ history }) => history.join(" → ") || "None"),
      row("Autosave", ({ duration, left, same }) =>
        duration
          ? h.div
              .class("dh-clock")
              .children(
                h.strong(left ? left + " s" : "Fired"),
                h.span
                  .attr("aria-hidden", "true")
                  .children(h.i.style({ width: (left / duration) * 100 + "%" })),
                h.small(same ? "Fork resets the clock" : "Rearmed on entry"),
              )
          : "Unarmed",
      ),
    ),
  )
}

const title = "Resume the same draft three ways"
const Bench = Html.component({
  name: "DeepHistoryBench",
  props: Schema.Struct({}),
  model: Schema.Struct({ draft: Draft, shallow: Schema.Boolean, raw: Schema.Boolean }),
  message: Schema.String,
}).make({
  init: () => ({ draft: initial, shallow: false, raw: false }),
  update: ({ model }, command) => {
    const { draft } = model
    const change = (patch: Partial<typeof draft>) => ({
      ...model,
      draft: { ...draft, seconds: 0, fire: false, restart: false, ...patch },
    })
    switch (command) {
      case "reset":
        return { draft: initial, shallow: false, raw: false }
      case "first":
      case "recorded":
        return change({ first: command === "first" })
      case "restart":
        return change({ restart: true })
      case "short":
      case "full":
        return { ...model, shallow: command === "short" }
      case "ids":
        return { ...model, raw: !model.raw }
      case "10":
      case "18":
        return { ...model, draft: { ...draft, seconds: draft.seconds + Number(command) } }
      case "fire":
        return { ...model, draft: { ...draft, fire: true } }
      case "rewind":
        return { ...model, draft: { ...draft, seconds: 0, fire: false } }
    }
    const name = command.slice(0, command.indexOf(":"))
    const value = command.slice(name.length + 1)
    if (name === "elapsed") return change({ elapsed: Number(value) })
    return change({ [name]: value })
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { draft, shallow, raw }) {
    const { full, short, saved, fork, recovered, due } = compare(draft)
    const { paused, result } = full
    const shown = shallow ? short : full
    const { first } = draft
    const stopped = !result.left
    return h.div
      .class("dh-lab")
      .attrs({ "data-explorable": "resume-bench", role: "group", "aria-label": title })
      .children(
        h.div
          .class("dh-bar")
          .children(
            button(h, "recorded", "After first pause", !first),
            button(h, "first", "Before first exit", first),
            button(h, "reset", "Reset"),
          ),
        h.div
          .class("dh-fields")
          .children(
            field(h, "workspaceLabel", draft.workspaceLabel, first),
            field(h, "draftTitle", draft.draftTitle, first),
            field(h, "bodyText", draft.bodyText, first),
          ),
        h.div.class("dh-origin").children(
          h.div.class("dh-group").children(
            "Before pause",
            [0, 12, 25].map((n) => button(h, "elapsed:" + n, n + " s", draft.elapsed === n, !saved)),
          ),
          h.div(
            saved
              ? [
                  "Body #" + saved.seq,
                  " → Paused #" + paused.seq,
                  !paused.timers.length && " · Autosave cancelled",
                ]
              : "Paused #" + paused.seq + " · No saved draft yet",
          ),
        ),
        h.details.class("dh-json").children(
          h.summary("snapshot.history", h.span(shown.result.history.join(" → ") || "Empty")),
          h.div
            .class("dh-group")
            .children(
              button(h, "short", "Shallow", shallow),
              button(h, "full", "Deep", !shallow),
              button(h, "ids", "Show wire IDs", raw),
            ),
          h.pre(
            h.code(
              preview(shown.paused, shown.history, raw)
                .split(/(?<=[./])/u)
                .flatMap((part, i) => (i ? [h.wbr, part] : [part])),
            ),
          ),
        ),
        first &&
          h.div
            .class("dh-note")
            .children(
              "Both bookmarks fall back to Browsing. Editing has never been active, so there’s no draft checkpoint to fork.",
            ),
        table(h, [short.result, result, fork]),
        h.div
          .class("dh-bar dh-time")
          .children(
            button(h, "10", "+10 s", undefined, stopped),
            button(h, "18", "+18 s", undefined, stopped),
            button(h, "fire", "Fire Autosave", undefined, stopped),
            button(h, "rewind", "Reset clock", undefined, first || !(draft.fire || draft.seconds)),
          ),
        h.div
          .class("dh-note")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            saved
              ? [
                  "At #" +
                    saved.seq +
                    ", the fork gets " +
                    fork?.duration +
                    " s. A server recovering that same checkpoint keeps the deadline with " +
                    recovered +
                    " s left.",
                  h.strong(
                    " Simulator " +
                      (result.left ? result.left + " s" : "fired") +
                      " · Server " +
                      (due ? due + " s" : "fired"),
                  ),
                ]
              : "Both resumes entered " + result.tree.at(-1) + " without arming Autosave.",
          ),
        h.div
          .class("dh-restart")
          .children(
            button(h, "restart", "Simulate restart while paused", undefined, first),
            h.div
              .attr("role", "status")
              .children(
                draft.restart
                  ? [
                      "Snapshot.validate passed. ",
                      h.strong("wire.history intact"),
                      " · " + result.history.join(" → "),
                    ]
                  : "Reload the paused JSON checkpoint before sending Resume.",
              ),
          ),
        saved &&
          h.details
            .class("dh-json")
            .children(
              h.summary("Autosave references at entry"),
              h.dl(
                ["Checkpoint", "Shallow", "Deep", "Fork"].map((name, i) =>
                  h.div
                    .key(name)
                    .children(
                      h.dt(name),
                      h.dd(h.code([saved.timers[0]?.ref, short.result.ref, result.ref, fork?.ref][i])),
                    ),
                ),
              ),
            ),
      )
  },
})

export const bench: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Compare the active tree, saved fields, entry count, and Autosave timer when you resume a draft or fork its checkpoint.",
  render: (h, key) => Bench(h, { key, props: {} }),
}

class Review extends Schema.Class<Review, { readonly brand: unique symbol }>("Review")({}) {
  run = startReview()
  branch?: "ResumeDeep" | "ResumeShallow"
}
const reviewTitle = "Resume both review regions"
const Regions = Html.component({
  name: "DeepHistoryRegions",
  props: Schema.Struct({}),
  model: Schema.Struct({ review: Review, revision: Schema.Int }),
  message: Schema.Literals(["Approve", "Read", "Pause", "ResumeDeep", "ResumeShallow", "reset"]),
  restore: false,
}).make({
  init: () => ({ review: new Review(), revision: 0 }),
  update: ({ model: { review, revision } }, command) => {
    if (command === "reset") return { review: new Review(), revision: revision + 1 }
    if (command === "ResumeDeep" || command === "ResumeShallow") review.branch = command
    else review.run = sendReview(review.run, command)
    return { review, revision: revision + 1 }
  },
  view(h, { review: { run, branch } }) {
    const base = inspectReview(run)
    const control = (
      command: "Approve" | "Read" | "Pause" | "ResumeDeep" | "ResumeShallow" | "reset",
      label: string,
      disabled = false,
    ) =>
      h.button
        .key(command)
        .attrs({
          type: "button",
          "data-command": command,
          "aria-pressed": command.startsWith("Resume")
            ? branch === command
              ? "true"
              : "false"
            : undefined,
        })
        .disabled(disabled)
        .on("click", command)
        .children(label)
    const result = branch && inspectReview(sendReview(run, branch))
    const display = result || base
    return h.div
      .class("dh-lab")
      .attrs({ "data-explorable": "review-regions", role: "group", "aria-label": reviewTitle })
      .children(
        h.div
          .class("dh-bar")
          .children(
            control("Approve", "Approve Legal", base.legal !== "Waiting"),
            control("Read", "Advance Editorial", base.editorial !== "Waiting"),
            control("Pause", "Pause", base.paused),
            control("reset", "Reset"),
          ),
        h.div
          .class("dh-regions")
          .attr("role", "status")
          .children(
            h.div(h.small("Legal"), h.strong(display.legal ?? "Paused")),
            h.div(h.small("Editorial"), h.strong(display.editorial ?? "Paused")),
            h.div(
              h.small("State.done(Legal)"),
              h.strong(String(display.completions), display.completions === 1 ? " time" : " times"),
            ),
          ),
        h.div
          .class("dh-bar")
          .children(
            control("ResumeDeep", "Resume via Deep", !base.paused),
            control("ResumeShallow", "Resume via Shallow", !base.paused),
          ),
        h.div
          .class("dh-note")
          .attr("role", "status")
          .children(
            result
              ? "From pause #" +
                  base.seq +
                  " to #" +
                  result.seq +
                  ". " +
                  (result.completions > base.completions
                    ? "Re-entering Approved raised State.done(Legal) again."
                    : "No new Legal completion.")
              : base.paused
                ? "Compare both routes from the same pause at #" + base.seq + "."
                : "Advance one or both regions, then pause the review.",
          ),
      )
  },
})

export const regions: Explorable = {
  _tag: "Explorable",
  title: reviewTitle,
  outcome:
    "Deep history restores Approved and InReview together. Returning to Approved raises State.done(Legal) again.",
  render: (h, key) => Regions(h, { key, props: {} }),
}
