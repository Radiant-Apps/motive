import { Identity } from "@radiantops/motive/driver"
import { Cause, Effect, Predicate } from "effect"
import { breakLongIdentifier } from "../../components/Html.js"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { openInvoice, type Reading } from "./invoice-render.js"
import { styles } from "./styles.js"

function describe(h: UI, value: unknown) {
  if (Predicate.hasProperty(value, "_tag")) return breakLongIdentifier(h, String(value._tag))
  return String(value)
}

function reference(h: UI, ref: string) {
  return h.details.children(h.summary("ref-" + Identity.digest(ref).slice(0, 7)), h.code(ref))
}

function inspector(h: UI, s: Reading) {
  const park = s.parked[0]
  if (park)
    return h.div
      .class("ad-incident")
      .children(
        h.strong("Root parked at seq " + park.seq),
        h.code(park.incidentId),
        h.span('StatechartOps.listParked("Invoice") · ' + s.parked.length + " instance"),
        h.span(
          s.reply === "InstanceParked"
            ? "The command was refused. Reset to start a fresh invoice."
            : "The timeline keeps the last commit. Try Refresh to see what the caller receives.",
        ),
      )
  if (!s.caught) return
  const { defect, incident } = s.caught
  return h.div
    .class("ad-incident")
    .children(
      h.div
        .class("ad-line")
        .children(
          h.strong("Render.Defect → " + s.listener),
          h.span(incident.origin + " · seq " + incident.seq),
        ),
      h.code(incident.incidentId),
      h.div
        .class("ad-pair")
        .children(
          h.div.children(h.code("event.defect"), h.strong(describe(h, defect))),
          h.div.children(
            h.code("event.incident.cause.reasons"),
            h.ol.children(
              incident.cause.reasons.map((reason) =>
                h.li.children(
                  h.strong(reason._tag),
                  " ",
                  Cause.isDieReason(reason)
                    ? describe(h, reason.defect)
                    : Cause.isFailReason(reason)
                      ? describe(h, reason.error)
                      : String(reason.fiberId),
                ),
              ),
            ),
          ),
        ),
      Predicate.hasProperty(defect, "arming") &&
        typeof defect.arming === "string" &&
        h.div.class("ad-arming").children("Interrupted arming", reference(h, defect.arming)),
    )
}

function verdict(s: Reading) {
  if (s.reply === "InstanceParked") return "Refresh → InstanceParked"
  if (s.parked.length) return "Parked · no new commit"
  if (s.reply === "StepDefect") return "StepDefect · rolled back"
  if (s.reply)
    return (
      (s.action === "refresh" ? "Refresh" : s.action === "restart" ? "Restart" : "Cancel") + " → " + s.reply
    )
  if (s.listener) return "Render.Defect · committed"
  return "Render running"
}

function render(s: Reading): Draw {
  const parked = s.parked.length > 0
  const rolledBack = s.reply === "StepDefect"
  const disabled = !s.current
  const note = parked
    ? "Interrupted on park"
    : s.current
      ? s.current === s.original
        ? "Same ref"
        : "Fresh ref"
      : s.caught
        ? "Cleared on Defect"
        : "Cancelled on exit"
  const retry = rolledBack
    ? "Not reached"
    : parked || s.caught
      ? "Skipped"
      : s.active
        ? s.budget + " retries available"
        : "Cancelled"
  return (h) =>
    h.div
      .class("ad-body")
      .attrs({ "data-action": s.action, "data-policy": s.supervision })
      .children(
        h.div
          .class("ad-options")
          .attrs({ role: "group", "aria-label": "Supervision" })
          .children(
            button(h, "local", "In place on Rendering", { pressed: s.supervision === "local" }),
            button(h, "ancestor", "Billing → Halted", { pressed: s.supervision === "ancestor" }),
            button(h, "unhandled", "Unhandled root (parks)", { pressed: s.supervision === "unhandled" }),
          ),
        h.div.class("ad-faults").children(
          h.div.children(
            h.strong("Before commit"),
            button(h, "input", "Throw in input producer", { disabled, active: s.action === "input" }),
            button(h, "transition", "Throw in transition producer", {
              disabled,
              active: s.action === "transition",
            }),
          ),
          h.div.children(
            h.strong("After commit"),
            button(h, "die", "Die inside bound Effect", { disabled, active: s.action === "die" }),
            button(h, "mixed", "Fail + Die", { disabled, active: s.action === "mixed" }),
            button(h, "interrupt", "Effect.interrupt", { disabled, active: s.action === "interrupt" }),
          ),
        ),
        h.div
          .class("ad-actions")
          .children(
            button(h, "refresh", "Refresh", { disabled: !s.active && !parked }),
            button(h, "restart", "Restart (.reenter())", { disabled: !s.active }),
            button(h, "cancel", "Cancel (leave Rendering)", { disabled }),
            button(h, "new", "Reset"),
          ),
        h.div
          .class("ad-readout")
          .attr("role", "status")
          .children(
            h.div
              .class("ad-line")
              .children(h.strong(verdict(s)), h.span(s.status + (parked ? " (parked)" : ""))),
            h.code.class("ad-path").children(s.path.join(" → ")),
            h.div
              .class("ad-pair ad-snapshots")
              .children(
                h.div.children(
                  h.span("Prior snapshot"),
                  h.strong("seq " + s.prior),
                  h.span("Original Render ref"),
                  reference(h, s.original),
                ),
                h.div.children(
                  h.span("Current snapshot"),
                  h.strong("seq " + s.seq),
                  h.span("Current Render ref"),
                  s.current && reference(h, s.current),
                  h.b(note),
                ),
              ),
            h.div
              .class("ad-line ad-retry")
              .children(h.code("RenderRetry"), h.span(retry + " · " + s.evaluations + " evaluations")),
            (rolledBack || s.action === "cancel") &&
              h.div
                .class("ad-note")
                .children(
                  rolledBack
                    ? "No Render.Defect or incident. Try Refresh."
                    : "No Render.Error, Render.Defect or incident.",
                ),
            inspector(h, s),
          ),
      )
}

export const activityLab = commandPanel(
  "activity-defect",
  "Where does Render fail?",
  "Compare the sequence and the mounted Render ref before and after a failure.",
  Effect.map(openInvoice, (dispatch) => (action) => Effect.map(dispatch(action), render)),
  { prefix: "ad", styles, loading: "Starting Invoice…", resettable: false },
)
