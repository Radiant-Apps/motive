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
  disclosure: string,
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
          h.div.class("vs-note").children(disclosure),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function fact(h: UI, label: string, value: string | number) {
  return h.div.children(h.dt(label), h.dd.attr("data-value", String(value)).children(String(value)))
}

function publicationStatus(s: Redemption) {
  if (s.receipt === "Publishing")
    return { title: "Publication committed", detail: "Cancel can’t undo publication." }
  if (s.receipt === "Published")
    return {
      title: "Receipt published",
      detail: s.state === "Redeemed" ? "Checkout received Redeem.Done." : "Checkout stayed cancelled.",
    }
  return {
    title: s.activity === "Running" ? "Before publication" : "No publication",
    detail: "No receipt is owed.",
  }
}

function summary(s: Redemption) {
  if (s.state === "Failed") return "Redemption failed. The grant closed without spending the voucher."
  if (s.state === "Cancelled") {
    if (s.receipt === "None") return "Checkout cancelled before commit. The voucher is intact."
    if (s.receipt === "Published") return "The receipt was published. Checkout stayed cancelled."
    return "Checkout stopped waiting. Confirm the receipt to finish the provider’s work."
  }
  if (s.state === "Redeemed") return "Redeem.Done delivered 25 credits and receipt-1 to Checkout."
  if (s.activity === "Publishing" && s.store.calls.callbacks > 1)
    return "Same commit ID, same order. The store skipped the repeated debit."
  if (s.activity === "Publishing")
    return s.consume
      ? "Replay Consume to repeat the delivery. Cancel to stop waiting for the receipt."
      : "The grant closed. The voucher stays intact while the receipt awaits confirmation."
  return "Redeem to commit publication, or cancel now to keep the voucher intact."
}

export const redemptionLab = lab<Redemption>(
  "voucher-redemption",
  "Redeem a voucher",
  "Replay a committed Consume while receipt-1 is pending. Only the callback count increases.",
  "Motive’s kernel and provider hooks run in-browser. The lab supplies Activity exits and replays outbox deliveries.",
  (previous, command) =>
    previous && previous.policy === command
      ? previous
      : new Redemption(command === "retain" || command === "consumeOnSuccess" ? command : previous?.policy),
  (h, s) => {
    const running = s.activity === "Running"
    const { calls, credits } = s.store
    const spent = !credits.has("voucher-1")
    const publication = publicationStatus(s)
    return h.div.children(
      h.div
        .class("vs-policy")
        .attrs({ role: "group", "aria-label": "Success policy" })
        .children(
          button(h, "consumeOnSuccess", "Resource.consumeOnSuccess", true, s.policy === "consumeOnSuccess"),
          button(h, "retain", "Resource.retain", true, s.policy === "retain"),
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
          h.div
            .class("vs-boundary")
            .attr("data-receipt", s.receipt)
            .children(h.strong(publication.title), h.span(publication.detail)),
          h.dl
            .class("vs-record")
            .children(
              fact(h, "State machine", s.state),
              fact(h, "Redeem Activity", s.activity),
              fact(h, "Local release calls", calls.releases),
              fact(h, "Durable releaseGrant", calls.grants.at(-1) ?? "Pending"),
              fact(h, "voucher-1", spent ? "Consumed" : "Intact"),
              fact(h, "receipt-1", s.receipt),
            ),
          h.dl
            .class("vs-counts")
            .children(
              fact(h, "Unique Consume commits", s.intents.size),
              fact(h, "settle() calls including replays", calls.callbacks),
              fact(h, "Actual voucher debits", calls.mutations),
            ),
          h.div.class("vs-summary").children(summary(s)),
        ),
    )
  },
)

export const cellLab = lab<Deliveries>(
  "settlement-cell",
  "Deliver settlements out of order",
  "A delayed Consume can wipe out a reissued voucher. The ordered cell keeps the newer credit.",
  "The lab replays synthetic settlements from a fixed queue through a commit.id-only store and Resource.orderedSettlement.",
  () => new Deliveries(),
  (h, s) => {
    const { cell } = s
    const balance = cell?._tag === "Published" ? cell.value.credit : undefined
    const stale = s.naive !== balance
    return h.div.children(
      h.div.class("vs-cue").children("Deliver 2, then 7, then 5. Can the old debit erase the new credit?"),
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
              h.span.attr("data-delivered", String(replay)).children(replay ? "Delivered" : "Pending"),
              button(h, String(order), replay ? "Replay " + order : "Deliver " + order),
            )
        }),
      ),
      h.div
        .attr("role", "status")
        .children(
          h.div
            .class("vs-stores")
            .children(
              h.div.children(
                h.code("commit.id only"),
                h.div
                  .class("vs-balance")
                  .children(
                    h.strong(s.naive === undefined ? "Empty" : s.naive + " credits"),
                    stale && h.span.class("vs-stale").children("Stale write"),
                  ),
                h.span(stale ? "Accepted an older settlement" : "Skips duplicate IDs"),
              ),
              h.div.children(
                h.code("Resource.orderedSettlement"),
                h.div
                  .class("vs-balance")
                  .children(
                    h.strong(balance !== undefined ? balance + " credits" : cell ? "Deleted" : "Empty"),
                    stale && h.span.class("vs-protected").children("Protected"),
                  ),
                h.code(cell ? JSON.stringify(cell).replaceAll(",", ", ") : "No cell yet"),
              ),
            ),
          h.div.class("vs-summary").children(s.last || "Both stores start empty."),
        ),
    )
  },
)
