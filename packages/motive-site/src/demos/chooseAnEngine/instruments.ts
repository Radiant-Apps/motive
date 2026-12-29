import { Option, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { CodeFrame } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { Published } from "./charts.js"
import { Thread } from "./thread.js"
import { act, engines, facts, machines, start, type Bench } from "./split.js"
import { cuts, flight, incoming, operate, requestKeys, ttl, unknown, type Lab } from "./receipts.js"
import { browserSource, clusterSource, storageSource } from "./snippets.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Content = View.Content<string> | string | false | undefined

function instrument<S>(
  id: string,
  title: string,
  outcome: string,
  description: string,
  note: string,
  initial: () => S,
  update: (s: S, command: string) => S,
  draw: (h: UI, s: S) => Content[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Engine/" + id)({}) {
    state = initial()
  }
  const Panel = Html.component({
    name: "ChooseAnEngine-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      cursor.state = command === "reset" ? initial() : update(cursor.state, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "split-the-app" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("ce")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(
          h.div.class("ce-heading").children(h.h3(title), button(h, "reset", "Reset")),
          h.div.class("ce-description").children(description),
          ...draw(h, cursor.state),
          h.small.class("ce-footer").children(note),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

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
    .children(h.span(label))
}

function modes(h: UI, name: string, current: string, options: [string, string][], enabled = true) {
  return h.div
    .class("ce-modes")
    .attrs({ role: "group", "aria-label": name })
    .children(options.map(([key, label]) => button(h, key, label, enabled, key === current)))
}
const row = (h: UI, ...items: Content[]) => h.div.class("ce-row").children(...items)
const datum = (h: UI, label: string, value: string, tone = "") =>
  h.div.class("ce-datum").children(h.small(label), h.span.attr("data-tone", tone).children(value))
const badge = (h: UI, engine: string) => h.span.class("ce-tier").children(engine)
const meta = (h: UI, label: string) => h.div.class("ce-label").children(label)
const stack = (h: UI, ...items: Content[]) => h.div.class("ce-stack").children(...items)
function code(h: UI, ...sources: string[]) {
  return h.details.class("ce-code").children(
    h.summary("Inspect Motive code"),
    sources.map((source, i) => CodeFrame(h, { key: "code-" + i, code: source, language: "ts" })),
  )
}

const icons = {
  tab: "M3 4h18v16H3zM3 9h18M6 6.5h1m2 0h1M7 13h10M7 16h6",
  database: "M4 6a8 3 0 1 0 16 0a8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  server: "M3 3h18v7H3zM3 14h18v7H3zM6 6.5h2m-2 11h2m6-11h4m-4 11h4",
  index: "M16.5 16.5 22 22M3 11a8 8 0 1 0 16 0a8 8 0 1 0-16 0M7 9h8M7 13h5",
  gate: "M4 21V5l8-3 8 3v7c0 4-4 8-8 10-3-1-6-4-8-7M9 9v6m6-6v6",
  send: "M2 4h20v16H2zM2 5l10 8 10-8",
  receipt: "M5 22V2h14v20l-3-2-4 2-4-2zM9 7h6m-6 4h6m-6 4h4",
}
function icon(h: UI, key: keyof typeof icons) {
  return h.svg
    .attrs({
      viewBox: "0 0 24 24",
      width: "21",
      height: "21",
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.6",
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    })
    .children(h.path.attr("d", icons[key]))
}

function browser(h: UI, s: Bench) {
  const { phase, open, lost, body, pending, confirmed } = facts(s)
  const { placement, tab } = s
  const pane = (name: string, closed: boolean, first: boolean) => {
    const shared = first || placement.Draft !== "Memory"
    return h.div
      .class("ce-window")
      .attr("data-closed", String(closed))
      .children(
        h.div.class("ce-title").children(icon(h, "tab"), "Tab " + name, badge(h, placement.Menu)),
        closed
          ? h.small("Scope closed")
          : [
              h.span
                .class("ce-menu")
                .attr("data-open", String(open && (first || placement.Menu !== "Memory")))
                .children(
                  open && (first || placement.Menu !== "Memory") ? "B   I   U" : "Format menu: Closed",
                ),
              h.div.children(h.small("Draft: "), h.strong(shared && body ? body : "No draft")),
              h.small(
                lost && placement.Draft === "Browser" ? "StoreLost" : shared && phase ? phase : "Empty",
              ),
            ],
      )
  }
  return h.div.class("ce-client").children(
    h.div.class("ce-tabs").children(pane("A", !tab, true), pane("B", false, false)),
    h.div
      .class("ce-leads")
      .attr("aria-hidden", "true")
      .children(h.span(), placement.Draft !== "Memory" && h.span()),
    h.div
      .class("ce-tray")
      .key(String(s.generation))
      .attr("data-lost", String(lost))
      .children(
        placement.Draft === "Browser"
          ? [
              h.div
                .class("ce-title")
                .children(icon(h, "database"), "SharedWorker " + s.generation, badge(h, placement.Draft)),
              h.small("IndexedDB · storeId " + s.store),
            ]
          : h.div
              .class("ce-title")
              .children(
                icon(h, placement.Draft === "Memory" ? "tab" : "server"),
                placement.Draft === "Memory" ? "Tab A scope" : s.db + " on the server",
                badge(h, placement.Draft),
              ),
        datum(
          h,
          "Draft",
          phase ? phase + " #" + s.draft!.snapshot.seq : "Lost",
          phase ? "accent" : "error",
        ),
        datum(h, "Delivery", pending?.request ?? (confirmed ? "Handled #" + confirmed.seq : "None")),
      ),
  )
}

function channel(h: UI, s: Bench) {
  const remote = s.placement.Thread === "Cluster" || s.placement.Draft === "Cluster"
  const reply = !s.offline && facts(s).phase === "Sending" && s.receipt
  return h.div.class("ce-channel").children(
    meta(h, remote ? "Network" : "Local"),
    h.div
      .class("ce-packet")
      .children(
        h.span("Request"),
        h.div.class("ce-line").children(icon(h, "send")),
        reply && h.span.class("ce-key").children(reply.key),
      ),
    s.offline && h.span.attr("data-tone", "error").children("Offline"),
    h.div
      .class("ce-packet", "ce-return")
      .attr("data-active", String(!!reply))
      .children(
        h.div.class("ce-line").children(icon(h, "receipt")),
        reply ? "Handled #" + reply.seq : "Reply",
      ),
  )
}

function server(h: UI, s: Bench) {
  const {
    placement,
    thread,
    receipt,
    job,
    offline,
    db,
    owner: { epoch },
  } = s
  const { remaining, deadline, sql } = facts(s)
  const leaf = thread?.snapshot.configuration.at(-1)
  const runner = (n: number, status: string) =>
    h.div
      .class("ce-runner")
      .children(
        h.div.class("ce-title").children(icon(h, "server"), "Runner " + n),
        h.small(status),
        n === 1 &&
          db === "Postgres" &&
          (epoch === 1 || s.delayed) &&
          !s.late &&
          h.small("Ship v1 retry · in flight"),
      )
  return h.div.class("ce-server").children(
    sql &&
      h.div
        .class("ce-runners")
        .children(
          runner(
            1,
            offline
              ? "Stopped"
              : db === "Postgres" && epoch > 1
                ? "Paused · epoch 1"
                : "Active · epoch " + epoch,
          ),
          db === "Postgres" && runner(2, epoch === 1 ? "Standby" : "Active · epoch " + epoch),
        ),
    h.div
      .class("ce-transaction")
      .key(String(receipt?.seq))
      .attr("data-saved", String(!!receipt))
      .children(
        h.div
          .class("ce-title")
          .children(icon(h, "database"), sql ? db + " transaction" : "Thread", badge(h, placement.Thread)),
        datum(
          h,
          "Checkpoint",
          thread ? "Thread · " + leaf + " #" + thread.snapshot.seq : "Lost",
          thread ? "accent" : "error",
        ),
        datum(h, "Receipt", receipt ? receipt.key + " → #" + receipt.seq : "None"),
        receipt && datum(h, "Digest", receipt.digest.slice(0, 8)),
        datum(
          h,
          "Escalate",
          deadline !== undefined
            ? new Date(deadline).toISOString().slice(11, 19) + " UTC"
            : leaf === "Escalated"
              ? "Fired"
              : "Unarmed",
        ),
        datum(
          h,
          "Outbox",
          job ? job.name + (job.delivered ? " sent" : " owed") : "Empty",
          job && !job.delivered ? "warn" : "",
        ),
      ),
    h.div
      .class("ce-clock")
      .children(
        h.div.class("ce-gauge").children(h.div.style({ width: ((remaining ?? 0) / 30) * 100 + "%" })),
        h.span
          .attr("data-tone", remaining === 0 ? "warn" : "")
          .children(remaining === undefined ? "No timer" : remaining ? remaining + "s left" : "Overdue"),
      ),
  )
}

function drawSplit(h: UI, s: Bench) {
  const {
    placement,
    db,
    tab,
    owner: { epoch },
    receipt,
    job,
    index,
    late,
    offline,
    fence,
  } = s
  const { remaining, lost, active, confirmed, phase, open, worker, sql } = facts(s)
  const postgres = sql && db === "Postgres"
  const canWake = s.delayed && job?.delivered
  const clock = !!remaining
  return [
    h.div.class("ce-settings").children(
      sql &&
        modes(h, "SQL host", db, [
          ["SQLite", "SQLite"],
          ["Postgres", "Postgres"],
        ]),
      button(h, "misplace", "Misplace a machine", true, s.misplace),
    ),
    s.misplace &&
      h.div.class("ce-placements").children(
        h.small("Changing an engine starts a fresh run."),
        ...machines.map((name) =>
          row(
            h,
            h.strong(name),
            modes(
              h,
              name + " engine",
              name + placement[name],
              engines.map((engine) => [name + engine, engine]),
            ),
          ),
        ),
      ),
    h.div
      .class("ce-controls")
      .children(
        button(
          h,
          "menu",
          open ? "Close format menu" : "Open format menu",
          tab && !!s.menu && active(placement.Menu),
        ),
        button(
          h,
          "send",
          phase === "Failed" ? "Retry msg-7" : "Send “Ship v2”",
          !!s.draft &&
            active(placement.Draft) &&
            !receipt &&
            !confirmed &&
            (phase === "Idle" || phase === "Failed"),
        ),
        button(h, "reply", "Receive reply", !!receipt && phase === "Sending" && active(placement.Draft)),
        button(h, "deliver", "Deliver outbox", !!job && !job.delivered && active(placement.Thread)),
      ),
    h.div.class("ce-map").children(browser(h, s), channel(h, s), server(h, s)),
    h.div.class("ce-sink").children(
      postgres &&
        stack(
          h,
          h.div.class("ce-title").children(icon(h, "gate"), "ProviderFence"),
          h.small(fence ? "Installed epoch " + epoch : "Unchecked"),
        ),
      postgres &&
        modes(h, "ProviderFence", fence ? "fenced" : "unfenced", [
          ["fenced", "On"],
          ["unfenced", "Off"],
        ]),
      stack(
        h,
        h.div.class("ce-title").children(icon(h, "index"), "Search index"),
        h.strong
          .attr("data-tone", late === "overwritten" ? "error" : index ? "ok" : "")
          .children(index ?? "Empty"),
      ),
      stack(
        h,
        h.small("idempotencyKey"),
        h.samp(late === "overwritten" ? "out-1-0" : (job?.key ?? "None")),
      ),
    ),
    h.div
      .class("ce-status")
      .attrs({
        role: "status",
        "data-tone": late === "overwritten" || lost ? "error" : late === "blocked" ? "ok" : "",
      })
      .children(s.message),
    h.div
      .class("ce-actions")
      .children(
        row(
          h,
          meta(h, "Browser"),
          button(h, tab ? "close" : "reload", tab ? "Close Tab A" : "Reopen Tab A"),
          tab && button(h, "reload", "Reload Tab A"),
          button(h, "worker", "Kill worker", worker),
          button(h, "wipe", "Wipe site data", worker),
          button(h, "device", "Open device 2", true, s.device),
        ),
        s.device &&
          h.div
            .class("ce-device")
            .children(
              h.strong("Device 2"),
              datum(
                h,
                "Thread",
                placement.Thread === "Cluster" && receipt ? (offline ? "Offline" : "Ship v2") : "Empty",
              ),
              datum(
                h,
                "Draft",
                placement.Draft === "Cluster" && s.draft ? (offline ? "Offline" : phase!) : "Empty",
              ),
              datum(h, "Menu", placement.Menu === "Cluster" && open ? "Open" : "Closed"),
            ),
        h.div
          .class("ce-time")
          .children(
            sql &&
              row(
                h,
                meta(h, "Server"),
                button(
                  h,
                  offline ? "restart" : "crash",
                  offline ? "Restart Runner 1" : "Crash Runner 1",
                  !postgres || epoch === 1,
                ),
                postgres && button(h, "wake", "Wake Runner 1", !!canWake),
              ),
            row(h, meta(h, "Clock"), button(h, "advance", "+10 seconds", clock)),
          ),
      ),
    code(h, browserSource, postgres ? clusterSource : storageSource),
  ]
}

export const split = instrument(
  "split-the-app",
  "Split the App",
  "A tab can lose its menu while the draft survives in IndexedDB. A SQL runner can recover the original deadline and pending index write. A provider fence rejects the old runner’s grant.",
  "Try a tab reload or a runner crash.",
  "Motive runs the state machines here. The network, stores, runners and index are simulated.",
  start,
  act,
  drawSplit,
)

function rail(h: UI, s: Lab) {
  const answered = !!s.run && s.result !== unknown && s.result !== "GenerationOutcomeUnknown"
  const stages = [
    ["send", "Send", true],
    ["database", "Commit", !!s.run && s.run.sim.snapshot.seq >= 2],
    ["index", "Index write", s.index.length > 0],
    ["receipt", "Reply", answered],
  ] as const
  return h.div.class("ce-rail").children(
    h.div
      .class("ce-stages")
      .children(
        stages.map(([kind, label, reached]) =>
          h.div.attr("data-reached", String(reached)).children(icon(h, kind), h.span(label)),
        ),
      ),
    h.div
      .class("ce-track")
      .attr("data-answered", String(answered))
      .style({ "--cut": String(s.cut) })
      .children(
        h.div
          .class("ce-blade")
          .attr("aria-hidden", "true")
          .children(h.span(answered ? "↔" : "×")),
        h.input
          .attrs({
            type: "range",
            min: "1",
            max: "3",
            step: "1",
            "aria-label": "Cut the wire",
            "aria-valuetext": cuts[s.cut - 1],
          })
          .disabled(!s.run)
          .value(String(s.cut))
          .on("input", ({ value }) => value),
      ),
    h.div
      .class("ce-notches")
      .children(cuts.map((name, i) => button(h, String(i + 1), name, !!s.run, s.cut === i + 1))),
  )
}
function drawWire(h: UI, s: Lab) {
  const { keyed, run, host, machine, result, edited, duties, receipts, timeline, settled, index } = s
  const incomingEvent = incoming(s)
  const worker = host === "IndexedDB"
  const head = run?.sim.snapshot
  const edition =
    run?.machine === "Document" && Option.getOrUndefined(run.sim.snapshot.at(Published))?.edition
  const messages = run?.machine === "Thread" && Option.getOrThrow(run.sim.snapshot.at(Thread)).messages
  const conflict = result === "Conflict"
  const expired = receipts.some((r) => r.key === incomingEvent?.key && !r.expired && s.now >= r.expiresAt)
  const tone = result === unknown ? "warn" : result.startsWith("Handled") ? "ok" : "error"
  const owed = duties[settled]
  return [
    h.div.class("ce-settings").children(
      modes(
        h,
        "Host",
        host,
        [
          ["SQL", "Server"],
          ["IndexedDB", "Worker"],
        ],
        !!run,
      ),
      modes(
        h,
        "State machine",
        machine,
        [
          ["Document", "Document"],
          ["Thread", "Thread"],
        ],
        !!run,
      ),
    ),
    rail(h, s),
    h.div.class("ce-comparison").children(
      h.div.class("ce-ledger").children(
        meta(h, worker ? "IndexedDB · " + s.store : "SQL store"),
        h.strong.children(head ? head.configuration.at(-1) + " #" + head.seq : "No checkpoint"),
        !!edition && h.small("Edition " + edition),
        messages && messages.length > 0 && h.samp(messages.join(" · ")),
        datum(h, "Timeline", timeline.map((n) => "#" + n).join("  ") || "Empty"),
        receipts.length === 0 && datum(h, "Receipt", "None"),
        ...receipts.map((r) =>
          h.div
            .class("ce-slip")
            .attr("data-tone", r.expired || s.now >= r.expiresAt ? "warn" : conflict ? "error" : "ok")
            .children(
              datum(h, r.key, r.expired ? "Tombstone" : s.now >= r.expiresAt ? "Expired" : "#" + r.seq),
              !r.expired && datum(h, "Stored digest", r.digest.slice(0, 8)),
            ),
        ),
        datum(h, "Outbox", String(duties.length - settled) + " pending"),
        ...duties.slice(settled).map((job) => h.samp(job.address + " · " + job.key)),
        datum(h, "Index writes", String(index.length)),
        button(
          h,
          "deliver",
          owed && index.includes(owed.key) ? "Redeliver to index" : "Deliver to index",
          !!owed,
        ),
      ),
      h.div
        .class("ce-caller")
        .children(
          meta(h, "What the client sees"),
          h.div.class("ce-answer").attrs({ role: "status", "data-tone": tone }).children(h.strong(result)),
          !run && button(h, "reset", "Create fresh client"),
          incomingEvent && datum(h, "Event", incomingEvent.address),
          incomingEvent && datum(h, "Key", incomingEvent.key ?? "None"),
          incomingEvent &&
            datum(
              h,
              worker && keyed ? "Frozen payload" : keyed ? "Retry with" : "Send",
              incomingEvent.value,
            ),
          incomingEvent &&
            keyed &&
            datum(
              h,
              worker ? "Original digest" : "Retry digest",
              incomingEvent.digest.slice(0, 8),
              conflict ? "error" : "",
            ),
          conflict &&
            edited &&
            !expired &&
            receipts.length === 1 &&
            button(h, "queue", "Queue edit as " + requestKeys[machine].edit),
        ),
    ),
    s.note && h.div.class("ce-note").children(s.note),
    h.div.class("ce-options").children(
      modes(
        h,
        "Event key",
        keyed ? "keyed" : "unkeyed",
        [
          ["keyed", "PrimaryKey"],
          ["unkeyed", "Unkeyed"],
        ],
        !!run,
      ),
      keyed &&
        !worker &&
        modes(h, "Retry payload", edited ? "edited" : "original", [
          ["original", "Original"],
          ["edited", "Edited"],
        ]),
      button(
        h,
        "retry",
        !keyed ? "Send again (new unkeyed request)" : worker ? "Resend original" : "Retry from client",
        !!run,
      ),
    ),
    h.div.class("ce-actions").children(
      row(
        h,
        button(h, "prune", "Prune timeline", !!timeline.length),
        keyed &&
          button(
            h,
            "expire",
            "Advance past TTL",
            receipts.some((r) => !r.expired && s.now < r.expiresAt),
          ),
        worker && button(h, "clear", "Clear IndexedDB", !!run),
      ),
      expired &&
        h.small
          .attr("data-tone", "warn")
          .children(
            worker
              ? "Receipt expired in store. Resend the original to observe ReceiptExpired."
              : "Receipt expired in store. Retry from client to observe ReceiptExpired.",
          ),
      !!run &&
        h.small.children(
          keyed && [
            "This run uses ",
            h.code.class("ms-inline-code").children("receiptTtlMs = " + ttl),
            ". ",
          ],
          worker
            ? "Clearing the store disconnects this client."
            : "Switch to Worker to try clearing IndexedDB.",
        ),
    ),
    code(h, worker ? browserSource : storageSource),
  ]
}

export const wire = instrument(
  "cut-the-wire",
  "Cut the Wire",
  "The same disconnect can leave a document at Draft #1 or Published #2. An identical keyed retry replays #2, changed content gives Conflict, and an expired key gives ReceiptExpired.",
  "Drag the cut or use the arrow keys.",
  "Each cut starts a fresh run. The receipt store, outbox and network are simulated. The outbox runs independently of the reply.",
  flight,
  operate,
  drawWire,
)
