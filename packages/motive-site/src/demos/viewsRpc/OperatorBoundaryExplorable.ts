import { StatechartEngine as Engine } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { openOperator, type Operator } from "./operator.js"
import { button, panel, toggle, wire, type Draw } from "./panel.js"

// Put the fields affected by the policy above the long provenance IDs.
function evidence(value: unknown) {
  if (!Schema.is(Engine.Incident)(value)) return value
  const { cause, duties, ...record } = value
  return {
    cause,
    duties: duties.map(({ destination, ...duty }) => ({ destination, ...duty })),
    ...record,
  }
}

function render(s: Operator): Draw {
  const { operation, trace, response } = s
  const cold = operation === "headCheckpoint" || operation === "parkJournal"
  const customer = operation === "customer"
  const ops = !cold && !customer
  const redacted = trace.includes("redactIncident")
  const highlight =
    operation === "headCheckpoint"
      ? '"internalNote":'
      : operation === "listParked" || redacted
        ? '"destination":'
        : undefined
  const gate = redacted
    ? "redactIncident"
    : operation === "incident" && !s.redact
      ? "AccessDenied"
      : "Not applied"
  const touched = trace.includes("Engine")
  const route = customer
    ? "Statechart/Ticket/read"
    : (cold ? "StatechartInspect/" : "StatechartOps/") + operation
  return (h) =>
    h.div.children(
      h.div
        .class("vr-tabs")
        .children(
          button(h, "customer", ["Customer ViewRpc", "Customer"], { pressed: customer }),
          button(h, "headCheckpoint", ["Cold InspectRpc", "Inspect"], { pressed: cold }),
          button(h, "incident", ["Operator OpsRpc / makeOps", "Ops"], { pressed: ops }),
        ),
      !customer &&
        h.div
          .class("vr-operations")
          .children(
            h.div
              .class("vr-pills")
              .children(
                (cold ? ["headCheckpoint", "parkJournal"] : ["incident", "listParked"]).map((name) =>
                  button(h, "call-" + name, name, { pressed: operation === name }),
                ),
              ),
            ops &&
              h.div
                .class("vr-switches")
                .children(toggle(h, "redact", "redactIncident", s.redact, s.redact ? "Wired" : "Omitted")),
          ),
      h.div
        .class("vr-split")
        .attr("role", "status")
        .children(
          h.div.class("vr-server").children(
            h.h4("Ticket T-42 · Parked #" + s.seq),
            h.small("NotifyBilling failed on entry."),
            h.dl.children(
              [
                ["Ingress authorize", trace.includes("authorize") ? "Allowed" : "Skipped"],
                ["Redaction gate", gate],
                ["Engine touched", touched ? "Yes" : "No"],
              ].map(([name, value]) => h.div.children(h.dt(name), h.dd(value))),
            ),
            h.div
              .class("vr-explain")
              .children(
                customer
                  ? "Reading the status View fails with InstanceParked and the incident ID. Error details and duties stay on the server."
                  : cold
                    ? "Reads the checkpoint and park journal directly through InspectRpc.Reader (in-memory here). Neither call wakes the state machine."
                    : s.redact
                      ? "The engine returns the payload-free incident first, then redactIncident replaces each duty destination before OpsRpc replies."
                      : operation === "incident"
                        ? "Without redactIncident wired, OpsRpc rejects the lookup with AccessDenied before touching the engine."
                        : "Without a redactor, listParked returns the engine's payload-free records with duty destinations intact.",
              ),
          ),
          h.div
            .key(route)
            .class("vr-reply")
            .children(
              wire(h, Array.isArray(response) ? response.map(evidence) : evidence(response), {
                route,
                highlight,
                redacted,
              }),
            ),
        ),
    )
}

export const OperatorSurfaceGate = panel(
  "operator-surface-gate",
  "Surface Boundaries & Incident Redaction",
  "Compare a parked ticket across customer, inspection, and operator calls. Wire redactIncident and see exactly when the engine runs.",
  Effect.map(
    openOperator,
    (dispatch) => (action: string) => Effect.map(dispatch(action.replace(/^call-/u, "")), render),
  ),
  { resettable: false },
)
