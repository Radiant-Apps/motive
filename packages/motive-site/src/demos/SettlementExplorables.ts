import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { Deliveries, queue, Redemption } from "./settlement/runtime.js"
import { styles } from "./settlement/styles.js"

type UI = SiteView<string>

function button(h: UI, command: string, label: string, enabled = true, pressed?: boolean) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function lab<S extends Redemption | Deliveries>(
  id: string,
  title: string,
  outcome: string,
  start: (previous?: S, command?: string) => S,
  draw: (h: UI, state: S) => View.Content<string>,
): Explorable {
  class Session extends Schema.Class<Session, { readonly brand: unique symbol }>(id)({}) {
    current = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ session: Session, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ session: new Session(), revision: 0 }),
    update({ model: { session, revision } }, command) {
      if (command === "reset" || command === "retain" || command === "consumeOnSuccess")
        session.current = start(session.current, command)
      else session.current.dispatch(command)
      return { session, revision: revision + 1 }
    },
    head: () => (id === "voucher-redemption" ? [HtmlHead.style(styles)] : []),
    view(h, { session }) {
      return h.section
        .class("vs-lab")
        .attrs({ "aria-label": title, "data-explorable": id })
        .children(
          h.div.class("vs-head").children(h.h3(title), button(h, "reset", "Reset")),
          draw(h, session.current),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function fact(h: UI, label: string, value: string | number) {
  return h.div.children(h.dt(label), h.dd(String(value)))
}
function counters(h: UI, intents: number, callbacks: number, changes: number, cell = false) {
  return h.dl
    .class("vs-counts")
    .children(
      fact(h, cell ? "Committed intents delivered" : "Committed Consume intents", intents),
      fact(h, "settle() callbacks", callbacks),
      fact(h, cell ? "Cell mutations" : "Voucher store mutations", changes),
    )
}
function summary(s: Redemption) {
  if (s.state === "Failed") return "RedemptionFailed released the grant. The voucher is still intact."
  if (s.state === "Cancelled") {
    if (s.receipt === "None") return "Cancelled before publication. The voucher is still intact."
    if (s.receipt === "Published") return "The receipt was published. Checkout stayed Cancelled."
    return "Checkout stopped waiting. The receipt is still owed and the voucher decision stands."
  }
  if (s.state === "Redeemed")
    return "Redeem.Done delivered 25 credits and receipt-1. No second grant release."
  if (s.activity === "Publishing" && s.store.calls.callbacks > 1)
    return "Same commit ID and order. The store skipped the repeated debit."
  if (s.activity === "Publishing")
    return s.consume
      ? "The voucher is spent. Replay Consume to simulate a lost reply before confirming the receipt."
      : "The grant is closed. The voucher stays intact while the receipt waits for confirmation."
  return "Redeem voucher-1, reject the redemption or cancel the running attempt."
}

export const redemptionLab = lab<Redemption>(
  "voucher-redemption",
  "Redeem a voucher",
  "Replay a committed Consume while receipt-1 is pending. Only the callback count increases.",
  (previous, command) =>
    new Redemption(command === "retain" || command === "consumeOnSuccess" ? command : previous?.policy),
  (h, s) => {
    const running = s.activity === "Running"
    const { calls, credits } = s.store
    const spent = !credits.has("voucher-1")
    return h.div.children(
      h.div
        .class("vs-policy")
        .attrs({ role: "group", "aria-label": "Success policy" })
        .children(
          button(h, "retain", "Resource.retain", true, s.policy === "retain"),
          button(h, "consumeOnSuccess", "Resource.consumeOnSuccess", true, s.policy === "consumeOnSuccess"),
        ),
      h.div
        .class("vs-actions")
        .children(
          button(h, "redeem", "Redeem voucher", running),
          button(h, "reject", "Reject", running),
          button(h, "cancel", "Cancel", running || s.activity === "Publishing"),
          button(h, "replay", "Replay Consume", !!s.consume),
          button(h, "confirm", "Confirm receipt", s.receipt === "Publishing"),
        ),
      h.div
        .attr("role", "status")
        .children(
          h.dl
            .class("vs-record")
            .children(
              fact(h, "State machine", s.state),
              fact(h, "Redeem Activity", s.activity),
              fact(h, "Local release calls", calls.releases),
              fact(h, "Durable releaseGrant", calls.grants.at(-1) ?? "Pending"),
              fact(h, "voucher-1", spent ? "Consumed" : "Intact (25 credits)"),
              fact(h, "receipt-1", s.receipt === "Publishing" ? "Publishing (unconfirmed)" : s.receipt),
            ),
          counters(h, s.intents.size, calls.callbacks, calls.mutations),
          h.div.class("vs-summary").children(summary(s)),
        ),
    )
  },
)

export const cellLab = lab<Deliveries>(
  "settlement-cell",
  "Deliver settlements out of order",
  "A delayed Consume can wipe out a reissued voucher. The ordered cell keeps the newer credit.",
  () => new Deliveries(),
  (h, s) => {
    const { cell } = s
    const balance = cell?._tag === "Published" ? cell.value.credit : undefined
    return h.div.children(
      h.div.class("vs-queue").children(
        queue.map((entry) => {
          const order = entry.order
          const replay = s.delivered.has(order)
          return h.div
            .key(String(order))
            .class("vs-delivery")
            .children(
              h.code("order " + order),
              h.strong(entry._tag === "Publish" ? "Publish · " + entry.credit + " credits" : "Consume"),
              h.div.children(
                order === 5 &&
                  button(h, "hold", s.held ? "In transit" : "Hold in transit", !s.held && !replay),
                button(h, String(order), replay ? "Replay " + order : "Deliver " + order),
              ),
            )
        }),
      ),
      h.div
        .attr("role", "status")
        .children(
          h.div
            .class("vs-stores")
            .children(
              h.div
                .attr("data-diff", s.naive !== balance ? "true" : "false")
                .children(
                  h.code("commit.id only"),
                  h.strong(s.naive === undefined ? "Empty" : s.naive + " credits"),
                  h.span(s.naive !== balance ? "Balance changed by a late delivery" : "Same balance"),
                ),
              h.div.children(
                h.code("Resource.orderedSettlement"),
                h.strong(balance !== undefined ? balance + " credits" : cell ? "Deleted" : "Empty"),
                h.code(cell ? JSON.stringify(cell).replaceAll(",", ", ") : "No cell yet"),
              ),
            ),
          counters(h, s.commits.size, s.callbacks, s.mutations, true),
          h.div
            .class("vs-summary")
            .children(s.last || "Start with Publish 2. Hold Consume 5 until after Publish 7."),
        ),
    )
  },
)
