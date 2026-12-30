import { Cause, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { CardDeclined } from "../../lessons/charts/checkout.js"
import type { Explorable } from "../../contracts.js"
import { button, type UI } from "../scopedInstrument.js"
import { inspect, settle, start, submit } from "./runtime.js"
import { styles } from "./styles.js"

const title = "Two-Phase Checkout Bench"
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("CheckoutCursor")({}) {
  current: ReturnType<typeof settle> = { run: start() }
}

function initial() {
  return { cursor: new Cursor(), revision: 0, amount: "42", restart: false }
}

function card(error: unknown) {
  const declined = Schema.decodeUnknownSync(CardDeclined)(error)
  return declined._tag + " { reason: " + JSON.stringify(declined.reason) + " }"
}

function reasons(h: UI, cause: Cause.Cause<unknown>) {
  return cause.reasons.map((reason, index) => {
    const payload = Cause.isFailReason(reason)
      ? card(reason.error)
      : Cause.isDieReason(reason)
        ? JSON.stringify(reason.defect instanceof Error ? reason.defect.message : reason.defect)
        : String(reason.fiberId)
    return h.code
      .class("co-reason")
      .children(h.span(index + ":"), h.span(reason._tag + "(" + payload + ")"))
  })
}

function tree(h: UI, { snapshot, input }: ReturnType<typeof inspect>) {
  const node = (path: string) => {
    const active = snapshot.configuration.includes(path)
    return h.div
      .class("co-node")
      .attr("data-active", String(active))
      .attr("data-state-path", path)
      .children(
        h.code(path.split(".").at(-1) || "Order"),
        active && h.span.class("ms-sr-only").children("active"),
        path === "Checkout.Authorizing" &&
          input &&
          h.div
            .class("co-armed")
            .children(h.strong("AuthorizePayment armed"), h.code("{ total: " + input.total + " }")),
      )
  }
  return h.div
    .class("co-tree")
    .attr("data-status", snapshot._tag)
    .attrs({ role: "group", "aria-label": "Snapshot configuration" })
    .children(
      node(""),
      h.div
        .class("co-branch")
        .children(
          node("Draft"),
          node("Checkout"),
          h.div.class("co-branch").children(node("Checkout.Authorizing"), node("Checkout.Authorized")),
          node("Fulfilled"),
          node("Declined"),
        ),
    )
}

const Bench = Html.component({
  name: "CheckoutBench",
  props: Schema.Struct({}),
  model: Schema.Struct({
    cursor: Cursor,
    revision: Schema.Int,
    amount: Schema.String,
    restart: Schema.Boolean,
  }),
  message: Schema.String,
  restore: false,
}).make({
  init: initial,
  head: () => [HtmlHead.style(styles)],
  update({ model }, message) {
    if (message === "Reset") return initial()
    const { cursor, amount, restart } = model
    const { run } = cursor.current
    if (run.snapshot._tag !== "Running") return model
    if (run.snapshot.configuration.includes("Draft")) {
      if (message.startsWith("$")) return { ...model, amount: message.slice(1) }
      if (message === "restart") return { ...model, restart: !restart }
      if (message !== "SubmitOrder" || !amount || !Number.isFinite(Number(amount))) return model
      cursor.current = { run: submit(run, Number(amount), restart) }
    } else if (
      message === "authorize" ||
      message === "decline" ||
      message === "double" ||
      message === "crash"
    ) {
      cursor.current = settle(run, message)
    } else return model
    return { ...model, revision: model.revision + 1 }
  },
  view(h, { cursor, amount, restart }) {
    const { run, cause } = cursor.current
    const state = inspect(run)
    const { snapshot, send, rows, last, order, input, error, receipt, reentered } = state
    const draft = snapshot.configuration.includes("Draft")
    const status = snapshot._tag
    const valid = !!amount && Number.isFinite(Number(amount))
    const refused = send?.outcome === "Refused"
    const failed = status === "Error" || status === "Escalated"
    return h.div
      .class("co", "co-bench")
      .attrs({ "data-explorable": "checkout-bench", "aria-label": title, role: "group" })
      .children(
        h.div.class("co-bar").children(h.h3(title), button(h, "Reset", "Reset")),
        h.div
          .class("co-status")
          .attrs({ role: "status", "aria-atomic": "true", "data-status": status })
          .children(
            h.strong(status),
            h.code("seq #" + snapshot.seq),
            h.code(snapshot.configuration.map((path) => path.split(".").at(-1) || "Order").join(" → ")),
            refused && h.strong.class("co-warn").children("Refused"),
            input && h.span.class("ms-sr-only").children("AuthorizePayment armed, total " + input.total),
          ),
        h.div.class("co-grid").children(
          h.div.class("co-panel").children(
            draft && [
              h.label.class("co-amount").children(
                "Order total ($)",
                h.input
                  .attrs({ type: "number", step: "any", inputmode: "decimal", required: "" })
                  .value(amount)
                  .on("input", (e) => "$" + e.value),
              ),
              h.div
                .class("co-picks")
                .children(
                  [0, 42, 500, 501].map((n) =>
                    button(h, "$" + n, "$" + n, true, valid && Number(amount) === n),
                  ),
                ),
              h.span.class("co-hint").children("The gateway declines totals over $500."),
              h.label
                .class("co-restart")
                .children(
                  h.input
                    .attrs({ type: "checkbox", "data-command": "restart" })
                    .checked(restart)
                    .on("change", "restart"),
                  h.code("restart: " + restart + " · .reenter()"),
                ),
              button(h, "SubmitOrder", "Submit order", valid),
              h.div
                .class("co-guard")
                .children(
                  h.strong("hasPositiveTotal"),
                  h.code(
                    send ? "event.total (" + state.sentTotal + ") > 0" : "event.total > 0",
                    send && h.strong.class("co-warn").children(" → " + !refused + ", " + send.outcome),
                  ),
                ),
              h.code.class("co-idle").children("AuthorizePayment: idle"),
            ],
            input && [
              button(h, "authorize", "Run authorize(" + input.total + ")"),
              h.div
                .class("co-probes")
                .children(
                  button(h, "decline", "Decline (Fail)"),
                  button(h, "crash", "SDK crash (Die)"),
                  button(h, "double", "Double decline (Fail + Fail)"),
                ),
            ],
            receipt &&
              h.div
                .class("co-saved")
                .children(
                  h.strong(reentered ? "Order exited and re-entered" : "Order retained"),
                  h.code("Order.total " + (reentered ? "reset to " : "kept at ") + order.total),
                  h.code("Fulfilled.value.receiptId: " + receipt),
                ),
            !draft &&
              send &&
              h.div
                .class("co-guard")
                .children(
                  h.code("SubmitOrder({ total: " + state.sentTotal + ", restart: " + restart + " })"),
                  h.code(
                    "hasPositiveTotal → ",
                    h.strong.class("co-ok").children(!refused + ", " + send.outcome),
                  ),
                ),
          ),
          tree(h, state),
        ),
        h.div
          .class("co-fields")
          .children(h.code("Order.total: " + order.total), h.code("Order.restart: " + order.restart)),
        receipt &&
          h.div
            .class("co-rollup")
            .children(
              h.strong("One macrostep #" + last.seq + " · " + last.microsteps + " microsteps"),
              h.code(last.trigger + " → Authorized → State.done(Checkout) → Fulfilled"),
            ),
        failed &&
          cause &&
          h.div
            .class("co-cause")
            .children(
              h.div(h.strong("event.error"), h.code(error ? card(error) : "bypassed on Die")),
              h.div(
                h.strong(status === "Error" ? "event.cause.reasons" : "AuthorizePayment.Defect"),
                reasons(h, cause),
              ),
              h.div(h.strong("snapshot.cause"), reasons(h, snapshot.cause)),
            ),
        status !== "Running" && h.div.class("co-reset").children(button(h, "Reset", "Reset checkout")),
        h.div
          .class("co-log")
          .children(
            h.table
              .attr("aria-label", "Checkout trace")
              .children(
                h.thead(
                  h.tr(
                    ["Seq", "Trigger", "Outcome", "Microsteps"].map((label) =>
                      h.th.attr("scope", "col").children(label),
                    ),
                  ),
                ),
                h.tbody(
                  rows.map((row) =>
                    h.tr(
                      h.td("#" + row.seq),
                      h.td(row.trigger),
                      h.td(row.outcome),
                      h.td
                        .attr("data-unit", row.microsteps === 1 ? "microstep" : "microsteps")
                        .children(String(row.microsteps)),
                    ),
                  ),
                ),
              ),
          ),
      )
  },
})

export const bench: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Order → Checkout → Authorizing, with AuthorizePayment armed and waiting on the gateway reply.",
  render: (h, key) => Bench(h, { key, props: {} }),
}
