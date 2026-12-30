import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { roster } from "./rollout.js"
import { describe, RolloutLab } from "./simulation.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Reading = ReturnType<RolloutLab["read"]>
const title = "Regional rollout"

function button(h: UI, command: string, label: string, pressed?: boolean, disabled = false) {
  const key = command.split(":")[1]
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-label": key && label + " · " + key,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function controls(h: UI, lab: RolloutLab) {
  return h.div.class("mo-controls").children(
    h.div
      .class("mo-pick")
      .attrs({ role: "group", "aria-label": "Cohort" })
      .children(button(h, "Three", "3 regions", !lab.empty), button(h, "Empty", "Empty []", lab.empty)),
    h.div.class("mo-policy").children(
      h.strong("On defect"),
      h.div
        .class("mo-pick")
        .attrs({ role: "group", "aria-label": "On defect" })
        .children(
          button(h, "Record", "Record in Done", lab.policy === "Record", lab.empty),
          button(h, "Halt", "Halt early", lab.policy === "Halt", lab.empty),
          button(h, "Unhandled", "Unhandled", lab.policy === "Unhandled", lab.empty),
        ),
    ),
    h.div
      .class("mo-actions")
      .children(
        button(h, "Abort", "Abort rollout", undefined, lab.phase !== "RollingOut"),
        button(h, "Reset", "Reset"),
      ),
  )
}

function commands(h: UI, key: string) {
  const group = (label: string, commits: string, ...actions: ReturnType<typeof button>[]) =>
    h.div
      .class("mo-pair")
      .attrs({ role: "group", "aria-label": label + " · " + commits })
      .children(h.small(label), ...actions)
  return h.div
    .class("mo-commands")
    .children(
      group(
        "Mail",
        "2 parent commits",
        button(h, "Finish:" + key, "Finish"),
        button(h, "Reject:" + key, "Reject"),
      ),
      group(
        "Fault",
        "1 parent commit",
        button(h, "Defect:" + key, "Defect"),
        button(h, "Mixed:" + key, "Fail + Die"),
      ),
    )
}

function warning(h: UI, label: string, detail: string) {
  return h.div.class("mo-warning").children(h.strong(label), " · " + detail)
}

function regions(h: UI, { members, progress }: Reading, diagnostic: RolloutLab["diagnostic"]) {
  return h.div.class("mo-regions").children(
    members.length > 0
      ? h.div
          .class("mo-roster")
          .children(
            "Spawned " + roster.join(", ") + " · shown in ",
            h.span("UTF-16 order"),
            members.some(({ slot }) => slot === "Running") &&
              h.div
                .class("mo-legend")
                .children(h.span("Mail · 2 parent commits"), h.span("Fault · 1 parent commit")),
          )
      : h.div.class("mo-roster").children("No children to start."),
    members.map(({ key, seq, slot, channel, state }) =>
      h.div
        .class("mo-row")
        .key(key)
        .attrs({ role: "group", "aria-label": key, "data-slot": slot, "data-channel": channel })
        .children(
          h.div.class("mo-key").children(h.strong(key), h.small(state + " · #" + seq)),
          h.span.class("mo-slot").children(slot),
          slot === "Running"
            ? commands(h, key)
            : h.div
                .class("mo-buttons")
                .children(
                  channel
                    ? h.strong(channel)
                    : h.small(state === "Cancelled" ? "No outcome" : "Unhandled defect"),
                  slot === "Settled" && button(h, "Again:" + key, "Send again"),
                ),
          diagnostic?.key === key && warning(h, diagnostic.tag, "No commit"),
        ),
    ),
    h.div
      .class("mo-progress")
      .children(h.strong("Rollout.progress"), h.span(progress.length ? progress.join(" → ") : "[]")),
  )
}

function barrier(h: UI, { members, token, phase, exits, json }: Reading, cohort: number) {
  const waiting = phase === "RollingOut"
  const count = Object.keys(exits).length
  const status = waiting
    ? count + "/" + members.length + " settled"
    : phase === "Reviewed"
      ? "Done → Reviewed"
      : "Cut short → " + phase
  return h.div.class("mo-barrier").children(
    h.div.children(
      h.div
        .class("mo-heading")
        .children(h.strong("Regions.Done"), h.span.class("mo-outcome").children(status)),
      h.small.class("mo-token").children("Cohort #" + cohort + (token ? " · active" : " · retired")),
    ),
    members.map(({ key, channel, state }) => {
      const exit = exits[key]
      const outcome = exit
        ? describe(exit)
        : waiting
          ? "Pending"
          : state === "Cancelled"
            ? "Cancelled · no outcome"
            : channel
              ? "Settled · result discarded"
              : "Unhandled defect"
      return h.div
        .class("mo-exit")
        .key(key)
        .attr("data-channel", exit ? channel : undefined)
        .children(h.strong(key), h.span(outcome))
    }),
    json === undefined
      ? h.small
          .class("mo-short")
          .children(
            phase === "Escalated"
              ? "No listener handled the defect. No aggregate was stored."
              : "RollingOut exited before it could store the aggregate.",
          )
      : count === 0
        ? h.div.class("mo-empty").children(waiting ? "Settled Exits" : "Reviewed.results", h.pre(json))
        : h.details
            .class("mo-json")
            .key("json")
            .children(
              h.summary(waiting ? "Settled Exits as JSON" : "Reviewed.results as JSON"),
              h.pre(json),
            ),
  )
}

function trace(h: UI, lab: RolloutLab) {
  const line = ({ seq, stimulus, rows, mail }: RolloutLab["history"][number]) =>
    h.div.class("mo-commit").children(
      h.strong("#" + seq + "  " + stimulus),
      h.div.children(
        rows.map(({ index, rule, entries, exits }) =>
          h.div
            .class("mo-step")
            .attr("data-rule", rule)
            .children(
              h.small(rule === "terminal" ? "Exit" : "Microstep " + index),
              h.span(
                [
                  rule === stimulus || rule === "terminal" ? "" : rule,
                  ...exits.map((name) => "exit " + name),
                  ...entries.map((name) => "enter " + name),
                  mail,
                ]
                  .filter(Boolean)
                  .join(" → ") || rule,
              ),
            ),
        ),
      ),
    )
  return h.div
    .class("mo-trace")
    .children(
      h.div.class("mo-heading").children(h.strong("Parent commits"), h.span(lab.phase)),
      lab.diagnostic &&
        warning(
          h,
          lab.diagnostic.tag,
          lab.diagnostic.key + " · No commit. Still at #" + lab.parent.frame.seq + ".",
        ),
      lab.history.map(line),
      lab.phase !== "RollingOut" &&
        lab.phase !== "Reviewed" &&
        warning(h, "Regions.Done did not fire", "Cohort token retired"),
    )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/RolloutLab")({}) {
  lab = new RolloutLab()
}

const Panel = Html.component({
  name: "MemberOutcomes-Rollout",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.lab = cursor.lab.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { lab }, revision }) {
    const reading = lab.read()
    return h.div
      .class("mo-lab")
      .attrs({
        role: "group",
        "aria-label": title,
        "data-explorable": "rolloutBarrier",
        "data-phase": lab.phase,
        "data-revision": String(revision),
      })
      .children(
        controls(h, lab),
        h.div
          .class("mo-grid")
          .children(regions(h, reading, lab.diagnostic), barrier(h, reading, lab.history[0]!.seq)),
        h.div.attrs({ role: "status", "aria-atomic": "true" }).children(trace(h, lab)),
      )
  },
})
export const rolloutLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "The last member listener and Regions.Done run in the same commit. Leaving RollingOut first retires the cohort token and prevents the barrier from firing.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
