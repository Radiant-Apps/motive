import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { compare, Draft, initial, preview, restartDraft } from "./model.js"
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

function field(h: UI, name: string, value: string) {
  return h.label.key(name).children(
    name,
    h.input
      .attrs({ name, type: "text", autocomplete: "off", spellcheck: "false" })
      .value(value)
      .on("input", ({ value }) => name + ":" + value),
  )
}

function table(h: UI, lanes: (Lane | undefined)[], due: number | undefined) {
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
      row("seq", ({ seq }) => String(seq)),
      row("Autosave.ref", ({ generation, same }) =>
        generation === undefined ? "None" : h.span(h.strong(same ? "Same" : "New"), " · #" + generation),
      ),
      row("Autosave", ({ duration, left, same }) =>
        duration
          ? h.div
              .class("dh-clock")
              .children(
                h.strong(left ? (same ? "Sim " : "") + left + " s" : same ? "Sim fired" : "Fired"),
                h.span
                  .attr("aria-hidden", "true")
                  .children(h.i.style({ width: (left / duration) * 100 + "%" })),
                same
                  ? h.small.attr("role", "status").children("Server ", due ? due + " s" : "fired")
                  : h.small("Rearmed on entry"),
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
      draft: { ...draft, seconds: 0, fire: false, ...patch },
    })
    switch (command) {
      case "reset":
        return { draft: initial, shallow: false, raw: false }
      case "first":
      case "recorded":
        return change({ first: command === "first" })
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
    const { full, short, saved, fork, due } = compare(draft)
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
            saved &&
              h.small(
                "Body #" + saved.seq + " → Paused #" + paused.seq,
                !paused.timers.length && " · Autosave cancelled",
              ),
            button(h, "reset", "Reset"),
          ),
        saved &&
          h.div
            .class("dh-fields")
            .children(
              field(h, "workspaceLabel", draft.workspaceLabel),
              field(h, "draftTitle", draft.draftTitle),
              field(h, "bodyText", draft.bodyText),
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
          h.pre
            .attrs({
              tabindex: raw ? "0" : undefined,
              "aria-label": "Saved history",
              "data-wire": raw ? "true" : undefined,
            })
            .children(h.code(preview(shown.paused, shown.history, raw))),
        ),
        first &&
          h.div
            .class("dh-note")
            .children(
              "Both bookmarks fall back to Browsing. Editing has never been active, so there’s no draft checkpoint to fork.",
            ),
        table(h, [short.result, result, fork], due),
        saved &&
          h.div.class("dh-bar dh-time").children(
            h.div.class("dh-group").children(
              "Before pause",
              [0, 12, 25].map((n) => button(h, "elapsed:" + n, n + " s", draft.elapsed === n)),
            ),
            h.div
              .class("dh-group")
              .children(
                button(h, "10", "+10 s", undefined, stopped),
                button(h, "18", "+18 s", undefined, stopped),
                button(h, "fire", "Fire Autosave", undefined, stopped),
                button(h, "rewind", "Reset clock", undefined, !(draft.fire || draft.seconds)),
              ),
          ),
        saved &&
          h.div
            .class("dh-note")
            .attr("role", "status")
            .children(
              "The simulator fork starts a full " +
                fork?.duration +
                " s countdown. A server recovering checkpoint #" +
                saved.seq +
                " keeps the original deadline.",
              draft.fire && " You fired Autosave manually in the simulator.",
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

const reviewTitle = "Resume both review regions"
const Regions = Html.component({
  name: "DeepHistoryRegions",
  props: Schema.Struct({}),
  model: Schema.Struct({
    steps: Schema.Array(Schema.Literals(["Approve", "Read", "Pause"])),
    branch: Schema.NullOr(Schema.Literals(["ResumeDeep", "ResumeShallow"])),
  }),
  message: Schema.Literals(["Approve", "Read", "Pause", "ResumeDeep", "ResumeShallow", "reset"]),
}).make({
  init: () => ({ steps: ["Approve", "Read"], branch: null }),
  update: ({ model }, command) => {
    if (command === "reset") return { steps: [], branch: null }
    if (command === "ResumeDeep" || command === "ResumeShallow") return { ...model, branch: command }
    return { steps: [...model.steps, command], branch: null }
  },
  view(h, { steps, branch }) {
    const run = steps.reduce(sendReview, startReview())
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
    const display = result ?? base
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
                : base.legal === "Approved" && base.editorial === "InReview"
                  ? "Pause to save both regions, or reset to start with both waiting."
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

const restartTitle = "Restart the paused editor"
const Restart = Html.component({
  name: "DeepHistoryRestart",
  props: Schema.Struct({}),
  model: Schema.Struct({ bodyText: Schema.String, restarted: Schema.Boolean }),
  message: Schema.String,
}).make({
  init: () => ({ bodyText: initial.bodyText, restarted: false }),
  update: ({ model }, command) =>
    command === "restart"
      ? { ...model, restarted: true }
      : { bodyText: command.slice("bodyText:".length), restarted: false },
  view(h, { bodyText, restarted }) {
    const result = restarted && restartDraft(bodyText)
    return h.div
      .class("dh-lab")
      .attrs({ "data-explorable": "paused-restart", role: "group", "aria-label": restartTitle })
      .children(
        h.div
          .class("dh-restart")
          .children(
            field(h, "bodyText", bodyText),
            button(h, "restart", "Simulate restart while paused", undefined, restarted),
          ),
        h.div
          .class("dh-note")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            result
              ? [
                  "Snapshot.validate passed. The editor loaded " +
                    result.history.join(" → ") +
                    " from wire.history.",
                  h.strong("After Resume, Body.bodyText is " + JSON.stringify(result.body)),
                ]
              : "Reload the paused JSON checkpoint, then send Resume.",
          ),
      )
  },
})

export const restart: Explorable = {
  _tag: "Explorable",
  title: restartTitle,
  outcome: "Reload a paused checkpoint and read the restored body after Resume.",
  render: (h, key) => Restart(h, { key, props: {} }),
}
