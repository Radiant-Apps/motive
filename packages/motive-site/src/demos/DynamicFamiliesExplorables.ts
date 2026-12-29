import { Option, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  keys,
  outcome,
  readRoster,
  startRosterLab,
  stepRosterLab,
  type RosterLab,
} from "./dynamicFamilies/roster.js"
import {
  readOutbox,
  receiptKey,
  startKeyedPatterns,
  stepKeyedPatterns,
  threads,
  type Outbox,
} from "./dynamicFamilies/outbox.js"
import { styles } from "./dynamicFamilies/styles.js"

type UI = SiteView<string>
type Content = View.Content<string>

function instrument<S>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  step: (state: S, event: string) => S,
  draw: (h: UI, state: S) => Content[],
): Explorable {
  // Hydration starts the same deterministic simulation as SSR. Only the
  // cursor's revision participates in updates, never a serialized chart.
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/" + id)({}) {
    current = start()
  }
  const Panel = Html.component({
    name: "DynamicFamilies-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, event) => {
      cursor.current = step(cursor.current, event)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "rosterLab" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("df-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(h.h3(title), ...draw(h, cursor.current))
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, command: string, label: string, enabled = true, pressed?: boolean) {
  const target = command.split(":")[1]
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-label": target && pressed === undefined ? label + " · " + target : undefined,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

const label = (h: UI, text: string) => h.strong.class("df-label").children(text)
const tag = (h: UI, ink: string, text: string) =>
  h.span.class("df-tag").attr("data-ink", ink).children(text)
const reset = (h: UI) => button(h, "Reset", "Reset")

// Show the generation suffix in both places so the reader can match a
// captured input to its selection without comparing long JSON references.
function shortRef(ref: string) {
  return "[" + ref.split(",").slice(-3).join(",")
}

function inspector(h: UI, roster: ReturnType<typeof readRoster>) {
  const prefix = roster.live ? "" : "Batch"
  function strictText() {
    if (Option.isNone(roster.strict)) return "Perspective inactive (" + prefix + "Syncing not active)"
    const entries = Object.entries(roster.strict.value).map(([key, row]) => {
      const exit = Option.isSome(row.exit) ? "Some(" + outcome(row.exit.value) + ")" : "None"
      return "  " + key + ": {ref: " + shortRef(row.ref) + ", exit:\u00a0" + exit + "}"
    })
    return entries.length ? "{\n" + entries.join(",\n") + "\n}" : "{}"
  }
  function optionalText() {
    if (Option.isNone(roster.optional)) return "Option.none()"
    const size = Object.keys(roster.optional.value).length
    if (size === 0) return "Option.some({})"
    return "Option.some(" + size + (size === 1 ? " member)" : " members)")
  }
  function query(heading: string, text: string) {
    return h.div.class("df-read").children(h.div.class("df-query").children(heading), h.pre(text))
  }
  return h.div.class("df-inspector").children(
    h.div.class("df-signals").children(
      label(h, "Committed Lifecycle Log"),
      h.div.attr("role", "status").children(
        roster.commits.toReversed().map(({ seq, signals, note }) =>
          h.div
            .class("df-commit")
            .key(String(seq))
            .children(
              h.span("Snapshot #" + seq),
              h.div.children(
                note,
                signals.length
                  ? signals.map((signal, i) => {
                      const ink =
                        signal === "Settled"
                          ? "warn"
                          : signal === "Empty"
                            ? "accent"
                            : /^Member(Removed|Error)/u.test(signal)
                              ? "error"
                              : "ok"
                      return h.span
                        .attr("data-ink", ink)
                        .children((i > 0 || note !== undefined) && " → ", signal)
                    })
                  : !note && "No lifecycle changes",
              ),
            ),
        ),
      ),
    ),
    h.div
      .class("df-queries")
      .children(
        label(h, "Live Query Output"),
        query("at(" + prefix + "Syncing) · Query.each(Workers)", strictText()),
        query("at(" + prefix + "Workspace) · Query.option(Workers)", optionalText()),
      ),
  )
}

function rosterLab(h: UI, lab: RosterLab) {
  const roster = readRoster(lab)
  const { state, snapshot, live, mounted, running } = roster
  return [
    h.div.class("df-bar").children(
      h.div
        .class("df-modes")
        .children(
          button(h, "each", "Live .each", true, live),
          button(h, "batch", "Fixed .batch", true, !live),
        ),
      h.div
        .class("df-count")
        .attr("role", "status")
        .children("Mounted " + mounted + " · Running " + running + " · Settled " + (mounted - running)),
      h.div
        .class("df-actions")
        .children(
          !live && state && button(h, "Reenter", "Reenter"),
          state ? button(h, "Pause", "Pause") : button(h, "ResumeEmpty", "Resume empty"),
          reset(h),
        ),
    ),
    h.div.class("df-grid").children(
      h.div.class("df-matrix").children(
        h.div.class("df-pair").children(label(h, "Desired"), label(h, "Mounted")),
        keys.map((key) => {
          const desired = state?.desired[key]
          const member = snapshot.activities.find((row) => row.key === key)
          const active = member?.status === "Running"
          const status = member?.exit ? outcome(member.exit) : "Running"
          const ink =
            status === "Running"
              ? "accent"
              : status === "Success"
                ? "ok"
                : status === "Failure"
                  ? "error"
                  : "warn"
          const drift = member && desired && desired !== member.input
          return h.div
            .class("df-worker")
            .key(key)
            .attrs({ "data-key": key, role: "group", "aria-label": key })
            .children(
              h.div.class("df-pair").children(
                h.div.class("df-desired").children(
                  h.button
                    .class("df-toggle")
                    .attrs({
                      type: "button",
                      role: "switch",
                      "aria-checked": desired ? "true" : "false",
                      "aria-label": key + " · In map",
                      "data-command": "ToggleKey:" + key,
                    })
                    .disabled(!state)
                    .on("click", "ToggleKey:" + key)
                    .children(h.span(key), h.span(desired ? "In map" : "Out")),
                  desired &&
                    (desired === "v1"
                      ? button(h, "BumpInput:" + key, "Edit → v2")
                      : h.span
                          .class("df-applied")
                          .attr("data-drift", drift && live ? "true" : undefined)
                          .children(drift && live ? "v2 · remove & re-add" : desired)),
                ),
                member
                  ? h.div
                      .class("df-mounted")
                      .attrs({ "data-ref": member.ref, "data-input": String(member.input) })
                      .children(
                        h.div.children(
                          tag(h, ink, status),
                          h.span.class("df-revision").children(String(member.input)),
                        ),
                        h.span
                          .class("df-ref")
                          .attr("title", member.ref)
                          .children("ref " + shortRef(member.ref) + " · a" + member.attempt),
                        drift &&
                          h.span
                            .attr("data-ink", "warn")
                            .children("drifted: " + String(member.input) + " ≠ " + desired),
                      )
                  : h.span
                      .class("df-absent")
                      .children(
                        !live && desired ? "Not captured until BatchSyncing reenters" : "Not mounted",
                      ),
              ),
              member &&
                h.div
                  .class("df-controls")
                  .children(
                    button(h, "Done:" + key, "Done", active),
                    button(h, "Fail:" + key, "Fail", active),
                    live && button(h, "Restart:" + key, "Restart"),
                    live && button(h, "Cancel:" + key, "Cancel", active),
                  ),
            )
        }),
      ),
      inspector(h, roster),
    ),
  ]
}

const seconds = (time: number) => time / 1000 + "s"
function timerLabel(key: string) {
  const [id, ms] = key.split("@")
  return id + "@" + seconds(Number(ms))
}

function keyedPatterns(h: UI, run: Outbox) {
  const { now, state, timer, changes } = readOutbox(run)
  const receipts = [...state.receipts].sort((a, b) => a.expiresAtMs - b.expiresAtMs)
  const summary = changes.map(({ _tag, key }) => _tag + " " + (key.includes("@") ? timerLabel(key) : key))
  if (timer?.key && !changes.some((change) => change.ref === timer.ref))
    summary.push("Retirement kept " + timerLabel(timer.key))
  return [
    h.div.class("df-bar").children(
      h.strong
        .class("df-clock")
        .attr("role", "status")
        .children("t = " + (now / 1000).toFixed(1) + "s"),
      h.div
        .class("df-actions")
        .children(
          button(h, "Advance", "Advance +5s"),
          button(h, "Next", "Fire next timer", !!timer),
          reset(h),
        ),
    ),
    h.div.class("df-patterns").children(
      h.div.class("df-outbox").children(
        label(h, "Deliveries = DeliverSend.each"),
        threads.map((thread) => {
          const [head, ...queue] = state.queues[thread]
          const member = run.snapshot.activities.find((row) => row.key === head?.id)
          const running = member?.status === "Running"
          return h.div
            .class("df-thread")
            .key(thread)
            .attrs({ role: "group", "aria-label": thread, "data-thread": thread })
            .children(
              h.div
                .class("df-line")
                .children(h.strong(thread), button(h, "Enqueue:" + thread, "+ Enqueue")),
              h.div
                .class("df-queue")
                .attr("role", "status")
                .children(
                  head && member
                    ? h.div
                        .class("df-head")
                        .attrs({ "data-ink": running ? "accent" : "error", "data-ref": member.ref })
                        .children(
                          h.strong(head.label),
                          h.span((running ? "In flight" : "Blocked (Error)") + ' · key "' + head.id + '"'),
                        )
                    : h.span.class("df-absent").children("Empty"),
                  queue.length > 0 &&
                    h.div
                      .class("df-waiting")
                      .children(
                        queue.map((item) =>
                          h.span.key(item.id).attr("title", item.label).children(item.id),
                        ),
                      ),
                ),
              h.div
                .class("df-controls")
                .children(
                  button(h, "Deliver:" + thread, "Deliver OK", running),
                  button(h, "Fail:" + thread, "Fail", running),
                  button(h, "Retry:" + thread, "Retry (.restart)", !!head?.blocked),
                ),
            )
        }),
      ),
      h.div.class("df-retirement").children(
        label(h, "Retirement = RetireReceipt.each"),
        h.div
          .class("df-line")
          .children(h.strong("Receipts " + receipts.length), button(h, "AddUrgent", "Add urgent (+4s)")),
        h.div
          .class("df-armed")
          .attrs({ role: "status", "data-key": timer?.key })
          .children(
            timer?.key && timer.deadline !== undefined
              ? ["Armed key: " + timerLabel(timer.key), h.span("fires at t = " + seconds(timer.deadline))]
              : "Not mounted",
          ),
        h.div.class("df-receipts").children(
          receipts.map((receipt) => {
            const selected = timer?.key === receiptKey(receipt)
            return h.div
              .class("df-receipt")
              .key(receipt.id)
              .attr("aria-current", selected ? "true" : undefined)
              .children(
                h.span(receipt.id),
                h.span
                  .class("df-track")
                  .attr("aria-hidden", "true")
                  .children(h.span.attr("style", "inline-size:" + (receipt.expiresAtMs - now) / 150 + "%")),
                h.span(
                  seconds(receipt.expiresAtMs - now) + " left (t = " + seconds(receipt.expiresAtMs) + ")",
                ),
              )
          }),
        ),
        h.div
          .class("df-retired")
          .children(
            h.strong("Retired " + state.retired.length),
            h.span(state.retired.slice(-4).join(" · ")),
          ),
      ),
    ),
    h.div
      .class("df-trace")
      .attr("role", "status")
      .children(
        h.strong("Snapshot #" + run.snapshot.seq),
        h.div.children([...state.log, ...summary].map((item, i) => h.span((i ? "→ " : "") + item))),
      ),
  ]
}

export const explorables = {
  rosterLab: instrument(
    "rosterLab",
    "Live .each reconciliation vs. fixed .batch",
    "Adding gamma in .batch leaves the cohort frozen at alpha and beta, while .each mounts gamma immediately and cancels dropped keys in place. Editing alpha's desired input to v2 keeps its captured v1 input and ref until alpha is removed and re-added. Canceling the last running member fires Settled without Empty; removing its key later fires MemberRemoved and Empty.",
    startRosterLab,
    stepRosterLab,
    rosterLab,
  ),
  keyedPatterns: instrument(
    "keyedPatterns",
    "Per-thread delivery queue and earliest-deadline timer",
    "Keying Deliveries by the oldest pending submissionId per thread launches only one send per thread and advances automatically to the next queued message on MemberDone, while a MemberError blocks only that thread. Keying Retirement by the earliest receipt deadline cancels and replaces the single armed timer whenever an earlier expiration arrives, then arms the next receipt when virtual time advances.",
    startKeyedPatterns,
    stepKeyedPatterns,
    keyedPatterns,
  ),
}
