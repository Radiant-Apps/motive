import { Option, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { command } from "../../lessons/charts/approval.js"
import { button } from "../scopedInstrument.js"
import {
  type Boundary,
  advance,
  initial,
  operate,
  policies,
  replay,
  retainedSteps,
  startRace,
} from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Content = View.Content<string>

function panel<S>(
  id: string,
  title: string,
  note: string,
  disclosure: string,
  outcome: string,
  start: () => S,
  update: (s: S, action: string) => S,
  draw: (h: UI, s: S, previous: S | undefined) => Content[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Persistence/" + id)({}) {
    state = start()
    previous: S | undefined
  }
  const Lab = Html.component({
    name: "Persistence-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, action) => {
      cursor.previous = action === "reset" ? undefined : cursor.state
      cursor.state = action === "reset" ? start() : update(cursor.state, action)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "crash-boundary" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("pr-lab")
        .attrs({ "data-explorable": id, role: "group", "aria-label": title })
        .children(
          h.div.class("pr-head").children(h.h3(title), button(h, "reset", "Reset")),
          h.small.class("pr-note").children(note),
          ...draw(h, cursor.state, cursor.previous),
          h.small.class("pr-disclosure").children(disclosure),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Lab(h, { props: {}, key }) }
}
type Fields = Record<string, string>
function record(h: UI, name: string, fields: Fields, previous?: Fields) {
  return h.div
    .class("pr-table")
    .children(
      h.h4(name),
      h.dl.children(
        Object.entries(fields).map(([column, value]) =>
          h.div
            .attr("data-changed", previous && previous[column] !== value ? "true" : undefined)
            .children(h.dt(column), h.dd(value)),
        ),
      ),
    )
}
const statuses = {
  error: ["Conflict", "StaleProviderEpoch", "Unchecked write"],
  warn: ["Rolled back", "Ack lost", "ReceiptExpired"],
  ok: ["Duty settled", "Handled (#2)"],
}
function result(h: UI, outcome: string, note: string) {
  const tone = statuses.error.includes(outcome)
    ? "error"
    : statuses.warn.includes(outcome)
      ? "warn"
      : statuses.ok.includes(outcome)
        ? "ok"
        : "active"
  const glyph = { error: "×", warn: "!", ok: "✓", active: "→" }[tone]
  return h.div
    .class("pr-result")
    .attrs({ "data-tone": tone, role: "status", "aria-atomic": "true" })
    .children(h.strong.children(h.span.attr("aria-hidden", "true").children(glyph), outcome), h.span(note))
}
function lane(h: UI, ...items: [string, string, boolean][]) {
  return h.div
    .class("pr-lane")
    .children(
      items.map(([name, value, active]) =>
        h.div.attr("data-active", String(active)).children(h.small(name), h.strong(value)),
      ),
    )
}
function boundaryTables(s: Boundary): Record<string, Fields> {
  const approved = Option.getOrUndefined(s.approved)
  const r = s.receipt
  const rows = retainedSteps(s)
  return {
    orders_heads: {
      "seq · epoch": s.recoveredSeq + " · " + s.epoch,
      status: "running",
      "active state": approved ? "Approved" : "Pending",
      approver: approved?.approver ?? "Absent",
    },
    orders_duties: {
      kind: s.duty ? "Emit" : "Empty",
      destination: s.duty ?? "–",
      status: s.duty ? "pending" : "–",
      attempts: s.duty ? "0" : "–",
    },
    orders_receipts: {
      receipt_key: r?.key ?? "–",
      content_digest: r ? (r.digest ? r.digest.slice(0, 10) + "…" : "NULL") : "–",
      position_seq: r ? String(r.seq ?? "NULL") : "–",
      state: r ? (r.digest ? "Live" : "Tombstoned") : "Empty",
    },
    "orders_steps · recovery": {
      retained: rows.map((n) => "#" + n).join(", ") || "0 rows",
      "undo_json · #2": rows.includes(2) ? "Restore Pending" : "–",
      awaitReady: s.ready ? "Resolved" : s.epoch === 2 ? "Waiting" : "–",
      delivery: s.delivered ? "Settled" : s.ready && s.duty ? "Scheduled" : "–",
    },
  }
}
export const boundary = panel(
  "crash-boundary",
  "Crash order-42",
  "Crash before or after commit. Who approves the order on retry?",
  "Simulated SQL and Cluster delivery. After rollback, boot to replay Ada’s request or retry to go first.",
  "Before commit, Pending survives at #1. After commit, Approved and one pending emit survive at #2. Retry the same command, change the approver or expire the receipt.",
  initial,
  operate,
  (h, s, previous) => {
    const prior = previous && boundaryTables(previous)
    const started = s.cut !== "initial"
    const approved = Option.getOrUndefined(s.approved)
    const r = s.receipt
    const rows = retainedSteps(s)
    return [
      h.div
        .class("pr-controls", "pr-cuts")
        .attr("data-start", String(!started))
        .children(
          button(h, "before", "Crash before commit", true, s.cut === "before"),
          button(h, "after", "Crash after commit", true, s.cut === "after"),
        ),
      lane(
        h,
        ["Proposed", started ? "#" + s.proposedSeq + " Approved" : "No send", started],
        ["Recovered", "#" + s.recoveredSeq + " " + (approved ? "Approved" : "Pending"), true],
        ["Receiver", s.delivered ? "1 row" : "0 rows", s.delivered],
      ),
      h.div.class("pr-actions").children(
        h.div
          .class("pr-group")
          .attrs({ role: "group", "aria-label": "Caller retries" })
          .children(
            h.small("Caller retries"),
            h.div
              .class("pr-controls")
              .children(
                button(h, "exact", "Retry exact Approve", started),
                button(h, "edited", "Retry as Sam Patel", started),
                button(h, "expire", "Expire TTL & retry", !!r?.digest),
              ),
          ),
        h.div
          .class("pr-group", "pr-recovery")
          .attrs({ role: "group", "aria-label": "Successor recovery" })
          .children(
            h.small("Successor recovery"),
            h.div
              .class("pr-controls")
              .children(
                button(h, "boot", s.epoch === 1 ? "Boot successor" : "Finish scan", started && !s.ready),
                button(h, "deliver", "Deliver duty", s.ready && !!s.duty),
              ),
          ),
      ),
      result(h, s.outcome, s.note),
      h.div
        .class("pr-policy")
        .attrs({ role: "group", "aria-label": "Step history" })
        .children(
          h.small("Step history"),
          h.div
            .class("pr-controls")
            .children(...policies.map((p) => button(h, p, p, true, p === s.policy))),
          h.strong(rows.length + (rows.length === 1 ? " row" : " rows")),
        ),
      h.div
        .class("pr-records")
        .children(
          ...Object.entries(boundaryTables(s)).map(([name, fields]) =>
            record(h, name, fields, prior?.[name]),
          ),
        ),
    ]
  },
)
export const takeover = panel(
  "receiver-fence",
  "Test a stale write",
  "Choose whether to drop B’s ack before takeover. Reset to change it later. Toggle the fence at any step.",
  "Simulated SQL, leases and Cluster delivery. Both runs use the same unique key at the receiver.",
  "Runner B reclaims the emit. A receiver fence rejects Runner A’s late write, while the unique key absorbs a repeat from B.",
  startRace,
  advance,
  (h, s) => {
    const { phase, fenced, lost } = s
    const r = replay(s)
    const active = phase >= 2
    const settled = phase >= 3
    const notes = [
      "Claim the pending emit, then let B take over while A is paused.",
      "A froze just before the insert. Its shard lease expires.",
      "B’s insert committed. Retry with the same grant after the lost ack.",
      lost
        ? "B retried under epoch 2. The unique key kept one row. Now wake A."
        : "B inserted one row and settled the duty. Wake A to test its old grant.",
      fenced
        ? "A’s epoch 1 failed the receiver check. Its write never reached the table."
        : "A reached the ledger. The unique key blocked a duplicate insert.",
    ]
    return [
      h.div
        .class("pr-controls", "pr-options")
        .children(
          button(h, "fence", "ProviderFence · " + (fenced ? "On" : "Off"), true, fenced),
          button(h, "lose", "Drop B’s ack · " + (lost ? "On" : "Off"), !active, lost),
        ),
      lane(
        h,
        [
          "Runner A",
          phase === 0 ? "Owner · epoch 1" : phase === 4 ? "Late · epoch 1" : "Paused · epoch 1",
          phase === 0,
        ],
        ["Runner B", active ? "Owner · epoch 2" : "Waiting", active],
      ),
      h.div
        .class("pr-controls", "pr-race")
        .children(
          button(h, "claim", "1. Pause A", phase === 0),
          button(h, "takeover", "2. Take over", phase === 1),
          lost && button(h, "repeat", "2b. Retry B", phase === 2),
          button(h, "resume", "3. Wake A", phase === 3),
        ),
      result(
        h,
        phase === 4
          ? fenced
            ? "StaleProviderEpoch"
            : "Unchecked write"
          : phase === 3
            ? "Duty settled"
            : phase === 2
              ? "Ack lost"
              : phase === 1
                ? "A paused"
                : "Pending emit",
        notes[phase]!,
      ),
      h.div.class("pr-records").children(
        record(h, "orders_heads · orders_duties", {
          epoch: active ? "2" : "1",
          claim_epoch: settled || !phase ? "–" : active ? "2" : "1",
          attempts: settled ? "–" : String(r.attempts),
          duty: settled ? "Empty" : phase ? "delivering" : "pending",
          "last delivery": active ? "reclaimed" : phase ? "fresh" : "–",
          "delivery key": phase ? r.key : "–",
        }),
        record(h, "receipts_provider_fences", {
          epoch: String(r.installed?.epoch ?? "–"),
          start_id: r.installed?.startId ?? "–",
          check: r.verdict,
          "inserts tried": String(r.writes),
          "writes blocked": String(fenced && phase === 4 ? 1 : 0),
          "rows saved": String(r.count),
        }),
        record(h, "order_receipts", {
          idempotency_key: active ? r.key : "–",
          approval_id: active ? command.approvalId : "–",
          approver: active ? command.approver : "–",
          "written by": r.writer ?? "–",
        }),
      ),
    ]
  },
)
