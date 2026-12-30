import { Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import { command } from "../../lessons/charts/approval.js"
import { button, type Content, type UI } from "../scopedInstrument.js"
import { advance, initial, operate, policies, replay, restart, startRace } from "./model.js"
import { styles } from "./styles.js"

function panel<S>(
  id: string,
  title: string,
  note: string,
  outcome: string,
  start: () => S,
  update: (s: S, action: string) => S,
  draw: (h: UI, s: S) => Content[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Persistence/" + id)({}) {
    state = start()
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
          ...draw(h, cursor.state),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Lab(h, { props: {}, key }) }
}
function record(h: UI, name: string, ...rows: [string, string][]) {
  return h.div
    .class("pr-table")
    .children(
      h.h4(name),
      h.dl.children(rows.map(([column, value]) => h.div.children(h.dt(column), h.dd(value)))),
    )
}
function result(h: UI, outcome: string, note: string) {
  return h.div
    .class("pr-result")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(h.strong(outcome), h.span(note))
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
export const boundary = panel(
  "crash-boundary",
  "Crash order-42",
  "Motive’s Simulator runs Approve and forks the surviving snapshot here. The SQL rows, crashes and Cluster deliveries are modeled in this tab.",
  "Before commit, Pending survives at #1. After commit, Approved and one pending receipt survive at #2. Retry the same command, change the approver or expire the receipt.",
  initial,
  operate,
  (h, s) => {
    const started = s.cut !== "initial"
    const approved = Option.getOrUndefined(s.approved)
    const r = s.receipt
    return [
      h.div
        .class("pr-controls", "pr-cuts")
        .children(
          button(h, "before", "Crash before commit", true, s.cut === "before"),
          button(h, "after", "Crash after commit, before delivery", true, s.cut === "after"),
        ),
      lane(
        h,
        ["Proposed", started ? "#" + s.proposedSeq + " Approved" : "No send", started],
        ["Recovered", "#" + s.recoveredSeq + " " + (approved ? "Approved" : "Pending"), true],
        ["Receiver", s.delivered ? "1 row" : "0 rows", s.delivered],
      ),
      h.div
        .class("pr-controls", "pr-retries")
        .children(
          button(h, "exact", "Retry exact Approve", started),
          button(h, "edited", "Retry as Sam Patel", started),
          button(h, "expire", "Expire TTL & retry", !!r?.digest),
          button(h, "boot", "Boot successor", started && !s.ready),
          button(h, "deliver", "Deliver duty", s.ready && !!s.duty),
        ),
      result(h, s.outcome, s.note),
      h.div
        .class("pr-records")
        .children(
          record(
            h,
            "orders_heads",
            ["seq · epoch", s.recoveredSeq + " · " + (s.ready ? 2 : 1)],
            ["status", "running"],
            ["active state", approved ? "Approved" : "Pending"],
            ["approver", approved?.approver ?? "Absent"],
          ),
          record(
            h,
            "orders_duties",
            ["kind", s.duty ? "Emit" : "Empty"],
            ["destination", s.duty ?? "–"],
            ["status", s.duty ? "pending" : "–"],
            ["attempts", s.duty ? "0" : "–"],
          ),
          record(
            h,
            "orders_receipts",
            ["receipt_key", r?.key ?? "–"],
            ["content_digest", r ? (r.digest ? r.digest.slice(0, 10) + "…" : "NULL") : "–"],
            ["position_seq", r ? String(r.seq ?? "NULL") : "–"],
            ["state", r ? (r.digest ? "Live" : "Tombstoned") : "Empty"],
          ),
          record(
            h,
            "orders_steps · recovery",
            ["retained", approved ? "#1, #2" : "#1"],
            ["undo_json · #2", approved ? "Restore Pending" : "–"],
            ["awaitReady", s.ready ? "Resolved" : "–"],
            ["delivery", s.delivered ? "Settled" : s.ready && s.duty ? "Scheduled" : "–"],
          ),
        ),
    ]
  },
)
export const retention = panel(
  "sql-restart",
  "Restart with less history",
  "Order-42 was born 11 minutes before approval. Choose a SQL retention policy for that commit, then restart. Motive forks the saved head in this browser. Pruning and the SQL restart are modeled.",
  "Even with no retained steps, the head and unfinished duty survive the restart.",
  () => restart(),
  (s, action) =>
    action === "restart" ? restart(s.policy, true) : restart(policies.find((p) => p.id === action)),
  (h, { policy, rows, booted, result: run }) => [
    h.div
      .class("pr-controls", "pr-policy")
      .children(
        ...policies.map((p) => button(h, p.id, p.label, true, p.id === policy.id)),
        button(h, "restart", "Restart runner", !booted),
      ),
    lane(
      h,
      ["stepRetention", String(policy.steps), false],
      ["Window", policy.window ? "10 min" : "0 min", false],
      ["Steps kept", rows.map((n) => "#" + n).join(", ") || "None", true],
    ),
    result(
      h,
      booted ? "Recovered #" + run.recoveredSeq : "Saved #2",
      booted
        ? "Approved. " + run.plannedOutbox[0] + " is still pending. Recovery read no history rows."
        : "The head, receipt and pending duty are stored separately from the step history.",
    ),
  ],
)
export const takeover = panel(
  "receiver-fence",
  "Two runners, one receipt",
  "This browser model replays the same writes with or without a receiver fence. The SQL stores, lease and grants are simulated. The insert always has a unique idempotency key.",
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
      "B inserted the receipt but lost the acknowledgement. Repeat the insert under the same grant.",
      lost
        ? "B retried under epoch 2. The unique key kept one row. Wake A to test its old grant."
        : "B inserted one row and settled the duty. Wake A to test its old grant.",
      fenced
        ? "A’s epoch 1 failed the receiver check. Its write never reached the table."
        : "A reached the table. The unique key stopped a duplicate insert. An unguarded update could overwrite B.",
    ]
    return [
      h.div
        .class("pr-controls", "pr-options")
        .children(
          button(h, "fence", "ProviderFence " + (fenced ? "on" : "off"), true, fenced),
          button(h, "lose", "Lose B’s acknowledgement", !active, lost),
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
          button(h, "repeat", "Retry B", phase === 2),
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
      h.div
        .class("pr-records")
        .children(
          record(
            h,
            "orders_heads · orders_duties",
            ["epoch", active ? "2" : "1"],
            ["claim_epoch", settled || !phase ? "–" : active ? "2" : "1"],
            ["attempts", settled ? "–" : String(r.attempts)],
            ["duty", settled ? "Empty" : phase ? "delivering" : "pending"],
            ["last delivery", active ? "reclaimed" : phase ? "fresh" : "–"],
            ["delivery key", phase ? r.key : "–"],
          ),
          record(
            h,
            "receipts_provider_fences",
            ["epoch", String(r.installed?.epoch ?? "–")],
            ["start_id", r.installed?.startId ?? "–"],
            ["check", r.verdict],
            ["inserts tried", String(r.writes)],
            ["writes blocked", String(fenced && phase === 4 ? 1 : 0)],
            ["rows saved", String(r.count)],
          ),
          record(
            h,
            "order_receipts",
            ["idempotency_key", active ? r.key : "–"],
            ["approval_id", active ? command.approvalId : "–"],
            ["approver", active ? command.approver : "–"],
            ["written by", r.writer ?? "–"],
          ),
        ),
    ]
  },
)
