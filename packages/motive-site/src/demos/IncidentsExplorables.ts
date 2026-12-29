import type { View } from "effect/ui"
import type { SiteView } from "../components/Html.js"
import { hierarchy } from "./incidents/diagram.js"
import { instrument } from "./incidents/session.js"
import type { Recovery } from "./incidents/recovery.js"

type UI = SiteView<string>
type Content = View.Content<string> | string | undefined | false

function button(
  h: UI,
  id: string,
  label: string,
  enabled = true,
  pressed?: boolean,
  body?: View.Content<string>,
) {
  const control = h.button.key(id).attrs({
    type: "button",
    "data-command": id,
    "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    "aria-disabled": enabled ? undefined : "true",
  })
  return (enabled ? control.on("click", id) : control).children(label, body)
}
const tone = (h: UI, kind: string, text: string) => h.span.attr("data-tone", kind).children(text)
const line = (h: UI, ...items: Content[]) =>
  h.div.class("ip-line").children(items.map((item) => (typeof item === "string" ? h.span(item) : item)))
const field = (h: UI, name: string, ...items: Content[]) =>
  h.div.class("ip-field").children(h.div.class("ip-label").children(name), ...items)
const idText = (h: UI, id: string) =>
  h.span
    .class("ip-id")
    .attrs({ title: id, "aria-label": id })
    .children(id.length > 21 ? id.slice(0, 17) + "…" : id)
const incidentId = (h: UI, id: string) => h.span.class("ip-id", "ip-full-id").attr("title", id).children(id)
const seq = (n: number) => "seq\u00a0#" + n
const diagnostic = (h: UI, text: string) =>
  h.pre.class("ip-diagnostic").attr("tabindex", "0").children(text)

export const supervision = instrument({
  id: "supervision",
  title: "Where does a failure stop?",
  outcome:
    "Modeled CarrierDeclined stays in state machine rules; failed OrderConfirmed emits exhaust on the outbox without parking; an unhandled BuyLabel Die ends Shipment as Escalated and either lands in Order's on(Shipping.Defect) handler or parks the root Order.",
  draw(h, run) {
    const { review, supervised, status, outbox, parked } = run
    const incident = parked[0]
    const active = status === "Running"
    return [
      h.div
        .class("ip-controls")
        .children(
          h.div
            .class("ip-options")
            .children(
              button(h, "handles", "Order handles on(Shipping.Defect)", true, supervised),
              button(h, "omits", "Order omits on(Shipping.Defect)", true, !supervised),
            ),
          h.div
            .class("ip-triggers")
            .children(
              button(h, "decline", "Fail BuyLabel (CarrierDeclined)", active),
              button(h, "emit", "Fail OrderConfirmed emit", active && outbox === "Pending"),
              button(h, "die", "Die inside BuyLabel", active),
            ),
        ),
      h.div.class("ip-pair", "ip-bench").children(
        h.div.class("ip-drawing").children(hierarchy(h, run, false), hierarchy(h, run, true)),
        h.div
          .class("ip-readout")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            field(
              h,
              "Order (root)",
              line(
                h,
                run.order + " · " + seq(run.seq),
                tone(h, incident ? "error" : "ok", incident ? "Parked" : "Running"),
              ),
              review &&
                line(h, review.reason, review.incidentId !== "none" && idText(h, review.incidentId)),
            ),
            field(
              h,
              "Shipment (child)",
              line(h, status === "Escalated" ? status : status + " · " + run.shipment),
            ),
            field(
              h,
              "Outbox (OrderConfirmed)",
              tone(
                h,
                outbox === "Exhausted" ? "warn" : outbox === "Delivered" ? "ok" : "muted",
                outbox === "Exhausted" ? "Exhausted (1/1)" : outbox,
              ),
            ),
            field(
              h,
              'ops.listParked("Order")',
              line(
                h,
                tone(h, incident ? "error" : "ok", String(parked.length)),
                incident && idText(h, incident.incidentId),
              ),
              incident &&
                diagnostic(
                  h,
                  'origin: "' + incident.origin + '"\ncause: ' + JSON.stringify(incident.cause),
                ),
            ),
          ),
      ),
    ]
  },
})

function timeline(h: UI, run: Recovery) {
  return h.div
    .class("ip-timeline")
    .children(
      run.rows.map((row) =>
        h.div
          .key(String(row.seq))
          .children(
            h.span("#" + row.seq),
            h.span(row.event + (row.text === undefined ? "" : '("' + row.text + '")')),
            row.text === undefined &&
              h.span("→ " + (row.status === "Interrupted" ? row.status : row.state)),
          ),
      ),
    )
}
function evidence(h: UI, run: Recovery, parked: boolean) {
  const lookup = run.result?.zone === "inspect" ? run.result : undefined
  const incident = lookup ? lookup.data : run.incident
  const active = parked && (!lookup || lookup.selectedId === run.incident?.incidentId)
  const raw = lookup?.raw ?? false
  return h.div.class("ip-pane", "ip-inspect").children(
    line(h, h.strong('ops.listParked("Order")'), tone(h, parked ? "error" : "ok", parked ? "1" : "[]")),
    button(h, "incident", parked ? "ops.incident(target, selectedId)" : "ops.incident(target, archivedId)"),
    h.div
      .class("ip-lookup")
      .attrs({ role: "status", "aria-atomic": "true" })
      .children(
        lookup && tone(h, incident ? "ok" : "muted", lookup.label),
        lookup && !incident && idText(h, lookup.selectedId),
      ),
    incident &&
      h.div
        .class("ip-record")
        .attr("data-archived", active ? "false" : "true")
        .children(
          line(
            h,
            h.strong(active ? "Active incident" : "Archived incident"),
            tone(h, active ? "error" : "muted", active ? "Parked" : "Archived"),
          ),
          h.div
            .class("ip-options")
            .children(button(h, "summary", "Summary", true, !raw), button(h, "raw", "Raw JSON", true, raw)),
          raw
            ? diagnostic(h, JSON.stringify(incident, null, 2))
            : h.div.class("ip-summary").children(
                line(h, "incidentId", incidentId(h, incident.incidentId)),
                line(h, "origin: " + incident.origin, seq(incident.seq)),
                field(
                  h,
                  "cause",
                  diagnostic(h, JSON.stringify(incident.cause)),
                  h.small("Payload-free Evidence; raw error never crosses here"),
                ),
                h.div.class("ip-duties").children(
                  h.strong(active ? "duties" : "duties (recorded at park)"),
                  incident.duties.map((duty) =>
                    h.div
                      .key(duty.id)
                      .children(
                        line(h, idText(h, duty.id), duty.kind),
                        line(
                          h,
                          tone(h, active ? "warn" : "muted", duty.state),
                          "attempt\u00a0" + duty.attempts,
                        ),
                      ),
                  ),
                ),
              ),
        ),
  )
}

function heldQueue(h: UI, run: Recovery, parked: boolean) {
  const interrupted = run.rows.at(-1)?.status === "Interrupted"
  const committed = run.rows.filter((row) => row.event === "AddNote").slice(0, run.admitted.length)
  return h.div.class("ip-held").children(
    h.strong("Held queue"),
    run.admitted.length
      ? h.div.children(
          run.admitted.map((text, index) =>
            line(h, 'AddNote("' + text + '")', committed[index] && seq(committed[index].seq)),
          ),
          tone(
            h,
            parked ? "warn" : interrupted ? "muted" : "ok",
            parked ? "Queued behind park" : interrupted ? "Dropped on interrupt" : "Drained in order",
          ),
        )
      : h.span("[]"),
  )
}

function lastResult(h: UI, run: Recovery, zone: "client" | "operator") {
  const result = run.result
  const tag = result?.tag
  const conflict = tag === "ParkIncidentConflict"
  const show = result && result.zone === zone
  return h.div
    .class("ip-result")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(
      show &&
        h.details
          .key(result.label)
          .children(
            h.summary(
              tone(
                h,
                conflict || tag === "InstanceParked"
                  ? "error"
                  : tag === "StillParked"
                    ? "warn"
                    : tag === "Interrupted"
                      ? "muted"
                      : "ok",
                result.label,
              ),
            ),
            diagnostic(h, JSON.stringify(result.data, null, 2)),
          ),
      show && conflict && line(h, "expected", idText(h, run.previous)),
      show && conflict && line(h, "current", idText(h, run.incident!.incidentId)),
      show &&
        tag === "StillParked" &&
        h.div
          .class("ip-rotation")
          .children(idText(h, run.previous), h.span("→"), idText(h, run.incident!.incidentId)),
      show && tag === "InstanceParked" && idText(h, run.incident!.incidentId),
    )
}

export const recovery = instrument({
  id: "recovery",
  title: "Inside a parked root: fence, inspect, redrive, or interrupt",
  outcome:
    "While Order is parked at seq 1, client.snapshot and client.send fail with InstanceParked while client.timeline and ops.incident stay readable. A stale expectedIncidentId fails with ParkIncidentConflict, an unfixed redrive returns StillParked with a fresh incidentId, a fixed redrive reaches ReplayCommitted and drains held AddNote deliveries in order, and interruptParked ends the instance and drops held events.",
  draw(h, run) {
    const last = run.rows.at(-1)
    if (!last || !run.incident) return []
    const parked = !!run.parked.length
    const interrupted = last?.status === "Interrupted"
    return [
      h.div
        .class("ip-pane", "ip-probes")
        .children(
          line(
            h,
            h.strong("Order / order-42"),
            seq(last.seq),
            tone(h, parked ? "error" : interrupted ? "muted" : "ok", parked ? "Parked" : last.status),
          ),
          h.div
            .class("ip-triggers")
            .children(
              button(h, "snapshot", "client.snapshot"),
              button(h, "send", 'client.send.AddNote({ text: "rush" })', !interrupted),
              button(h, "timeline", "client.timeline()"),
            ),
          lastResult(h, run, "client"),
          timeline(h, run),
          last &&
            !parked &&
            h.div
              .class("ip-notes")
              .children(h.strong("Order.notes"), diagnostic(h, JSON.stringify(last.notes))),
        ),
      h.div
        .class("ip-pair")
        .children(
          evidence(h, run, parked),
          h.div
            .class("ip-pane", "ip-actions")
            .children(
              button(
                h,
                "fix",
                "Deploy VerifyCustoms fix",
                parked,
                run.fixed,
                h.span(run.fixed ? "On" : "Off"),
              ),
              field(
                h,
                "expectedIncidentId",
                h.div
                  .class("ip-options")
                  .children(
                    button(
                      h,
                      "current",
                      "Use current incidentId",
                      parked,
                      !run.stale,
                      incidentId(h, run.incident.incidentId),
                    ),
                    button(h, "stale", "Use stale incidentId", parked, run.stale, idText(h, run.previous)),
                  ),
              ),
              button(
                h,
                "queue",
                "Follow-up AddNote sends during redrive",
                parked && !run.admitted.length,
                run.queue,
                h.span(run.queue ? "On" : "Off"),
              ),
              h.div
                .class("ip-mutations")
                .children(
                  button(h, "redrive", "ops.redriveParked", parked),
                  button(h, "interrupt", "ops.interruptParked", parked),
                ),
              lastResult(h, run, "operator"),
              heldQueue(h, run, parked),
            ),
        ),
    ]
  },
})
