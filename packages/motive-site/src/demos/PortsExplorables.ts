import { Effect, Schema } from "effect"
import { breakIdentifier } from "../components/Html.js"
import { button, commandPanel, type Draw, type UI } from "./CommandPanel.js"
import { openGateway, probe, probes } from "./ports/runtime.js"
import { styles } from "./ports/styles.js"

type Reading = Effect.Success<ReturnType<Effect.Success<typeof openGateway>>>
function metric(h: UI, name: string, value: string) {
  return h.div.children(h.dt(name), h.dd(value))
}
function gateway(s: Reading): Draw {
  return (h) =>
    h.div.children(
      h.div
        .class("pt-layers")
        .attrs({ role: "group", "aria-label": "Switch Layer" })
        .children(
          h.strong("Active Layer"),
          ...(["Sandbox", "Per-Instance"] as const).map((mode) =>
            button(h, mode, mode === "Sandbox" ? "Sandbox" : "Per-instance scoped", {
              pressed: mode === s.mode,
            }),
          ),
        ),
      h.div
        .class("pt-orders")
        .attrs({ role: "group", "aria-label": "Order instances" })
        .children(
          s.slots.map(({ order, id, runs, running }) =>
            button(h, order, running ? "Interrupt " + id : (runs ? "Restart " : "Start ") + order),
          ),
        ),
      h.div.attr("role", "status").children(
        h.dl
          .class("pt-stats")
          .children(
            metric(
              h,
              "Scoped builder runs",
              s.mode === "Sandbox" ? "Static (shared record)" : String(s.activations),
            ),
            metric(h, "Open scopes", s.open.join(", ") || "None"),
            h.div.children(
              h.dt("Finalizers"),
              h.dd.children(
                s.closed.length
                  ? s.closed.map((id) => h.span.class("pt-closed").children("Closed " + id))
                  : "None",
              ),
            ),
          ),
        h.div.class("pt-log").children(
          h.div
            .class("pt-caption")
            .children(h.strong("Gateway.audit log"), h.span(String(s.audit.length) + " receipts")),
          s.audit.map(({ stage, detail }, i) =>
            h.div
              .class("pt-row")
              .attr("data-stage", stage)
              .children(
                h.span(String(i + 1).padStart(2, "0")),
                h.span(stage === "issued" ? "Activity" : "State machine"),
                h.strong(stage),
                h.code(detail),
              ),
          ),
        ),
      ),
    )
}

export const gatewayLab = commandPanel(
  "gateway-layers",
  "SplitOrder · Gateway.authorize",
  "One `Port.make` binding serves both `.as()` occurrences with distinct `address.occurrence` values, swapping the Layer swaps the behavior without touching `SplitOrder`, and per-instance scoped state isolates activation and finalizer cleanup across instances.",
  Effect.map(openGateway, (dispatch) => (action) => Effect.map(dispatch(action), gateway)),
  { prefix: "pt", styles, loading: "LiveGateway" },
)

const Choice = Schema.Literals(["audit", "direct", "missing", "reserved"])
function diagnostic({ key, message }: Effect.Success<ReturnType<typeof probe>>): Draw {
  const { code, check, call, stage } = probes[key]
  return (h) =>
    h.div.children(
      h.div
        .class("pt-probes")
        .attrs({ role: "group", "aria-label": "Scenario" })
        .children(Choice.literals.map((id) => button(h, id, probes[id].label, { pressed: id === key }))),
      h.div
        .class("pt-result")
        .attr("role", "status")
        .children(
          h.div
            .class("pt-example")
            .children(
              h.h4("Compile-time (TypeScript)"),
              h.dl.children(
                h.div.children(h.dt("Example"), h.dd.children(h.code.children(breakIdentifier(h, call)))),
                metric(h, "Diagnostic", code + " · " + check),
              ),
            ),
          h.div
            .class("pt-runtime")
            .children(
              h.h4.children("Runtime (types bypassed)", h.span("Live")),
              h.dl.children(metric(h, "Stage caught", stage), metric(h, "Runtime violation", message)),
            ),
        ),
    )
}

export const bindingProbe = commandPanel(
  "port-bindings",
  "Live boundary enforcement probe",
  "Here is what TypeScript and the Motive runtime catch when a Port boundary is wired incorrectly:",
  Effect.succeed((action: string) =>
    Effect.map(probe(Schema.is(Choice)(action) ? action : "audit"), diagnostic),
  ),
  { prefix: "pt", loading: "Gateway.of", resettable: false },
)
