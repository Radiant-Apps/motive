import { Effect } from "effect"
import { CodeFrame } from "../../components/CodeFrame.js"
import { breakIdentifier } from "../../components/Html.js"
import { sources } from "../../lessons/wave2a/sources.js"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { missingHandler, openReports, type Mode, type Report } from "./runtime.js"
import { styles } from "./styles.js"

const variants = {
  atomic: ["Atomic Completed", sources.reportAtomic, "beat-1", "done-01"],
  terminal: ["Root State.Done", sources.reportTerminal, "beat-2", "done-02"],
  archive: ["Archive sibling", sources.reportNested, "beat-3", "done-03"],
  keep: ["Consume in place", sources.reportAlternate],
  cascade: ["Cascade to root Done", sources.reportCascade],
  omit: ["Omit handler", sources.reportOmitted],
} as const
type Choice = keyof typeof variants

function source(h: UI, mode: Choice) {
  const [, code, , example] = variants[mode]
  const lines = code.split("\n")
  const focus =
    mode === "omit"
      ? /class Publishing|static states.*Drafting/
      : mode === "atomic" || mode === "terminal"
        ? /on\(Finish|class Completed/
        : /State\.done\(this\)|class Archived/
  const highlightLines = lines.flatMap((line, i) =>
    focus.test(line) ? [{ startLine: i + 1, endLine: i + 1, label: variants[mode][0] }] : [],
  )
  return h.div
    .class("dn-source")
    .key(mode)
    .children(
      CodeFrame(h, {
        key: mode,
        code,
        filename: "done.ts",
        highlightLines,
        revealLine: Math.max(1, (highlightLines[0]?.startLine ?? 1) - 3),
        showLabels: false,
        ...(example
          ? { headerAction: h.a.attr("href", "/playground?example=" + example).children("Playground") }
          : {}),
      }),
    )
}

function value(h: UI, label: string, data: unknown) {
  return h.div.children(h.dt(label), h.dd(data === undefined ? "None" : JSON.stringify(data)))
}

function snapshot(h: UI, s: Report, nested: boolean) {
  const field =
    s.mode === "archive" ? "Archived.summary" : s.mode === "cascade" ? "Archived.value" : "Completed.value"
  return h.div
    .class("dn-snapshot")
    .children(
      h.div
        .class("dn-line")
        .children(
          h.div
            .class("dn-path")
            .children(
              s.configuration.map((path, i) =>
                h.span.children(
                  i > 0 && h.span.attr("aria-hidden", "true").children("→"),
                  h.code(path.split(".").at(-1) || "Report"),
                ),
              ),
            ),
          h.span.class("dn-status").children("Status ", h.strong(s.status)),
        ),
      h.dl
        .class("dn-pair")
        .children(value(h, field, s.leaf), value(h, nested ? "Report.value" : "snapshot.value", s.value)),
    )
}

function verdict(h: UI, s: Report) {
  const step = s.entry?.step
  const error = s.last?.failure
  return h.div
    .class("dn-pair", "dn-verdict")
    .children(
      s.last &&
        h.strong
          .class("dn-result")
          .children(
            s.sends === 1 ? "First Finish" : s.sends === 2 ? "Second Finish" : "Finish #" + s.sends,
          ),
      h.div.children(
        h.span("Simulator"),
        h.strong(step?.outcome === "Refused" ? step.outcome : (s.entry?.outcome ?? "Ready")),
        step &&
          h.code(
            step.outcome === "Refused" && "trace: " + s.entry?.outcome + " · ",
            "committed: " + step.committed + " · microsteps: " + step.microsteps,
          ),
      ),
      h.div.children(
        h.span("Memory client"),
        h.strong(error ? "Failure: " + error._tag : (s.last?.outcome ?? "Ready")),
        error
          ? h.code(
              '{ chartName: "' +
                error.chartName +
                '", instanceId: "' +
                error.instanceId +
                '", status: "' +
                error.status +
                '" }',
            )
          : h.code("client.send.Finish()"),
      ),
    )
}

function microscope(h: UI, s: Report) {
  return (
    s.steps &&
    h.div.class("dn-trace").children(
      h.div
        .class("dn-line")
        .children(
          h.strong("Inside commit #" + s.seq),
          h.code("seq: " + s.initial, h.span(" → "), String(s.seq)),
        ),
      s.steps.map(({ trigger, exits, entries }, index) =>
        h.div.class("dn-step").children(
          h.div.children(
            h.span(trigger === "terminal" ? "Teardown" : "Microstep " + (index + 1)),
            h.strong(trigger),
          ),
          h.div.children(
            exits.length > 0 && h.div.children(h.span("Exit"), h.code(exits.join(", "))),
            entries.map(({ name, retained }) =>
              h.div.children(
                h.span("Enter"),
                h.div
                  .class("dn-entry")
                  .children(
                    h.code(name),
                    name === "Publishing.Completed" && h.em(retained ? "Retained" : "Transient"),
                  ),
              ),
            ),
            !exits.length &&
              !entries.length &&
              h.div.children(h.span("Stay"), h.code(s.configuration.at(-1))),
          ),
        ),
      ),
    )
  )
}

function draw(choices: readonly Choice[], mode: Choice, reports: readonly Report[], nested: boolean): Draw {
  const s = reports.find((r) => r.mode === mode)
  const issue = mode === "omit" ? missingHandler() : undefined
  return (h) =>
    h.div.children(
      h.div
        .class("dn-modes")
        .attrs({ role: "group", "aria-label": nested ? "Publishing completion handler" : "Completed" })
        .children(
          choices.map((choice) => {
            const [label, , id] = variants[choice]
            return h.button
              .key(choice)
              .attrs({
                id,
                type: "button",
                "data-command": choice,
                "aria-pressed": mode === choice ? "true" : "false",
              })
              .on("click", choice)
              .children(label)
          }),
        ),
      s &&
        h.div
          .class("dn-line", "dn-send")
          .children(
            button(h, "finish", s.last ? "Send Finish again" : "Send Finish"),
            h.code("seq: " + s.seq),
          ),
      h.div
        .attr("role", "status")
        .children(
          issue &&
            h.div
              .class("dn-issue")
              .children(
                h.span("Statechart.make(Report)"),
                h.strong(breakIdentifier(h, issue._tag, true)),
                h.code('path: "' + issue.path + '"'),
                h.code('detail: "' + issue.detail + '"'),
              ),
          s && snapshot(h, s, nested),
          s && nested && microscope(h, s),
          s && (!nested || (!s.entry?.step?.committed && !!s.last)) && verdict(h, s),
        ),
      source(h, mode),
    )
}

function lab(modes: readonly Mode[], nested: boolean) {
  const choices: readonly Choice[] = nested ? [...modes, "omit"] : modes
  return Effect.map(openReports(modes), (dispatch) => {
    let mode: Choice =
      !nested && typeof window !== "undefined" && window.location.hash === "#beat-2"
        ? "terminal"
        : modes[0]!
    return (command: string) => {
      mode = choices.find((choice) => choice === command) ?? mode
      return Effect.map(dispatch(command === "finish"), (reports) => draw(choices, mode, reports, nested))
    }
  })
}

export const boundaryLab = {
  anchors: [variants.atomic[2], variants.terminal[2]],
  ...commandPanel(
    "done-boundary",
    "Send Finish twice",
    "Atomic Completed vs. Root State.Done",
    lab(["atomic", "terminal"], false),
    { prefix: "dn", styles, loading: "Starting Report…" },
  ),
}
export const nestedLab = {
  anchors: [variants.archive[2]],
  ...commandPanel(
    "done-nested",
    "Choose a handler",
    "Nested State.Done and State.done(this)",
    lab(["archive", "keep", "cascade"], true),
    { prefix: "dn", loading: "Starting Report…" },
  ),
}
