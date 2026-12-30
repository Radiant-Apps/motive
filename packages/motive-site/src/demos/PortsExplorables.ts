import { Effect, Schema } from "effect"
import { breakIdentifier } from "../components/Html.js"
import { button, commandPanel, type Draw, type UI } from "./CommandPanel.js"
import { openGateway, orders, probe, probes } from "./ports/runtime.js"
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
      h.div.class("pt-orders").children(
        ...orders.map((id) => {
          const started = s.started.includes(id)
          const status = id === orders[0] && s.interrupted ? "closed" : "running"
          return button(h, id, started ? id + " " + status : "Start & run " + id, { disabled: started })
        }),
        button(h, "interrupt", "Interrupt order-101", {
          disabled: !s.started.includes(orders[0]) || s.interrupted,
        }),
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
            metric(h, "Finalizers", s.closed.map((id) => "Closed " + id).join(", ") || "None"),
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
          h.dl
            .class("pt-example")
            .children(
              h.div.children(
                h.dt("TypeScript example"),
                h.dd.children(h.code.children(breakIdentifier(h, call))),
              ),
            ),
          h.dl.children(
            metric(h, "TypeScript check", code + " · " + check),
            metric(h, "Stage caught", stage),
            metric(h, "Driver violation", message),
          ),
        ),
      h.div
        .class("pt-note")
        .children(
          "When types are bypassed at the memory engine boundary, ",
          h.code("PortBindingRequired"),
          " and ",
          h.code("DuplicatePortBinding"),
          " surface inside ",
          h.code("InvalidRegistrable"),
          " / ",
          h.code("ActivationFailed"),
          ".",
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
