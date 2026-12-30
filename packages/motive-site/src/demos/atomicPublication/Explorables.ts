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
        .children(failure ? "Fold execution up to abort" : phases ? "Committed trace" : "Scratchpad"),
      state.command !== "Reset" && [
        h.div
          .class("cw-phase")
          .children(
            h.strong("Exit · " + (phases?.exit.join(", ") ?? "Reviewing")),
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
            h.code(
              rush
                ? ".update(Stock, { held: true })"
                : ".update(Order, { orderId: " + JSON.stringify(phases ? order.orderId : "") + " })",
            ),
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
    const { frames, failure, seq, plan, timers, emits } = state
    const status = failure
      ? "Rolled back · 0 writes committed"
      : frames
        ? "Committed atomically · #1 → #" + seq
        : "Reset to #" + seq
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
          .children(h.h3.attr("id", "commit-wall").children(title), button(h, "Reset", "Reset to #1")),
        h.div
          .class("cw-bar")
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
                h.div
                  .class("cw-caption")
                  .children(
                    "Simulator · changes after birth: " + frames + (frames === 1 ? " frame" : " frames"),
                  ),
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
  const { receipt, healthy, attempts, seq } = state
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
        .children(button(h, "Confirm", confirm, !receipt), button(h, "Retry", "Step next retry", retry)),
      h.div.class("cw-grid").children(
        h.div
          .class("cw-pane")
          .children(
            h.h4("Committed head and caller receipt"),
            h.div.class("cw-caption").children("StatechartEngine.layerMemory"),
            snapshot(h, state),
            receipt &&
              h.div
                .class("cw-phase")
                .children(
                  h.code("send.ConfirmOrder → " + receipt),
                  h.strong.class("cw-ok").children("Head #" + seq + " stands (never rolled back)"),
                ),
          ),
        h.div.class("cw-pane").children(
          h.h4("Post-commit outbox"),
          h.div.class("cw-caption").children("OrderConfirmed"),
          h.strong
            .attr("role", "status")
            .class(last?.exit === "Failure" ? "cw-bad" : "cw-ok")
            .children(status),
          attempts.map(({ redelivery, stamp, idempotencyKey, status, exit }, i) =>
            h.div
              .class("cw-phase")
              .key(String(i))
              .children(
                h.strong("Attempt " + (i + 1)),
                h.span
                  .class(exit === "Failure" ? "cw-bad" : "cw-ok")
                  .children("HTTP " + status + " · " + exit),
                h.code("redelivery: " + JSON.stringify(redelivery)),
                h.code("stamp: { seq: " + stamp.seq + ", actionIndex: " + stamp.actionIndex + " }"),
                h.code("idempotencyKey: ", h.span.class("cw-key").children(idempotencyKey)),
              ),
          ),
        ),
      ),
      last?.exit === "Failure" &&
        !retry &&
        h.div
          .class("cw-note")
          .children(
            "On Cluster SQL, the exhausted row stays in the duties table, shows up in outboxPending, and can be replayed later with StatechartOps.redriveOutbox(chartName, instanceId, rowIds?).",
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
    () => (h) => h.div.class("cw-note").children("StatechartEngine.layerMemory"),
    () => Effect.map(openDelivery, (dispatch) => (command) => Effect.map(dispatch(command), delivery)),
  ),
}
