import { Effect, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { button, instruments, type UI, type Draw } from "../scopedInstrument.js"
import { fold, maxAttempts, openDelivery, type Delivery } from "./runtime.js"
import { styles } from "./styles.js"

const confirm = 'Send ConfirmOrder ("A17")'
const title = "The Commit Wall"
type Fold = ReturnType<typeof fold>

function snapshot(h: UI, state: Fold | Delivery) {
  const { seq, paths, order, stock } = state
  return h.div
    .class("cw-snapshot")
    .children(
      h.div.class("cw-head").children(h.strong("#" + seq), h.div(paths.map((path) => h.code(path)))),
      h.code("Order.orderId: " + JSON.stringify(order.orderId)),
      h.code("Order.audit: [" + order.audit.map((value) => JSON.stringify(value)).join(", ") + "]"),
      stock && h.code("Stock.held: " + stock.held),
    )
}

function scratch(h: UI, state: Fold) {
  const { failure, phases, emits, timers, order } = state
  const rush = state.command === "Rush"
  return h.div
    .class("cw-pane")
    .children(
      h.h4("Proposed fold"),
      h.div
        .class("cw-caption")
        .children(
          failure ? "Reconstructed phases up to failure" : phases ? "Committed trace" : "Scratchpad",
        ),
      state.command !== "Reset" && [
        h.div
          .class("cw-phase")
          .children(
            h.strong("Exit · " + (phases?.exit.join(", ") ?? "Stock, Reviewing, Checks")),
            failure && h.span.class("cw-bad").children("Discarded"),
            h.div
              .class(failure ? "cw-discarded" : "")
              .children(
                h.code("Order.audit → " + JSON.stringify(phases ? order.audit.slice(0, 1) : ["exit"])),
                h.code("emit(" + (phases ? emits[0]! : "ReviewExited") + ")"),
              ),
          ),
        h.div
          .class("cw-phase")
          .children(
            h.strong("Transition · " + (phases?.transition.join(", ") ?? (rush ? "Stock" : "Reviewing"))),
            rush
              ? h.code(".update(Stock, () => ({ held: true }))")
              : phases
                ? h.code("Order.orderId → " + JSON.stringify(order.orderId))
                : h.code("Schema.decodeSync(", h.wbr, "Schema.NonEmptyString)(", '""', ")"),
            failure
              ? h.div
                  .class("cw-fault")
                  .children(
                    h.code(breakLongIdentifier(h, failure)),
                    h.span(
                      rush ? "Checks.Stock is in the exit set." : "Order.orderId · Schema.NonEmptyString",
                    ),
                  )
              : h.code("emit(" + emits[1]! + ")"),
          ),
        h.div
          .class("cw-phase")
          .children(
            h.strong("Entry · " + (phases?.entry.join(", ") ?? "Confirmed")),
            failure
              ? h.div.class("cw-caption").children("Never reached. DispatchDeadline never armed.")
              : h.code("arm(" + timers[0]!.name + ")"),
          ),
      ],
    )
}

const Wall = Html.component({
  name: "OrderCommitWall",
  props: Schema.Struct({}),
  model: Schema.Struct({ command: Schema.String }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ command: "Rush" }),
  update: (_, command) => ({ command }),
  head: () => [HtmlHead.style(styles)],
  view(h, { command }) {
    const state = fold(command)
    const { committedRows, failure, seq, plan, timers, emits } = state
    const status = failure
      ? "Rolled back · #1 unchanged"
      : committedRows
        ? "Committed atomically · #1 → #" + seq
        : "Starting snapshot · #" + seq
    return h.section
      .class("cw-instrument")
      .attrs({
        id: wall.id,
        "data-explorable": "commit-wall",
        "aria-label": title,
        "data-command-state": command,
      })
      .children(
        h.div
          .class("cw-heading")
          .children(h.h3.attr("id", "commit-wall").children(title), button(h, "Reset", "Show #1")),
        h.div
          .class("cw-forks")
          .attr("id", "order-forks")
          .children("Each send starts an independent simulator fork at #1."),
        h.div
          .class("cw-bar")
          .attrs({ role: "group", "aria-labelledby": "order-forks" })
          .children(
            button(h, "Rush", "Send Rush", true, command === "Rush"),
            button(h, "Confirm", confirm, true, command === "Confirm"),
            button(h, "Empty", 'Send ConfirmOrder ("")', true, command === "Empty"),
          ),
        h.div.class("cw-status").attr("role", "status").children(h.strong(status)),
        h.div
          .class("cw-grid")
          .children(
            scratch(h, state),
            h.div
              .class("cw-pane")
              .children(
                h.h4("Committed snapshot and outbox"),
                h.div.class("cw-caption").children("Committed trace rows after birth: " + committedRows),
                snapshot(h, state),
                h.div
                  .class("cw-phase")
                  .children(
                    h.strong("Committed plan"),
                    plan.length
                      ? plan.map((item) =>
                          h.code(
                            item.kind +
                              ": " +
                              item.name +
                              (item.kind === "Start" ? " (+" + timers[0]!.minutes + "m)" : ""),
                          ),
                        )
                      : [
                          h.code("Empty (" + emits.length + " emits, " + timers.length + " timers armed)"),
                          h.code("ReviewExited: not published"),
                        ],
                  ),
              ),
          ),
      )
  },
})

export const wall: Explorable = {
  id: "beat-3",
  _tag: "Explorable",
  title,
  outcome: "UpdateTargetMustRemainActive",
  render: (h, key) => Wall(h, { key, props: {} }),
}

function delivery(state: Delivery): Draw {
  const { outcome, healthy, attempts, seq } = state
  const first = attempts[0]
  const last = attempts.at(-1)
  const retry = last?.exit === "Failure" && attempts.length < maxAttempts
  const status = !last
    ? "Empty"
    : last.exit === "Success"
      ? "Delivered"
      : retry
        ? "Retrying (attempt " + attempts.length + " of " + maxAttempts + " failed)"
        : "Exhausted (" + attempts.length + "/" + maxAttempts + ")"
  return (h) =>
    h.div.children(
      h.div
        .class("cw-bar")
        .children(
          h.strong("Fulfillment webhook"),
          button(h, "Fail", "Fail (HTTP 500)", true, !healthy),
          button(h, "Healthy", "Healthy (HTTP 200)", true, healthy),
        ),
      h.div
        .class("cw-bar")
        .children(button(h, "Confirm", confirm, !outcome), button(h, "Retry", "Step next retry", retry)),
      h.div.class("cw-grid").children(
        h.div
          .class("cw-pane")
          .children(
            h.h4("Committed head and send outcome"),
            h.div.class("cw-caption").children(h.code("StatechartEngine.layerMemory")),
            snapshot(h, state),
            outcome &&
              h.div
                .class("cw-phase")
                .children(
                  h.code("send.ConfirmOrder → " + outcome),
                  h.strong.class("cw-ok").children("Head #" + seq + " stands (never rolled back)"),
                ),
          ),
        h.div.class("cw-pane").children(
          h.h4("Post-commit outbox"),
          h.div
            .class("cw-caption")
            .children(h.code("OrderConfirmed"), attempts.length > 1 && "Same key on every attempt"),
          h.strong
            .attr("role", "status")
            .class(last?.exit === "Failure" ? "cw-bad" : "cw-ok")
            .children(status),
          first &&
            h.div
              .class("cw-identity")
              .children(
                h.code(
                  "stamp: { seq: " + first.stamp.seq + ", actionIndex: " + first.stamp.actionIndex + " }",
                ),
                h.code("idempotencyKey: ", h.span.class("cw-key").children(first.idempotencyKey)),
              ),
          attempts.map(({ redelivery, status, exit }, i) =>
            h.div
              .class("cw-attempt")
              .key(String(i))
              .children(
                h.strong("Attempt " + (i + 1)),
                " · ",
                h.span.class(exit === "Failure" ? "cw-bad" : "cw-ok").children("HTTP " + status),
                " · ",
                h.code("redelivery: " + JSON.stringify(redelivery)),
              ),
          ),
        ),
      ),
      last?.exit === "Failure" &&
        !retry &&
        h.div
          .class("cw-note")
          .children(
            "Memory drops the exhausted duty. Cluster SQL keeps it in ",
            h.code("duties"),
            ". Find its ID in ",
            h.code("outboxPending"),
            " and pass a nonempty list of IDs to ",
            h.code("StatechartOps.", h.wbr, "redriveOutbox(", h.wbr, "chartName, instanceId, rowIds)"),
            ". Omitting ",
            h.code("rowIds"),
            " only nudges pending duties.",
          ),
    )
}

const instrument = instruments("Order", "cw", "order-retry", "")
export const outbox: Explorable = {
  _tag: "Explorable",
  outcome: "OrderConfirmed · fresh → reclaimed",
  ...instrument(
    "order-retry",
    "Across the Commit Wall",
    () => (h) => h.div.class("cw-note").children(h.code("StatechartEngine.layerMemory")),
    () => Effect.map(openDelivery, (dispatch) => (command) => Effect.map(dispatch(command), delivery)),
  ),
}
