import { Effect } from "effect"
import { button, commandPanel, type Draw, type UI } from "./CommandPanel.js"
import { openGateway } from "./ports/runtime.js"
import { styles } from "./ports/styles.js"

type Reading = Effect.Success<ReturnType<Effect.Success<typeof openGateway>>>
function metric(h: UI, name: string, value: string) {
  return h.div.children(h.dt(name), h.dd(value))
}
function gateway(s: Reading): Draw {
  return (h) =>
    h.div.children(
      h.div.class("pt-layers").children(
        h.strong("Active Layer"),
        h.div
          .class("pt-switch")
          .attrs({ role: "group", "aria-label": "Active Layer" })
          .children(
            button(h, "Sandbox", "Sandbox", { pressed: s.mode === "Sandbox" }),
            button(h, "Per-Instance", "Per-instance scoped", { pressed: s.mode === "Per-Instance" }),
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
