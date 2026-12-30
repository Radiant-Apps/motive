import { Identity } from "@radiantops/motive/driver"
import { Cause, Effect, Predicate } from "effect"
import { breakIdentifier, breakLongIdentifier } from "../../components/Html.js"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { openInvoice, type Reading } from "./session.js"
import { styles } from "./styles.js"

function describe(h: UI, value: unknown) {
  if (Predicate.hasProperty(value, "_tag")) return breakLongIdentifier(h, String(value._tag))
  return String(value)
}

function reference(h: UI, ref: string) {
  return h.details.children(
    h.summary("ref-" + Identity.digest(ref).slice(0, 7)),
    h.code.children(breakIdentifier(h, ref)),
  )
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
        s.reply === "InstanceParked"
          ? h.span.children(
              "The command was refused. Choose ",
              h.strong("Reset"),
              " to start a fresh invoice.",
            )
          : h.span.children(
              "The timeline keeps the last commit. Try ",
              h.strong("Refresh"),
              " to see what the caller receives.",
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

const faults = {
  input: "Throw in input producer",
  transition: "Throw in transition producer",
  die: "Die inside bound Effect",
  mixed: "Fail + Die",
  interrupt: "Effect.interrupt",
}

function render(s: Reading): Draw {
  const parked = s.parked.length > 0
  const rolledBack = s.reply === "StepDefect"
  const disabled = !s.current
  const fault = (h: UI, id: keyof typeof faults) => button(h, id, faults[id], { disabled })
  const attempted = Object.entries(faults).find(([id]) => id === s.action)?.[1]
  const outcome = parked ? "parked" : rolledBack ? "rollback" : s.caught ? "handled" : "normal"
  const note = parked
    ? "InstanceParked"
    : s.current
      ? s.current === s.priorRef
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
        h.div
          .class("ad-faults")
          .children(
            h.div.children(h.strong("Before commit"), fault(h, "input"), fault(h, "transition")),
            h.div.children(
              h.strong("After commit"),
              fault(h, "die"),
              fault(h, "mixed"),
              fault(h, "interrupt"),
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
          .attrs({ role: "status", "data-outcome": outcome })
          .children(
            attempted && h.div.class("ad-attempt").children(attempted),
            h.div
              .class("ad-line")
              .children(h.strong(verdict(s)), h.span(parked ? "Last commit · " + s.status : s.status)),
            h.code.class("ad-path").children(s.path.join(" → ")),
            h.div
              .class("ad-pair ad-snapshots")
              .children(
                h.div.children(
                  h.span("Prior snapshot"),
                  h.strong("seq " + s.prior),
                  h.span("Prior Render ref"),
                  s.priorRef ? reference(h, s.priorRef) : h.b("No Render ref"),
                ),
                h.div.children(
                  h.span(parked ? "Last commit" : "Current snapshot"),
                  h.strong("seq " + s.seq),
                  h.span(parked ? "Snapshot read" : "Current Render ref"),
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
                    ? h.span.children("No Render.Defect or incident. Try ", h.strong("Refresh"), ".")
                    : "No Render.Error, Render.Defect or incident.",
                ),
            inspector(h, s),
          ),
      )
}

export const activityLab = commandPanel(
  "activity-defect",
  "Who handles Render.Defect?",
  "Compare the sequence and the mounted Render ref before and after a failure.",
  Effect.map(openInvoice, (dispatch) => (action) => Effect.map(dispatch(action), render)),
  { prefix: "ad", styles, loading: "Starting Invoice…", resettable: false },
)
