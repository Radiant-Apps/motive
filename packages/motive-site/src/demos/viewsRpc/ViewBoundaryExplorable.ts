import { ViewRpc } from "@radiantops/motive-rpc"
import { Effect } from "effect"
import { openCustomer, type Customer } from "./customer.js"
import { button, panel, toggle, wire, type UI } from "./panel.js"
import type { Unary } from "./unary.js"

function views(h: UI, s: Customer) {
  const command = (id: string, label: string) =>
    button(h, id, label, { disabled: !s.running, active: s.lastCommand === id })
  return h.div.children(
    h.div.class("vr-controls").children(
      h.div
        .class("vr-actions")
        .attr("data-refused", s.last && s.last._tag !== "Handled" ? "true" : "false")
        .children(
          command("sam", 'Assign ("Sam")'),
          command("note", "Log internal note"),
          command("lee", 'Assign ("Lee")'),
          command("resolve", "Resolve"),
        ),
      h.div
        .class("vr-switches")
        .children(
          toggle(h, "policy", "Request policy", s.allowed, s.allowed ? "Allowed" : "Wrong tenant"),
          toggle(h, "authorize", "Per-frame authorize", s.active, s.active ? "Active" : "Revoked"),
        ),
    ),
    h.div.class("vr-split").children(
      h.div
        .class("vr-server")
        .children(
          h.h4("Server state machine"),
          h.small("Never sent raw"),
          h.div.class("vr-path").children(h.strong("T-42"), h.code("#" + s.seq)),
          h.code(s.path),
          h.div.class("vr-field").children(h.code("assignee"), h.strong(s.assignee)),
          h.div
            .class("vr-private")
            .children(
              h.code("internalNote"),
              h.strong(s.note),
              h.small("Server-only (withheld from View)"),
            ),
        ),
      h.div
        .class("vr-reply")
        .attr("role", "status")
        .children(
          h.h4("Wire & client boundary"),
          h.small("Last send reply"),
          s.last
            ? wire(h, s.last)
            : h.div.class("vr-empty").children("Assign Sam, then log an internal note."),
          h.code.class("vr-label").children('reader.observe("assignee", { positioned:\u00a0true\u00a0})'),
          h.ol.children(
            s.log.map((line) =>
              h.li
                .attr(
                  "data-tone",
                  line.startsWith("seq") ? "quiet" : line.startsWith("Stream") ? "warn" : "ok",
                )
                .children(line),
            ),
          ),
          !s.allowed &&
            !s.closed &&
            s.running &&
            h.small("Open stream stays live (ingress checks new requests only)."),
          s.closed && h.small("Reset to open a new stream."),
          h.code
            .class("vr-label")
            .children(
              s.positionedAfter
                ? 'reader.read("assignee", { after: receipt.position, positioned:\u00a0true\u00a0})'
                : 'reader.read("assignee", { positioned:\u00a0true\u00a0})',
            ),
          h.strong
            .class("vr-read")
            .attr("data-tone", /^(Some|None)/u.test(s.read) ? "ok" : "warn")
            .children(s.read),
        ),
    ),
  )
}

function keys(h: UI, s: Unary) {
  const request = (id: string, label: string) => button(h, id, label, { active: s.action === id })
  return h.div.class("vr-split").children(
    h.div
      .class("vr-requests")
      .attr("data-refused", s.status !== 200 ? "true" : "false")
      .children(
        h.h4("Committed: ApproveCredit (cred-7, $50)"),
        request("replay", "Replay identical cred-7 ($50)"),
        request("reuse", "Reuse cred-7 with $90"),
        request("tamper", "Send mismatched key header"),
        h.div
          .class("vr-server-head")
          .attr("role", "status")
          .children(
            h.code("Server seq #" + s.seq),
            h.strong
              .attr("data-tone", s.advanced ? "ok" : "quiet")
              .children(s.advanced ? "Advanced" : "Unchanged"),
          ),
      ),
    h.div
      .class("vr-reply")
      .attr("role", "status")
      .children(
        h.h4("Request"),
        h.div
          .class("vr-metadata")
          .children(
            h.code("POST /statecharts/Ticket/send"),
            h.code(s.event._tag + " ($" + s.event.amount + ")"),
            h.code("PrimaryKey: " + s.messageId),
            h.code.children(
              ViewRpc.EventPrimaryKeyHeader + ": ",
              h.strong
                .attr("data-tone", s.matches ? "ok" : "warn")
                .children(s.matches ? "Matched" : "Mismatched"),
            ),
          ),
        h.strong
          .class("vr-status")
          .attr("data-tone", s.status === 200 ? "ok" : "warn")
          .children(
            "HTTP " + s.status,
            s.status === 200 &&
              h.span
                .attr("data-cached", s.advanced ? "false" : "true")
                .children(s.advanced ? "Committed #" + s.seq : "Cached receipt (no new commit)"),
          ),
        wire(h, JSON.parse(s.text)),
      ),
  )
}

export const CustomerViewBoundary = panel(
  "customer-view-boundary",
  "Customer View Boundary",
  "Assign Sam, log a private note, and compare the quiet observation with the positioned read. Revoke access and log another note.",
  Effect.map(
    openCustomer,
    (dispatch) => (action: string) => Effect.map(dispatch(action), (state) => (h: UI) => views(h, state)),
  ),
)

export const KeyedSends = panel(
  "keyed-sends",
  "Keyed Sends & Unary HTTP",
  "Replay a keyed credit over unary HTTP, then change the amount under the same key.",
  Effect.gen(function* () {
    const { openUnary } = yield* Effect.promise(() => import("./unary.js"))
    const dispatch = yield* openUnary
    return (action: string) => Effect.map(dispatch(action), (state) => (h: UI) => keys(h, state))
  }),
  { resettable: false },
)
