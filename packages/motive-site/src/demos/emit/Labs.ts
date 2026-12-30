import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { approve, receive, replay, simulate, validId, type Envelope } from "./runtime.js"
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

function intent(h: UI, result: ReturnType<typeof simulate>) {
  const first = result.emits[0]
  return h.div
    .class("em-intent")
    .children(
      h.strong(String(result.emits.length), first ? " Emit intent" : " Emit intents"),
      h.code(first ? JSON.stringify(first.event, null, 2) : "[]"),
    )
}

const receiptTitle = "Plan, deliver and deduplicate a receipt"
const comparisonTitle = ".emit() vs. .raise() on the same schema"

class Trial extends Schema.Class<Trial, { readonly brand: unique symbol }>("ReceiptTrial")({}) {
  state?: string
  calls: Envelope[] = []
}

const initial = () => ({
  trial: new Trial(),
  revision: 0,
  orderId: "order-42",
  bound: true,
  deduplicate: true,
})

const Receipt = Html.component({
  name: "EmitReceipt",
  props: Schema.Struct({}),
  model: Schema.Struct({
    trial: Trial,
    revision: Schema.Int,
    orderId: Schema.String,
    bound: Schema.Boolean,
    deduplicate: Schema.Boolean,
  }),
  message: Schema.String,
  restore: false,
}).make({
  init: initial,
  update: ({ model }, command) => {
    if (command === "reset") return initial()
    if (command.startsWith("id:")) return { ...model, orderId: command.slice(3), trial: new Trial() }
    if (command === "naive" || command === "idempotent")
      return { ...model, deduplicate: command === "idempotent" }
    if (command === "bound" || command === "unbound") {
      const bound = command === "bound"
      return bound === model.bound ? model : { ...model, bound, trial: new Trial() }
    }
    const { orderId, bound } = model
    const trial = command === "approve" ? new Trial() : model.trial
    const first = trial.calls[0]
    if (command === "approve" || command === "second") {
      const live = approve(command === "second" ? secondId(orderId) : orderId, bound)
      trial.state = live.state
      if (live.delivery) trial.calls.push(live.delivery)
    } else if (first && (command === "reclaimed" || command === "redriven")) {
      trial.calls.push(replay(first, command))
    }
    return { ...model, trial, revision: model.revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { trial, orderId, bound, deduplicate }) {
    const valid = validId(orderId) && orderId.trim().length > 0
    const first = trial.calls[0]
    const rows = receive(trial.calls, deduplicate)
    const second = rows.some((row) => row.orderId !== orderId)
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
                            h.code.class("em-state").children(result.state),
                          ),
                        h.code("decision.plan"),
                        intent(h, result),
                      )
                  }),
                )
            : h.div
                .class("em-invalid")
                .attr("role", "alert")
                .children("Use a nonempty instance ID up to 255 bytes without the reserved child- prefix."),
        ),
        h.div.class("em-section em-engine").children(
          h.h4("Live delivery ", h.code("StatechartEngine.layerMemory")),
          h.div("Send Approve on a new instance of the state machine with ", h.code(".emit()"), "."),
          h.div
            .class("em-row")
            .children(
              button(h, "unbound", "Unbound (toLayer())", !bound),
              button(h, "bound", "Bound handler", bound),
              button(h, "approve", "Send Approve", undefined, !valid),
            ),
          h.div
            .class("em-live")
            .attr("role", "status")
            .children(
              trial.state
                ? [
                    h.div
                      .class("em-row")
                      .children(
                        h.code.class("em-state").children(trial.state),
                        first
                          ? h.code(first.event._tag, " · ", first.event.orderId)
                          : "No destination. No handler ran.",
                      ),
                    first &&
                      h.dl(
                        field(h, "redelivery", JSON.stringify(first.redelivery)),
                        field(
                          h,
                          "stamp",
                          `{ seq: ${first.stamp.seq}, actionIndex: ${first.stamp.actionIndex} }`,
                        ),
                        field(h, "idempotencyKey", first.idempotencyKey),
                      ),
                  ]
                : "Waiting for Approve.",
            ),
        ),
        h.div.class("em-section em-replay").children(
          h.h4("Simulated crash redelivery"),
          h.div(
            "Replay the first delivery with the same key and a different redelivery flag. Switching receivers compares the same calls. Approving another order runs the memory engine again.",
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
              button(h, "reclaimed", "Replay reclaimed", undefined, !first),
              button(h, "redriven", "Replay redriven", undefined, !first),
              button(h, "second", "Approve " + secondId(orderId), undefined, !first || second),
            ),
          h.div
            .class("em-log")
            .attrs({ role: "status", "aria-atomic": "true" })
            .children(
              !first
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
                          h.code(row.redelivery),
                          h.strong
                            .attr("data-duplicate", row.repeated && row.issued ? "true" : undefined)
                            .children(
                              row.repeated
                                ? row.issued
                                  ? "Duplicate receipt"
                                  : "Already issued"
                                : "Receipt issued",
                            ),
                          h.code
                            .class("em-key")
                            .children(row.repeated ? "Same key · " : "Fresh key · ", row.idempotencyKey),
                        ),
                    ),
                  ],
            ),
        ),
      )
  },
})

function secondId(orderId: string) {
  return orderId === "order-43" ? "order-44" : "order-43"
}

const Compare = Html.component({
  name: "CompareEmitRaise",
  props: Schema.Struct({}),
  model: Schema.Struct({ emit: Schema.Boolean, raise: Schema.Boolean }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ emit: false, raise: false }),
  update: ({ model }, command) =>
    command === "reset" ? { emit: false, raise: false } : { ...model, [command]: true },
  view(h, model) {
    return h.div
      .class("em-lab")
      .attrs({ "data-explorable": "emit-raise", role: "group", "aria-label": comparisonTitle })
      .children(
        h.div.class("em-header").children(h.h3(comparisonTitle), button(h, "reset", "Reset")),
        h.div.class("em-section").children(
          h.div("Local rule on Approved in both Simulator runs"),
          h.code("on(ReceiptRequested, ReceiptLogged)"),
          h.div.class("em-pair").children(
            (["emit", "raise"] as const).map((mode) => {
              const result = model[mode] && simulate(mode, "order-42")
              return h.div.class("em-result").children(
                h.h4(h.code(".", mode, "(ReceiptRequested, …)")),
                button(h, mode, "Send Approve with ." + mode + "()", undefined, !!result),
                h.div
                  .class("em-trace")
                  .attr("role", "status")
                  .children(
                    result
                      ? [
                          h.code.class("em-state").children(result.state),
                          h.div("Entered in one macrostep"),
                          h.code(result.entries.join(" → ")),
                          h.code("decision.plan"),
                          intent(h, result),
                        ]
                      : h.code.class("em-state").children("Pending"),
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
