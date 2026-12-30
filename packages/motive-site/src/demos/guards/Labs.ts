import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { proof, scenarios } from "./proof.js"
import { cascade, clauses, command, configure, defaults, enter, inspect, policy, start } from "./runtime.js"
import { styles } from "./styles.js"

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("DoorCursor")({}) {
  run = start()
}

type UI = SiteView<string>
function button(h: UI, id: string, text: string, pressed?: boolean, disabled = false) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(text)
}
function input(h: UI, label: string, value: string) {
  return h.label(
    label,
    h.input
      .attrs({ type: "text", autocomplete: "off", spellcheck: "false" })
      .value(value)
      .on("input", (e) => label + ":" + e.value),
  )
}
function outcome(h: UI, seq: number, result?: string) {
  return h.div
    .class("gd-outcome")
    .children(
      h.strong.attr("data-result", result ?? "Ready").children(result ?? "Ready"),
      h.code("seq ", String(seq), result === "Refused" && " unchanged"),
    )
}

const fallbackTitle = "DoorAccess fallback explorer"
const proofTitle = "Guard proof inspector"
const initial = () => ({
  cursor: new Cursor(),
  revision: 0,
  pin: defaults.pin,
  clearance: defaults.clearance,
})
const Fallback = Html.component({
  name: "DoorAccessFallback",
  props: Schema.Struct({}),
  model: Schema.Struct({
    cursor: Cursor,
    revision: Schema.Int,
    pin: Schema.String,
    clearance: Schema.Int,
  }),
  message: Schema.String,
  restore: false,
}).make({
  init: initial,
  update: ({ model }, msg) => {
    if (msg === "Reset") return initial()
    if (msg.startsWith("pin:")) return { ...model, pin: msg.slice(4) }
    if (msg.startsWith("level:")) return { ...model, clearance: Number(msg.slice(6)) }
    const { cursor, pin, clearance } = model
    if (msg.startsWith("try:")) {
      const wrong = msg === "try:wrong"
      const fields = {
        ...defaults,
        pin: wrong ? "0000" : msg === "try:override" ? policy.overridePin : policy.expectedPin,
        clearance: wrong ? 2 : msg === "try:override" ? 4 : 1,
      }
      cursor.run = start()
      for (let n = 0; n < (wrong ? 3 : 1); n++) cursor.run = enter(cursor.run, fields)
      return { ...model, pin: fields.pin, clearance: fields.clearance, revision: model.revision + 1 }
    }
    cursor.run =
      msg === "EnterPin"
        ? enter(cursor.run, { ...defaults, pin, clearance })
        : command(cursor.run, msg, defaults.badgeId)
    return { ...model, revision: model.revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor, pin, clearance }) {
    const { active, leaf, locked, session, seq, last, history } = inspect(cursor.run)
    const walk = cascade(cursor.run)
    return h.div
      .class("gd")
      .attrs({ role: "group", "aria-label": fallbackTitle, "data-explorable": "guard-fallback" })
      .children(
        h.h3(fallbackTitle),
        h.div.class("gd-policy").children(
          Object.entries({ ...policy, badgeId: defaults.badgeId })
            .slice(1)
            .map(([name, value]) => h.code(name, ": ", JSON.stringify(value))),
        ),
        h.div.class("gd-controls").children(
          h.div.class("gd-fields").children(
            input(h, "pin", pin),
            h.label(
              "clearance",
              h.select
                .value(String(clearance))
                .on("change", ({ value }) => "level:" + value)
                .children([1, 2, 3, 4].map((n) => h.option.attr("value", String(n)).children(String(n)))),
            ),
            button(h, "EnterPin", "Send EnterPin"),
          ),
          h.div
            .class("gd-row gd-secondary")
            .children(
              button(h, "Lock", "Send Lock", undefined, leaf !== "Unlocked"),
              button(h, "ResetLockout", "Send ResetLockout", undefined, leaf !== "Lockout"),
              button(h, "Reset", "Reset"),
            ),
          h.div
            .class("gd-row gd-try")
            .children(
              h.span("Try from Locked"),
              button(h, "try:wrong", "Wrong PIN × 3"),
              button(h, "try:low", "4821 · clearance 1"),
              button(h, "try:override", "9911 · clearance 4"),
            ),
        ),
        h.div.class("gd-live").children(
          h.div
            .class("gd-current")
            .attrs({ role: "status", "aria-atomic": "true" })
            .children(
              outcome(h, seq, last?.outcome),
              h.code.class("gd-path").children(active.join(" → ")),
              h.div(
                "Locked.failedAttempts",
                h.code(locked ? locked.failedAttempts + " / " + policy.maxAttempts : "None"),
              ),
              h.div(
                "Unlocked session",
                h.code(session ? session.badgeId + " · clearance " + session.clearance : "None"),
              ),
            ),
          h.div.class("gd-cascade").children(
            h.strong("Guard evaluation · EnterPin"),
            walk.rows.map(({ id, name, result }) =>
              h.div
                .class("gd-rule")
                .children(
                  h.code(h.span(id), h.span(name)),
                  h.strong.attr("data-result", result).children(result),
                ),
            ),
            !walk.rows.length && h.div(walk.path.join(" → "), " (no EnterPin rules)"),
            walk.outcome === "Refused" &&
              h.div.class("gd-refusal").children("No enabled rule → Refused (no commit, seq unchanged)"),
          ),
        ),
        h.div
          .class("gd-log")
          .children(
            h.strong("Trace log"),
            history.length
              ? h.table(
                  h.thead(
                    h.tr(
                      ["seq", "Event", "Outcome", "Input → Matched rule"].map((x) =>
                        h.th.attr("scope", "col").children(x),
                      ),
                    ),
                  ),
                  h.tbody(
                    history.map((row) =>
                      h.tr(
                        h.td(String(row.seq)),
                        h.td(row.event),
                        h.td.attr("data-result", row.outcome).children(row.outcome),
                        h.td(row.input, " → ", row.matched),
                      ),
                    ),
                  ),
                )
              : h.span("Send EnterPin to trace a step."),
          ),
      )
  },
})

function syntax(h: UI, code: string) {
  return tokenizeTypeScript(code).flatMap((line, i) => [
    i > 0 && "\n",
    ...line.map(({ kind, text }) => h.span.attr("data-token", kind).children(text)),
  ])
}

function formatEmission(event: unknown) {
  if (!event || typeof event !== "object") return JSON.stringify(event)
  const fields = Object.entries(event).map(([key, value]) => key + ": " + JSON.stringify(value))
  return "{ " + fields.join(", ") + " }"
}

const Inspector = Html.component({
  name: "DoorAccessProof",
  props: Schema.Struct({}),
  model: Schema.Struct({
    cursor: Cursor,
    revision: Schema.Int,
    scenario: Schema.String,
    choice: Schema.String,
    state: Schema.String,
    badge: Schema.String,
    sent: Schema.Boolean,
  }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({
    cursor: new Cursor(),
    revision: 0,
    scenario: "and",
    choice: "",
    state: "Locked",
    badge: defaults.badgeId,
    sent: false,
  }),
  update: ({ model }, msg) => {
    const { cursor, scenario, choice, badge } = model
    if (msg.startsWith("case:")) return { ...model, scenario: msg.slice(5), choice: "", sent: false }
    if (msg.startsWith("choice:")) return { ...model, choice: msg.slice(7), sent: false }
    if (msg.startsWith("AuditSession.badgeId:"))
      return { ...model, badge: msg.slice("AuditSession.badgeId:".length), sent: false }
    if (msg.startsWith("state:")) {
      const state = msg.slice(6)
      cursor.run = configure(state)
      return { ...model, state, sent: false, revision: model.revision + 1 }
    }
    cursor.run = command(cursor.run, proof(scenario, choice).event, badge)
    return { ...model, sent: true, revision: model.revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor, scenario, choice, state, badge, sent }) {
    const p = proof(scenario, choice)
    const index = p.code.indexOf(p.token)
    const { seq, last } = inspect(cursor.run)
    const trace = sent ? clauses(cursor.run) : undefined
    return h.div
      .class("gd")
      .attrs({ role: "group", "aria-label": proofTitle, "data-explorable": "guard-proof" })
      .children(
        h.div
          .class("gd-row gd-cases")
          .children(scenarios.map(([key, label]) => button(h, "case:" + key, label, key === scenario))),
        p.choices.length > 0 &&
          h.div
            .class("gd-row gd-options")
            .children(
              p.choices.map(([key, label]) =>
                button(h, "choice:" + key, label, key === (choice || p.choices[0]?.[0])),
              ),
            ),
        h.div.class("gd-example").children(
          h.code
            .class("gd-code ms-source")
            .attrs({ tabindex: "0", "aria-label": "Rule source", role: "region" })
            .children(
              syntax(h, p.code.slice(0, index)),
              h.strong.attr("data-result", p.error ? "error" : "pass").children(p.token),
              syntax(h, p.code.slice(index + p.token.length)),
            ),
          h.div.class("gd-pipeline").children(
            h.strong("Left-to-right proof pipeline"),
            [
              ["Source state", p.source],
              [p.stage, p.facts],
              ["Available to actions", p.error ? "" : p.facts],
            ].map(([label, set]) =>
              h.div
                .class("gd-stage")
                .attr("data-rejected", set ? undefined : "true")
                .children(h.span(label), h.code(set ? "{ " + set + " }" : "Rejected")),
            ),
          ),
        ),
        h.div
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(p.error && h.div.class("gd-error").children(h.strong("Type error"), h.code(p.error))),
        !p.error &&
          h.div.class("gd-controls").children(
            h.strong("Runtime short-circuit readout"),
            h.div
              .class("gd-row")
              .children(
                ["Locked", "Unlocked", "Lockout"].map((s) =>
                  button(h, "state:" + s, s === "Unlocked" ? "Unlocked (ENG-42)" : s, state === s),
                ),
              ),
            h.div
              .class("gd-row gd-send")
              .children(
                p.event === "AuditSession" && input(h, "AuditSession.badgeId", badge),
                button(h, "Send", "Send " + p.event),
              ),
            h.div
              .class("gd-readout")
              .attrs({ role: "status", "aria-atomic": "true" })
              .children(
                outcome(h, seq, trace ? last?.outcome : undefined),
                trace?.rows.map(([name, result]) =>
                  h.div
                    .class("gd-rule")
                    .children(h.code(name), h.strong.attr("data-result", result).children(result)),
                ),
                trace?.rows.length === 0 && h.div("No active listener for ", p.event),
                trace?.emission !== undefined &&
                  h.code.class("gd-emission").children(formatEmission(trace.emission)),
              ),
          ),
      )
  },
})

export const fallbackLab: Explorable = {
  _tag: "Explorable",
  title: fallbackTitle,
  outcome:
    "Three wrong PINs trip Lockout. Clearance 1 with 4821 returns Refused with seq unchanged. Clearance 4 with 9911 unlocks via Operational.",
  render: (h, key) => Fallback(h, { key, props: {} }),
}
export const proofLab: Explorable = {
  _tag: "Explorable",
  title: proofTitle,
  outcome:
    "Guard.active(Unlocked) proves the strict read to matchesActiveBadge. In Locked the second clause never runs. Guard.or exports only shared proofs.",
  render: (h, key) => Inspector(h, { key, props: {} }),
}
