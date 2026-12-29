import { Identity } from "@radiantops/motive/driver"
import { Effect, Predicate, Schema } from "effect"
import { Mount, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { PaymentRun } from "./retryPolicies/paymentChart.js"
import { ChildBudgetRun } from "./retryPolicies/childBudgetChart.js"
import { styles } from "./retryPolicies/styles.js"

type UI = SiteView<string>
const seconds = (ms: number) => (ms / 1000).toFixed(1) + "s"
const time = (ms: number) => "t = " + seconds(ms)
const failure = (error: unknown) => (Predicate.hasProperty(error, "_tag") ? String(error._tag) : "none")

function instrument<Run extends PaymentRun | ChildBudgetRun>(
  name: string,
  id: string,
  title: string,
  outcome: string,
  start: (mode: boolean) => Run,
  mode: (run: Run) => boolean,
  draw: (h: UI, run: Run) => View.Content<string>,
): Explorable {
  // Keep executable state out of the hydration payload. Every mounted lab
  // owns a cursor even when two pages are rendered in the same process.
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(name + "Cursor")({}) {
    current = start(false)
  }
  const Lifetime = Mount.make(
    name + "Lifetime",
    { args: { cursor: Cursor } },
    (_node: HTMLElement, { cursor }) =>
      Effect.callback<never>(() => Effect.sync(() => cursor.current.dispose())),
  )
  const Panel = Html.component({
    name,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, event) => {
      if (event === "Reset" || event === "On" || event === "Off") {
        const next = event === "Reset" ? mode(cursor.current) : event === "On"
        if (event === "Reset" || mode(cursor.current) !== next) {
          cursor.current.dispose()
          cursor.current = start(next)
        }
      } else cursor.current.dispatch(event)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "paymentRetry" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.section
        .class("rp-lab")
        .attrs({ "aria-label": title, "data-explorable": id })
        .onMount(Lifetime({ cursor }))
        .children(
          h.div.class("rp-heading").children(h.h3(title), button(h, "Reset")),
          draw(h, cursor.current),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label = id, enabled = true, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", id)
    .children(label)
}
function modes(h: UI, active: boolean, off: string, on: string) {
  return h.div
    .class("rp-modes")
    .children(button(h, "Off", off, true, !active), button(h, "On", on, true, active))
}
function hash(h: UI, value: string, tone = "muted") {
  return h.code
    .class("rp-hash")
    .attrs({ title: value, "aria-label": value, "data-tone": tone })
    .children(value.slice(0, value.startsWith("child-") ? 13 : 8) + "…")
}
function path(h: UI, chart: string, state: string) {
  const tone =
    state === "Halted"
      ? "error"
      : state === "Declined" || state === "ManualReview"
        ? "warn"
        : state === "Fulfilled" || state === "Paid"
          ? "ok"
          : state === "Cancelled"
            ? "muted"
            : "accent"
  return h.strong
    .class("rp-state")
    .attr("data-tone", tone)
    .children(chart + " → " + state)
}

function track(h: UI, run: PaymentRun) {
  const { member, attempts, markers, clock } = run
  const due = member?.deadline
  const from = member?.retryJournal?.evaluations.at(-1)?.at
  const percent = due !== undefined && from !== undefined ? ((clock.now - from) / (due - from)) * 100 : 0
  const rows: View.Content<string>[] = []
  const add = (attempt: number, ref?: string, key?: string, status?: string, tone = "muted") => {
    const first = attempts.find((a) => a.ref === ref)
    const change = attempt === 1 ? "new" : first?.key === key ? "same" : "rotated"
    if (attempt === 1 && rows.length) rows.push(h.div.class("rp-divider").children("RetryOrder"))
    rows.push(
      h.div
        .class("rp-attempt")
        .attr("data-tone", tone)
        .children(
          h.strong("Attempt\u00a0" + attempt),
          key &&
            h.div
              .class("rp-key")
              .attr("data-tone", change === "same" ? "ok" : change === "rotated" ? "accent" : "muted")
              .children(hash(h, key), h.span(change)),
          status && h.span(status),
        ),
    )
  }
  for (const [index, a] of attempts.entries()) {
    const events = markers.filter((m) => m.after === index + 1)
    const status =
      a.outcome === "Cancelled"
        ? "Cancelled on exit"
        : a.outcome === "Succeed"
          ? "Succeeded"
          : a.outcome === "Die"
            ? "Bypassed (Die → Defect)"
            : a.delay !== undefined
              ? events.some((m) => m.outcome !== undefined)
                ? "Attempt " + a.attempt + " failed (" + a.outcome + "); pending retry wait cancelled"
                : "Failed (RateLimited) → WaitRetry +" + seconds(a.delay)
              : a.outcome === "CardDeclined" && a.attempt < 3
                ? "CardDeclined · Stopped by while"
                : a.outcome + " · Exhausted → ChargeCard.Error"
    add(
      a.attempt,
      a.ref,
      a.key,
      status,
      a.outcome === "Succeed"
        ? "ok"
        : a.outcome === "Die"
          ? "error"
          : a.outcome === "Cancelled"
            ? "muted"
            : "warn",
    )
    for (const marker of events) {
      rows.push(
        h.div
          .class("rp-marker")
          .children(
            marker.epoch
              ? "Runner crashed at t=" +
                  seconds(marker.at) +
                  " (epoch " +
                  marker.epoch +
                  ", schedule cache wiped, committed deadline t=" +
                  seconds(marker.deadline) +
                  " kept)"
              : "Charging exited at t=" +
                  seconds(marker.at) +
                  " → scheduled Retry at t=" +
                  seconds(marker.deadline) +
                  " discarded (" +
                  marker.outcome +
                  ")",
          ),
      )
    }
  }
  if (member?.status === "Running") add(member.attempt, member.ref, run.currentKey, "Running", "accent")
  if (member) for (let n = member.attempt + 1; n <= 3; n++) add(n)
  return h.div.class("rp-track").children(
    due !== undefined &&
      h.div.children(
        h.div.class("rp-range").children(h.code(time(clock.now)), h.code("deadline " + time(due))),
        h.div
          .class("rp-ticks")
          .attr("aria-hidden", "true")
          .style({ "--progress": percent + "%" }),
      ),
    h.div.class("rp-row").children(h.h4("Attempt History"), h.code("idempotencyKey")),
    rows,
  )
}

function checkpoint(h: UI, run: PaymentRun) {
  const { member, runner, replayed } = run
  const journal = member?.retryJournal
  const cache = !member
    ? "none"
    : replayed
      ? "reconstructed (replayed " + replayed + (replayed === 1 ? " eval)" : " evals)")
      : runner.act.retries.has(member.ref)
        ? "warm (in memory)"
        : journal
          ? "cold (replays from journal)"
          : "cold"
  const field = (label: string, value: string | View.Content<string> | View.Content<string>[]) =>
    h.div.children(h.dt(label), h.dd(value))
  return h.div
    .class("rp-checkpoint")
    .children(
      h.h4("Committed Checkpoint"),
      h.dl.children(
        field("mount.status", member?.status ?? "Retired"),
        field(
          "member.ref",
          member
            ? h.code
                .attrs({ title: member.ref, "aria-label": member.ref })
                .children("#" + member.revision + "." + member.microstep + "." + member.ordinal)
            : "none",
        ),
        field(
          "committed deadline",
          member?.deadline !== undefined ? h.strong(time(member.deadline)) : "none",
        ),
        field("schedule cache", cache),
        field("journal.firstFailure", failure(journal?.firstFailure)),
        field(
          "journal.evaluations",
          journal
            ? journal.evaluations.map((row, i) =>
                h.code
                  .class("rp-eval")
                  .children("#" + (i + 1) + " @ " + seconds(row.at) + ": " + failure(row.error)),
              )
            : "none",
        ),
      ),
    )
}

function payment(h: UI, run: PaymentRun) {
  const running = run.member?.status === "Running"
  const waiting = run.member?.status === "Retrying"
  return h.div.children(
    h.div.class("rp-bar").children(
      modes(h, run.includeAttempt, "Default key (stable)", "includeAttempt: true"),
      h.div
        .class("rp-status")
        .attr("role", "status")
        .children(
          path(h, "Payment", run.runner.state),
          h.code(time(run.clock.now)),
          h.code("Snapshot #" + run.runner.frame.seq),
        ),
    ),
    h.div
      .class("rp-policy")
      .attrs({ role: "group", "aria-label": "Backoff policy" })
      .children(
        h.strong("Policy"),
        h.div
          .class("rp-modes")
          .children(
            button(h, "Baseline", "1s exp", !!run.member, !run.deploy),
            button(h, "Deploy", "4s exp (deploy)", !!run.member, run.deploy),
          ),
        h.code(run.deploy ? "4s × 2ⁿ → 4s, 8s" : "1s × 2ⁿ → 1s, 2s"),
      ),
    h.div
      .class("rp-controls")
      .children(
        h.div
          .class("rp-actions")
          .children(
            button(h, "Succeed", "Succeed", running),
            button(h, "RateLimited", "Fail: RateLimited", running),
            button(h, "CardDeclined", "Fail: CardDeclined", running),
            button(h, "Die", "Die: adapter crash", running),
          ),
        h.div
          .class("rp-wait")
          .children(
            button(h, "Advance", "Advance +0.5s", waiting),
            button(h, "Jump", "Jump to deadline", waiting),
            button(h, "Crash", "Crash runner", waiting),
          ),
        h.div
          .class("rp-events")
          .children(
            button(h, "CancelOrder", "CancelOrder", !!run.member),
            button(h, "RetryOrder", "RetryOrder", !!run.lastFailure),
          ),
      ),
    h.div.class("rp-evidence").children(track(h, run), checkpoint(h, run)),
  )
}

function incarnation(h: UI, run: ChildBudgetRun, index: number) {
  const child = run.children[index]
  const frame = child?.runner.frame
  const member = frame?.activities[0]
  const status = frame?._tag
  const tone =
    status === "Error"
      ? "warn"
      : status === "Escalated"
        ? "error"
        : status === "Done"
          ? "ok"
          : status
            ? "accent"
            : "muted"
  const firstKey = run.children[0]!.calls[0]?.key
  const call = (attempt: number, key: string, live: boolean) =>
    h.div
      .class("rp-call")
      .children(
        h.div
          .class("rp-row")
          .children(
            h.code("CurrentAttempt: " + attempt),
            live && h.span.attr("data-tone", "accent").children("Running"),
          ),
        h.div
          .class("rp-row")
          .children(
            h.code("idempotencyKey"),
            hash(h, key, firstKey && key !== firstKey ? "accent" : "muted"),
          ),
      )
  return h.div
    .class("rp-incarnation")
    .attr("data-active", String(!!frame))
    .children(
      h.div
        .class("rp-row")
        .children(
          h.h4("Incarnation\u00a0" + (index + 1)),
          frame && hash(h, frame.instanceId, index ? "accent" : "muted"),
        ),
      frame &&
        h.strong
          .attr("data-tone", tone)
          .children(status === "Escalated" ? status : status + " (" + child!.runner.state + ")"),
      child?.calls.map((c) => call(c.attempt, c.key, false)),
      member?.status === "Running" && call(member.attempt, Identity.digest(member.ref), true),
      member?.deadline !== undefined &&
        h.code.attr("data-tone", "warn").children("WaitRetry · " + time(member.deadline)),
    )
}

function budget(h: UI, run: ChildBudgetRun) {
  const { slot, parent, clock, child, total } = run
  const running = run.activity?.status === "Running"
  const waiting = slot?.status === "Retrying"
  return h.div.children(
    h.div.class("rp-bar").children(
      modes(
        h,
        run.innerRetry,
        "Child inner retry: Off (2 × 1 = 2 calls)",
        "Child inner retry: On (2 × 2 = 4 calls)",
      ),
      h.div
        .class("rp-status")
        .attr("role", "status")
        .children(
          h.strong
            .attr("data-tone", total > 2 ? "warn" : "accent")
            .children("Completed ReserveStock calls: " + total + " / " + run.maximum),
          h.code(time(clock.now)),
        ),
    ),
    h.div
      .class("rp-controls")
      .children(
        h.div
          .class("rp-actions")
          .children(
            button(h, "Succeed", "Succeed ReserveStock", running),
            button(h, "Fail", "Fail ReserveStock (modeled)", running),
            button(h, "Die", "Die inside ReserveStock", running),
            button(h, "Advance", "Advance to next retry", waiting || run.activity?.status === "Retrying"),
          ),
      ),
    h.div
      .class("rp-parent")
      .children(
        h.div
          .class("rp-row")
          .children(
            path(h, "Order", parent.state),
            slot && hash(h, Identity.child(slot), slot.attempt > 1 ? "accent" : "muted"),
          ),
        h.div
          .class("rp-row")
          .children(
            h.span("Fulfillment slot attempt"),
            h.code(
              slot
                ? slot.attempt + " of 2" + (waiting ? " · Retrying (due " + time(slot.deadline!) + ")" : "")
                : "Retired",
            ),
          ),
        h.div
          .class("rp-row")
          .children(
            h.code("parent.retryJournal.evaluations"),
            h.code(slot ? String(slot.retryJournal?.evaluations.length ?? 0) : "none"),
          ),
      ),
    h.div
      .class("rp-connector")
      .children(
        h.span.attr("aria-hidden", "true").children(slot && !waiting ? "↓" : "↑"),
        waiting
          ? "waiting for parent retry @ t=" + seconds(slot.deadline!)
          : slot
            ? h.span.children(
                slot.attempt === 1 ? "spawns " : "spawns NEW ",
                hash(h, child.frame.instanceId, "accent"),
                " (parent attempt\u00a0" + slot.attempt + ")",
              )
            : child.frame._tag === "Escalated"
              ? run.innerRetry
                ? "escalated Die (bypassed both retries)"
                : "Defect bypassed the parent retry"
              : child.frame._tag === "Done"
                ? "Fulfillment.Done"
                : "Fulfillment.Error",
      ),
    h.div.class("rp-children").children(incarnation(h, run, 0), incarnation(h, run, 1)),
  )
}

export const explorables = {
  paymentRetry: instrument(
    "PaymentRetryLab",
    "paymentRetry",
    "Payment Retry & Crash Lab",
    "RateLimited schedules a committed deadline (+1s after attempt 1, +2s after attempt 2) stored in retryJournal; crashing the runner clears the in-memory schedule cache without moving the committed deadline, and the next failure reconstructs from firstFailure. CardDeclined stops early via while, Cause.die bypasses retry straight to Halted, exhaustion delivers the last failure on ChargeCard.Error, CancelOrder discards the pending wait, and RetryOrder starts fresh at attempt 1 with a new idempotencyKey.",
    (mode) => new PaymentRun(mode),
    (run) => run.includeAttempt,
    payment,
  ),
  childBudget: instrument(
    "ChildBudgetLab",
    "childBudget",
    "Parent vs. Child Retry Budgets",
    "Parent OrderChart owns the child retry budget (times: 1 = 2 Fulfillment instances) and mints a fresh child-<hash> instance on attempt 2 (first retry). Inside child 2, ReserveStock restarts at Runtime.CurrentAttempt 1 with a new idempotencyKey. Enabling an inner ReserveStock retry (times: 1) multiplies total downstream calls from 2 to 4, while Cause.die escalates through Fulfillment.Defect and bypasses both retry policies.",
    (mode) => new ChildBudgetRun(mode),
    (run) => run.innerRetry,
    budget,
  ),
}
