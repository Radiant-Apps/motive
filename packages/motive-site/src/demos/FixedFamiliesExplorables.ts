import { Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { describeExit, readBatch, startBatch, stepBatch, type BatchLab } from "./fixedFamilies/batch.js"
import { styles } from "./fixedFamilies/styles.js"

type UI = SiteView<string>
type Reading = ReturnType<typeof readBatch>
const title = "Batch cohorts, mixed Exits, and barrier cancellation"

function button(h: UI, command: string, label: string, enabled = true, pressed?: boolean) {
  const key = command.split(":")[1]
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-label": key ? label + " · " + key : undefined,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function controls(h: UI, { policy }: BatchLab, { phase, desired }: Reading) {
  const live = phase !== "Escalated"
  return [
    h.div
      .class("ff-bar")
      .children(
        button(h, "Toggle", 'Toggle "webhooks"', live, desired.includes("webhooks")),
        button(h, "Rearm", policy === "Escalate" ? "Reenter Unsupervised" : "Reenter Checking", live),
        button(h, "Empty", "Run empty []", live),
        button(h, "Duplicate", "Try duplicate", live),
        button(h, "Abort", "Abort early", phase === "Checking"),
        button(h, "Reset", "Reset"),
      ),
    h.div.class("ff-policy").children(
      h.strong("Defect policy"),
      h.div
        .class("ff-switch")
        .attrs({ role: "group", "aria-label": "Defect policy" })
        .children(
          button(h, "Record", "Record in Done", true, policy === "Record"),
          button(h, "Halt", "Halt on defect", true, policy === "Halt"),
          button(h, "Escalate", "Escalate (unhandled)", true, policy === "Escalate"),
        ),
      h.small("Switching to or from Escalate starts a new run."),
    ),
  ]
}

function roster(h: UI, { desired, members, phase, optional }: Reading) {
  const captured = members.map(({ key }) => key)
  const changed = phase === "Checking" && desired.join() !== captured.join()
  return h.div.class("ff-roster").children(
    h.div
      .class("ff-keys")
      .children(
        h.strong("Desired"),
        h.span(desired.join(", ") || "[]"),
        h.strong("Captured"),
        h.span(captured.join(", ") || "[]"),
      ),
    changed && h.div.class("ff-drift").children("Waiting for reentry to capture the new list."),
    members.map(({ key, ref, exit }) => {
      const outcome = exit && describeExit(exit)
      return h.div
        .class("ff-member")
        .key(key)
        .attrs({ role: "group", "aria-label": key, "data-state": outcome?.status ?? "Running" })
        .children(
          h.div
            .class("ff-key")
            .children(
              h.strong(key),
              ref && h.small.attr("title", ref).children("ref [" + ref.split(",").slice(-3).join(",")),
            ),
          h.span.class("ff-status").children(outcome?.status ?? "Running"),
          outcome
            ? h.span.class("ff-value").children(outcome.code)
            : h.div
                .class("ff-actions")
                .children(
                  ...["Done", "Fail", "Die"].map((action) => button(h, action + ":" + key, action)),
                ),
        )
    }),
    members.length === 0 &&
      h.div
        .class("ff-zero")
        .children(
          phase === "Reviewed"
            ? "0 members armed. Checks.Done fired in the arming step."
            : "0 running. Exit cancelled the remaining checks.",
        ),
    h.div
      .class("ff-query")
      .children(
        "Query.option(Checks)",
        h.strong(
          Option.isSome(optional)
            ? "Some(" + members.length + (members.length === 1 ? " member)" : " members)")
            : "None",
        ),
      ),
  )
}

function barrier(h: UI, { phase, members, reviewed, halted, memberLog }: Reading) {
  const settled = members.filter(({ exit }) => exit).length
  const waiting = phase === "Checking"
  const suppression =
    phase === "Halted"
      ? halted?.key + " MemberDefect transitioned to Halted."
      : phase === "Escalated"
        ? "An unhandled defect escalated the root."
        : "The owner exited to Aborted."
  return h.div.class("ff-barrier").children(
    h.div.class("ff-line").children(
      h.strong("Checks.Done"),
      h.span
        .class("ff-badge")
        .attr("data-phase", phase)
        .children(
          waiting
            ? "Waiting · " + settled + "/" + members.length + " settled"
            : reviewed
              ? "Reviewed"
              : "Barrier suppressed",
        ),
    ),
    waiting
      ? [
          h.div
            .class("ff-progress")
            .attr("aria-hidden", "true")
            .children(
              members.map(({ exit }) =>
                h.span.attr("data-state", exit ? describeExit(exit).status : "Running"),
              ),
            ),
          h.div.class("ff-note").children("No aggregate .Error. Waiting for every check to settle."),
        ]
      : reviewed
        ? h.div.class("ff-result").children(
            members.length
              ? h.pre.children(
                  "{\n" +
                    Object.entries(reviewed)
                      .map(([key, exit]) => "  " + key + ": " + describeExit(exit).code)
                      .join(",\n") +
                    "\n}",
                )
              : h.strong("Armed 0 → Checks.Done({}) in 1 commit"),
          )
        : h.div.class("ff-suppressed").children(suppression),
    h.div
      .class("ff-log")
      .children(
        h.strong("Member listeners"),
        h.small("Arrival order"),
        memberLog.length
          ? memberLog.map((entry) => h.div(entry))
          : h.div.class("ff-note").children("No member events yet."),
      ),
  )
}

// Each mount starts the same simulation on the server and in the browser.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/batchBarrierLab")({}) {
  current = startBatch()
}
const Panel = Html.component({
  name: "FixedFamilies-BatchBarrier",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.current = stepBatch(cursor.current, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const lab = cursor.current
    const reading = readBatch(lab)
    const { active, triggers, seq } = reading
    return h.div
      .class("ff-lab")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "batchBarrierLab" })
      .children(
        ...controls(h, lab, reading),
        h.div.class("ff-grid").children(roster(h, reading), barrier(h, reading)),
        h.div
          .class("ff-trace")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.strong("Snapshot #" + seq),
            lab.diagnostic
              ? h.span.class("ff-suppressed").children(lab.diagnostic + " · No changes committed")
              : h.span([...triggers, active].join(" → ")),
          ),
      )
  },
})

export const explorables = {
  batchBarrierLab: {
    _tag: "Explorable",
    title,
    outcome:
      "Adding webhooks leaves the captured cohort frozen until reentry. An empty cohort fires Checks.Done with {} in the arming step. Targetless member listeners run before Checks.Done collects the keyed Exits. Aborting, leaving on MemberDefect, or letting a defect escape cancels remaining members and suppresses Checks.Done.",
    render: (h, key) => Panel(h, { key, props: {} }),
  } satisfies Explorable,
}
