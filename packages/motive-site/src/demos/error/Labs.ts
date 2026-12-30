import { Cause, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { CodeFrame } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { assemble, compare, defaultReason, disposition, supervise, variants } from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
function button(h: UI, command: string, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}
function field(h: UI, label: string, value: string) {
  return h.div.attr("data-field", label).children(h.span(label), h.code(value))
}

const title = "Compare failure dispositions"
const phase = Schema.Literals(["ready", "failed", "retry"])
const Comparison = Html.component({
  name: "CompareJobFailures",
  props: Schema.Struct({}),
  model: Schema.Struct({ id: disposition, reason: Schema.String, phase }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ id: "atomic", reason: defaultReason, phase: "failed" }),
  update: ({ model }, msg) => {
    if (Schema.is(disposition)(msg))
      return { ...model, id: msg, phase: model.phase === "ready" ? "ready" : "failed" }
    if (msg.startsWith("reason:")) return { ...model, reason: msg.slice(7), phase: "ready" }
    if (Schema.is(phase)(msg)) return { ...model, phase: msg }
    return model
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { id, reason, phase }) {
    const { status, path, payload, cause, followUp } = compare(
      id,
      phase === "ready" ? undefined : reason,
      phase === "retry",
    )
    const { source } = variants[id]
    const highlights = source
      .split("\n")
      .flatMap((line, i) =>
        line.includes("on(State.error(") ||
        line.includes("class Failed extends") ||
        line.includes("on(FailJob,")
          ? [{ startLine: i + 1, endLine: i + 1, label: "Failure" }]
          : [],
      )
    return h.div
      .class("je")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "job-error" })
      .children(
        h.h3(title),
        h.div.class("je-grid").children(
          h.div
            .class("je-choices")
            .attrs({ role: "group", "aria-label": "Disposition" })
            .children(disposition.literals.map((key) => button(h, key, variants[key].name, key === id))),
          h.div.class("je-experiment").children(
            h.div.class("je-actions").children(
              h.label(
                "FailJob.reason",
                h.input
                  .attrs({ type: "text", autocomplete: "off", spellcheck: "false" })
                  .value(reason)
                  .on("input", ({ value }) => "reason:" + value),
              ),
              button(h, "failed", "Send FailJob", undefined, phase === "failed" || status !== "Running"),
              button(h, "ready", "Reset", undefined, phase === "ready"),
            ),
            h.div
              .class("je-snapshot")
              .attrs({ role: "status", "aria-atomic": "true" })
              .children(
                h.div.children(h.span("Status"), h.strong.attr("data-status", status).children(status)),
                field(h, "Active path", path),
                field(
                  h,
                  id === "recover" ? "NeedsAttention.reason" : "Failed.error",
                  payload === undefined ? "None" : JSON.stringify(payload),
                ),
                field(
                  h,
                  "snapshot.cause",
                  cause?.reasons
                    .map((r) => (Cause.isFailReason(r) ? "Fail(" + JSON.stringify(r.error) + ")" : r._tag))
                    .join(", ") ?? "None",
                ),
              ),
            h.div
              .class("je-follow")
              .children(
                button(h, "retry", "Send Retry", undefined, phase !== "failed"),
                h.code.attr("role", "status").children(followUp === "Step" ? status : followUp),
              ),
          ),
        ),
        CodeFrame(h, {
          code: source,
          filename: "job-" + id + ".ts",
          highlightLines: highlights,
          showLabels: false,
        }),
      )
  },
})

const checksTitle = "Assembly and defect checks"
const Checks = Html.component({
  name: "JobErrorChecks",
  props: Schema.Struct({}),
  model: Schema.Struct({ handled: Schema.Boolean, defect: Schema.Boolean }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ handled: true, defect: false }),
  update: ({ model }, msg) =>
    msg === "handler" ? { ...model, handled: !model.handled } : { ...model, defect: msg === "defect" },
  head: () => [HtmlHead.style(styles)],
  view(h, { handled, defect }) {
    const issue = assemble(handled)
    const run = issue ? undefined : supervise(defect)
    return h.div
      .class("je")
      .attrs({ role: "group", "aria-label": checksTitle, "data-explorable": "job-checks" })
      .children(
        h.h3(checksTitle),
        h.div.class("je-check").children(
          h.div
            .class("je-switch")
            .children(
              h.h4("Build Attempt"),
              button(h, "handler", handled ? "Remove handler" : "Restore handler"),
            ),
          h.div
            .class("je-diagnostic")
            .attrs({ role: "status", "aria-atomic": "true", "data-build": issue ? "rejected" : "accepted" })
            .children(
              h.strong(issue ? issue._tag : "Accepted"),
              h.code(issue ? issue.path + " · " + issue.detail : "Attempt.Error handled"),
            ),
        ),
        h.div.class("je-check").children(
          h.div
            .class("je-switch")
            .children(
              h.h4("Run Job"),
              button(h, "modeled", "Send FailJob", !!run && !defect, !run),
              button(h, "defect", "Reject Verify with Cause.die", !!run && defect, !run),
            ),
          run
            ? h.div
                .class("je-snapshot")
                .attrs({ role: "status", "aria-atomic": "true" })
                .children(
                  field(h, "States entered", run.entries.join(" → ")),
                  field(h, "Entered State.Error", run.entered ? "Yes" : "No"),
                  field(h, "State.error(Attempt)", run.handled ? "Handled" : "Did not fire"),
                  field(h, "Active path", run.path),
                )
            : h.span("Restore the handler to run Job."),
        ),
      )
  },
})

export const comparison: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Retry returns a running job to Working. The Simulator returns AlreadyTerminal for Error and Escalated.",
  render: (h, key) => Comparison(h, { key, props: {} }),
}
export const checks: Explorable = {
  _tag: "Explorable",
  title: checksTitle,
  outcome:
    "Removing the handler gives StateCompletionNeedsHandler. Verify.Defect goes straight to Halted without entering Failed.",
  render: (h, key) => Checks(h, { key, props: {} }),
}
