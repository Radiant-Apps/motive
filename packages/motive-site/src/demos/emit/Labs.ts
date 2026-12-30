import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { approve, Envelope, receive, replay, simulate, validId } from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function button(h: UI, command: string, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function field(h: UI, label: string, value: string | number) {
  return h.div.children(h.dt(label), h.dd(String(value)))
}

function badge(h: UI, state: string) {
  return h.code.class("em-state").attr("data-state", state).children(state)
}

function intent(h: UI, result: ReturnType<typeof simulate>) {
  const first = result.emits[0]
  return h.div
    .class("em-intent")
    .children(
      h.code("decision.plan"),
      h.strong(String(result.emits.length), first ? " Emit intent" : " Emit intents"),
      first ? [h.div("Event payload"), h.code(JSON.stringify(first.event, null, 2))] : h.code("[]"),
    )
}

const receiptTitle = "Plan, deliver and deduplicate a receipt"
const comparisonTitle = ".emit() vs. .raise() on the same schema"

const Receiver = Schema.Struct({
  orderId: Schema.String,
  bound: Schema.Boolean,
  deduplicate: Schema.Boolean,
  state: Schema.NullOr(Schema.String),
  calls: Schema.Array(Envelope),
})

function initial(): typeof Receiver.Type {
  return { orderId: "order-42", bound: true, deduplicate: true, state: null, calls: [] }
}

function send(model: typeof Receiver.Type) {
  const { state, delivery } = approve(model.orderId, model.bound)
  return { ...model, state, calls: delivery ? [...model.calls, delivery] : model.calls }
}

function latest({ state, bound, calls }: typeof Receiver.Type) {
  return state && bound ? calls.findLast((call) => call.redelivery === "fresh") : undefined
}

const Receipt = Html.component({
  name: "EmitReceipt",
  props: Schema.Struct({}),
  model: Receiver,
  message: Schema.String,
  restore: false,
}).make({
  init: () => send(initial()),
  update: ({ model }, command) => {
    if (command === "reset") return initial()
    if (command === "approve") return send(model)
    if (command === "naive" || command === "idempotent")
      return { ...model, deduplicate: command === "idempotent" }
    if (command.startsWith("id:")) return { ...model, orderId: command.slice(3), state: null }
    if (command === "bound" || command === "unbound") {
      const bound = command === "bound"
      return bound === model.bound ? model : { ...model, bound, state: null }
    }
    const delivery = latest(model)
    if (delivery && (command === "reclaimed" || command === "redriven"))
      return { ...model, calls: [...model.calls, replay(delivery, command)] }
    return model
  },
  head: () => [HtmlHead.style(styles)],
  view(h, model) {
    const { orderId, bound, deduplicate, state, calls } = model
    const valid = validId(orderId) && orderId.trim().length > 0
    const delivery = latest(model)
    const rows = receive(calls, deduplicate)
    return h.div
      .class("em-lab")
      .attrs({ "data-explorable": "emit-receipt", role: "group", "aria-label": receiptTitle })
      .children(
        h.div.class("em-header").children(h.h3(receiptTitle), button(h, "reset", "Reset")),
        h.div.class("em-section").children(
          h.div.class("em-bar").children(
            h.h4("Committed plan ", h.span("(Simulator)")),
            h.label(
              "Order ID",
              h.input
                .attrs({
                  type: "text",
                  autocomplete: "off",
                  spellcheck: "false",
                  "aria-invalid": valid ? "false" : "true",
                  "aria-describedby": valid ? undefined : "emit-id-error",
                })
                .value(orderId)
                .on("input", ({ value }) => "id:" + value),
            ),
          ),
          valid
            ? h.div
                .class("em-pair")
                .attr("role", "status")
                .children(
                  (["plain", "outward"] as const).map((mode) => {
                    const result = simulate(mode, orderId)
                    return h.div
                      .class("em-result")
                      .children(
                        h.div
                          .class("em-bar")
                          .children(
                            h.strong(mode === "plain" ? "Plain Approve" : "Approve with .emit()"),
                            badge(h, result.state),
                          ),
                        intent(h, result),
                      )
                  }),
                )
            : h.div
                .class("em-invalid")
                .attrs({ role: "alert", id: "emit-id-error" })
                .children(
                  "Error: Use a nonempty Order ID up to 255 bytes without the reserved child- prefix.",
                ),
        ),
        h.div.class("em-section em-engine").children(
          h.h4("Live delivery ", h.code("StatechartEngine.layerMemory")),
          h.div("Send Approve on a new instance of the state machine with ", h.code(".emit()"), "."),
          h.div.class("em-actions").children(
            h.div
              .class("em-row")
              .attrs({ role: "group", "aria-label": "Handler binding" })
              .children(
                button(h, "unbound", "Unbound (toLayer())", !bound),
                button(h, "bound", "Bound handler", bound),
              ),
            button(h, "approve", "Send Approve", undefined, !valid),
          ),
          h.div
            .class("em-live")
            .attr("role", "status")
            .children(
              state
                ? [
                    h.div
                      .class("em-row")
                      .children(
                        badge(h, state),
                        delivery
                          ? h.code(delivery.event._tag, " · ", delivery.event.orderId)
                          : "No destination. No handler ran.",
                      ),
                    delivery &&
                      h.dl(
                        field(h, "redelivery", JSON.stringify(delivery.redelivery)),
                        field(
                          h,
                          "stamp",
                          `{ seq: ${delivery.stamp.seq}, actionIndex: ${delivery.stamp.actionIndex} }`,
                        ),
                        field(h, "idempotencyKey", delivery.idempotencyKey),
                      ),
                  ]
                : "Waiting for Approve.",
            ),
        ),
        h.div.class("em-section em-replay").children(
          h.h4("Simulated crash redelivery"),
          h.div(
            "Replay the latest delivery with the same key and a different redelivery flag. Switch receivers to compare the same calls.",
          ),
          h.div
            .class("em-row")
            .children(
              button(h, "idempotent", "Idempotent receiver", deduplicate),
              button(h, "naive", "Naive receiver", !deduplicate),
            ),
          h.div
            .class("em-row")
            .children(
              button(h, "reclaimed", "Replay reclaimed", undefined, !delivery),
              button(h, "redriven", "Replay redriven", undefined, !delivery),
            ),
          h.div
            .class("em-log")
            .attrs({ role: "status", "aria-atomic": "true" })
            .children(
              rows.length === 0
                ? "Send Approve with a bound handler to record a delivery."
                : [
                    h.dl(
                      field(h, "Handler calls", rows.length),
                      field(h, "Receipts issued", rows.filter((r) => r.issued).length),
                    ),
                    ...rows.map((row) =>
                      h.div
                        .class("em-call")
                        .children(
                          h.code(row.orderId),
                          h.code.attr("data-flag", row.redelivery).children(row.redelivery),
                          h.strong
                            .attr(
                              "data-receipt",
                              !row.repeated ? "issued" : row.issued ? "duplicate" : "skipped",
                            )
                            .children(
                              row.repeated
                                ? row.issued
                                  ? "Duplicate receipt"
                                  : "Already issued"
                                : "Receipt issued",
                            ),
                          h.code
                            .class("em-key")
                            .children(
                              row.repeated ? "Same key · " : "Fresh key · ",
                              row.idempotencyKey.slice(0, 8),
                              "...",
                              row.idempotencyKey.slice(-8),
                            ),
                        ),
                    ),
                  ],
            ),
        ),
      )
  },
})

const Compare = Html.component({
  name: "CompareEmitRaise",
  props: Schema.Struct({}),
  model: Schema.Boolean,
  message: Schema.String,
  restore: false,
}).make({
  init: () => false,
  update: (_, command) => command === "approve",
  view(h, sent) {
    return h.div
      .class("em-lab")
      .attrs({ "data-explorable": "emit-raise", role: "group", "aria-label": comparisonTitle })
      .children(
        h.div
          .class("em-header")
          .children(
            h.h3(comparisonTitle),
            h.div
              .class("em-row")
              .children(
                button(h, "approve", "Send Approve to both", undefined, sent),
                button(h, "reset", "Reset"),
              ),
          ),
        h.div.class("em-section").children(
          h.div("Local rule on Approved in both Simulator runs"),
          h.code("on(ReceiptRequested, ReceiptLogged)"),
          h.div.class("em-pair").children(
            (["emit", "raise"] as const).map((mode) => {
              const result = sent && simulate(mode, "order-42")
              return h.div.class("em-result").children(
                h.h4(h.code(".", mode, "(ReceiptRequested, …)")),
                h.div
                  .class("em-trace")
                  .attr("role", "status")
                  .children(
                    result
                      ? [
                          badge(h, result.state),
                          h.div("Entered in one macrostep"),
                          h.code(result.entries.join(" → ")),
                          intent(h, result),
                        ]
                      : badge(h, "Pending"),
                  ),
              )
            }),
          ),
        ),
      )
  },
})

export const receiptLab: Explorable = {
  _tag: "Explorable",
  title: receiptTitle,
  outcome: "Replay the same key twice and compare the receipts issued by each receiver.",
  render: (h, key) => Receipt(h, { key, props: {} }),
}
export const comparisonLab: Explorable = {
  _tag: "Explorable",
  title: comparisonTitle,
  outcome: "Only .raise() reaches ReceiptLogged within the same macrostep.",
  render: (h, key) => Compare(h, { key, props: {} }),
}
