import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import type { UI, Content } from "../scopedInstrument.js"
import { reassign, workspace, type Intention } from "./model.js"
import { styles } from "./styles.js"

type Editor = ReturnType<typeof workspace>
type Frame = Editor["current"] | ReturnType<typeof reassign>["saved"]
type Probe = ReturnType<Editor["fire"]>
const time = (minutes: number) => String(minutes).padStart(2, "0") + ":00"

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

function choices(h: UI, label: string, ...buttons: Content[]) {
  return h.div.class("re-choices").attrs({ role: "group", "aria-label": label }).children(buttons)
}

function rule(h: UI, code: string, suffix: string, outcome: string) {
  return h.div
    .class("re-rule")
    .children(
      h.code(breakLongIdentifier(h, code), suffix && [h.wbr, h.strong(breakLongIdentifier(h, suffix))]),
      h.span(outcome),
    )
}

function path(h: UI, value: string) {
  return value
    .split(" → ")
    .flatMap((state, index) => (index ? [h.span.class("re-arrow").children(" → "), state] : [state]))
}

function comparison(h: UI, saved: Frame, current: Frame, probe?: Probe) {
  const editor = "activity" in saved
  const owner = editor ? "Workspace" : "Assigned"
  const changed = current.timer.ref !== saved.timer.ref
  const sent = current.seq !== saved.seq
  function row(label: string, cell: (f: Frame) => Content | string, different = false) {
    return h.tr
      .key(label)
      .attr("data-field", label)
      .children(
        h.th.attr("scope", "row").children(label),
        h.td(cell(saved)),
        h.td.attr("data-changed", String(different)).children(cell(current)),
      )
  }
  const duration = editor ? 5 : 30
  function timer(f: Frame) {
    const due = f.timer.deadline! / 60000
    const left = due - f.clock
    return h.div
      .class("re-timer")
      .attr("title", f.timer.ref)
      .children(
        h.span("Due " + time(due)),
        " ",
        h.span(left + "m left"),
        h.span
          .class("re-track")
          .attr("aria-hidden", "true")
          .children(h.span.attr("style", "width:" + (left / duration) * 100 + "%")),
        h.small((f.timer.ref === saved.timer.ref ? "Original" : "Replaced") + " · gen " + f.timer.revision),
      )
  }
  return h.div.class("re-result").children(
    h.table.attr("aria-label", owner + " before and after").children(
      h.thead(
        h.tr(
          h.th.attr("scope", "col").children("Both at t = " + time(saved.clock)),
          h.th.attr("scope", "col").children("Saved · seq " + saved.seq),
          h.th.attr("scope", "col").children((sent ? current.outcome : "Saved") + " · seq " + current.seq),
        ),
      ),
      h.tbody(
        row(
          editor ? "Workspace.draft" : "Assigned.assignee",
          (f) => h.code(JSON.stringify(f.value)),
          saved.value !== current.value,
        ),
        row(editor ? "DraftTimer" : "Reminder", timer, changed),
        editor &&
          "activity" in current &&
          row(
            "AutosaveSync",
            (f) => {
              if (!("activity" in f)) return ""
              return h.span
                .attr("title", f.activity.ref)
                .children(
                  (f.activity.ref !== saved.activity.ref ? "Restarted" : "Original") +
                    " · gen " +
                    f.activity.revision,
                )
            },
            saved.activity.ref !== current.activity.ref,
          ),
        row(
          owner + " lifecycle",
          (f) =>
            f.exits +
            (f.exits === 1 ? " exit" : " exits") +
            " · " +
            f.entries +
            (f.entries === 1 ? " entry" : " entries"),
          saved.entries !== current.entries || saved.exits !== current.exits,
        ),
        row("Active", (f) => f.active, saved.active !== current.active),
      ),
    ),
    h.dl
      .class("re-paths")
      .children(
        h.dt("Exited"),
        h.dd(path(h, sent ? current.exited : "None")),
        h.dt("Entered"),
        h.dd(path(h, sent ? current.entered : "None")),
      ),
    probe &&
      h.div
        .class("re-probe")
        .children(
          h.code(probe.op + " (gen " + saved.timer.revision + ")"),
          h.span.class("re-arrow").children(" → "),
          h.strong(probe.outcome + " (" + probe.reason + ")"),
          ", seq " + probe.seq + (probe.seq === current.seq ? " unchanged" : ""),
        ),
  )
}

function lab<T>(
  id: string,
  title: string,
  outcome: string,
  start: () => T,
  step: (s: T, command: string) => void,
  draw: (h: UI, s: T) => Content[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "Cursor")({}) {
    state = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      step(cursor.state, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "reenter-workspace" ? [HtmlHead.style(styles)] : []),
    view: (h, { cursor }) =>
      h.div
        .class("re-lab")
        .attrs({ "data-explorable": id, "aria-label": title, role: "group" })
        .children(draw(h, cursor.state)),
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const workspaceLab = lab(
  "reenter-workspace",
  "Saved Workspace",
  "Toggle .reenter() against the same saved draft.",
  () => {
    const on = typeof window !== "undefined" && window.location.hash === "#beat-2"
    const kept = workspace(false)
    const fresh = workspace(true)
    return {
      on,
      self: false,
      kept,
      fresh,
      frame: (on ? fresh : kept).send(false),
      probe: undefined as Probe | undefined,
    }
  },
  (s, command) => {
    if (command === "fire") {
      s.probe = s.frame.fire()
      return
    }
    s.probe = undefined
    if (command === "send") {
      s.frame = s.frame.send(s.self)
      return
    }
    if (command === "on" || command === "off") s.on = command === "on"
    if (command === "self" || command === "descendant") s.self = command === "self"
    const start = s.on ? s.fresh : s.kept
    s.frame = command === "reset" ? start : start.send(s.self)
  },
  (h, { on, self, frame, probe }) => {
    const { saved, current } = frame
    const sent = current.seq !== saved.seq
    return [
      h.div
        .class("re-bar")
        .children(
          h.div
            .class("re-switch")
            .children(
              h.code(".reenter()"),
              choices(h, ".reenter()", button(h, "off", "Off", !on), button(h, "on", "On", on)),
            ),
          choices(
            h,
            "Target",
            button(h, "descendant", "Descendant: Profile", !self),
            button(h, "self", "Self: Workspace", self),
          ),
        ),
      h.div
        .attr("role", "status")
        .children(
          rule(
            h,
            self ? "on(ResetWorkspace, Workspace)" : "on(SelectProfile, Profile)",
            on ? ".reenter()" : "",
            sent
              ? saved.timer.ref === current.timer.ref
                ? "Kept Workspace"
                : "Re-entered Workspace"
              : "Saved snapshot",
          ),
          comparison(h, saved, current, probe),
        ),
      h.div
        .class("re-actions")
        .children(
          button(h, "send", sent ? "Send again" : self ? "Send ResetWorkspace" : "Send SelectProfile"),
          button(h, "fire", "Fire retired DraftTimer", undefined, !on || !sent),
          button(h, "reset", "Reset to saved snapshot", undefined, !sent),
        ),
    ]
  },
)

export const assignmentLab = lab(
  "reenter-assignment",
  "Reassign a ticket",
  "Compare a retained self-target, .update() and .reenter().",
  () => ({
    mode: "missing" as Intention,
    who: "Mina",
    result: reassign("missing", "Mina"),
    probe: undefined as Probe | undefined,
  }),
  (s, command) => {
    if (command === "fire") {
      s.probe = s.result.fire?.()
      return
    }
    if (command === "missing" || command === "update" || command === "reenter") s.mode = command
    if (command === "Mina" || command === "Devon") s.who = command
    s.result = reassign(s.mode, s.who)
    s.probe = undefined
  },
  (h, { mode, who, result, probe }) => {
    const { saved, current, error } = result
    return [
      h.div
        .class("re-bar")
        .children(
          choices(
            h,
            "Assign rule",
            button(h, "missing", "Self-target", mode === "missing"),
            button(h, "update", ".update()", mode === "update"),
            button(h, "reenter", ".reenter()", mode === "reenter"),
          ),
          h.div
            .class("re-switch")
            .children(
              h.code("Assign"),
              choices(
                h,
                "Assignee",
                button(h, "Mina", "Mina", who === "Mina", !current),
                button(h, "Devon", "Devon", who === "Devon", !current),
              ),
            ),
        ),
      h.div
        .attr("role", "status")
        .children(
          rule(
            h,
            mode === "update" ? "on(Assign)" : "on(Assign, Assigned, makeAssignee)",
            mode === "update" ? ".update(Assigned, patch)" : mode === "reenter" ? ".reenter()" : "",
            !current
              ? "Rejected at assembly"
              : mode === "update"
                ? "Updated in place"
                : "Re-entered Assigned",
          ),
          current
            ? comparison(h, saved, current, probe)
            : h.div
                .class("re-error")
                .children(
                  h.div
                    .class("re-saved")
                    .children(
                      saved.active,
                      h.code("({ assignee: " + JSON.stringify(saved.value) + " })"),
                      " · seq " + saved.seq + " · t = " + time(saved.clock),
                    ),
                  h.div(
                    "Reminder · due " +
                      time(saved.timer.deadline! / 60000) +
                      " · " +
                      (saved.timer.deadline! / 60000 - saved.clock) +
                      "m left · gen " +
                      saved.timer.revision,
                  ),
                  h.div
                    .class("re-diagnostic")
                    .children(
                      h.strong(h.code(String(error))),
                      h.code(result.path + " · domain = Assigned · entries = []"),
                      h.div("TypeScript"),
                      h.code("Problem<", h.wbr, h.span('"' + error + '",'), ' "Assigned">'),
                    ),
                ),
        ),
      ...(current
        ? [
            h.div
              .class("re-actions")
              .children(button(h, "fire", "Fire Sam's retired reminder", undefined, mode !== "reenter")),
          ]
        : []),
    ]
  },
)
