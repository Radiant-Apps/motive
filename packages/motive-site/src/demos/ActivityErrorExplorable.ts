import { Cause, Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  CardDeclined,
  Cooldown,
  Halted,
  NeedsNewCard,
  RateLimited,
  Unavailable,
  startPayment,
  triggerPayment,
  type Action,
  type PaymentState,
} from "./activityError/payment.js"
import { styles } from "./activityError/styles.js"

const title = "Route a failed charge"
const commands = Schema.Literals([
  "off",
  "on",
  "Reset",
  "retry",
  "rate-limited",
  "card-declined",
  "multi-fail",
  "resource-unavailable",
  "die",
  "mixed",
])
type UI = SiteView<Action>

function failure(value: unknown) {
  if (Schema.is(RateLimited)(value)) return "RateLimited { retryAfterMs: " + value.retryAfterMs + " }"
  if (Schema.is(CardDeclined)(value)) return 'CardDeclined { code: "' + value.code + '" }'
  if (Schema.is(Unavailable)(value))
    return `ResourceUnavailable { resource: "${value.resource}", key: "${value.key}", permits: ${value.permits}, path: ${JSON.stringify(value.path)}, reason: "${value.reason}" }`
  return JSON.stringify(value)
}

function reason(row: Cause.Reason<unknown>) {
  if (Cause.isFailReason(row)) {
    const error = row.error
    if (Schema.is(Unavailable)(error)) return "Fail(" + error._tag + " · " + error.reason + ")"
    return "Fail(" + failure(error) + ")"
  }
  if (Cause.isDieReason(row)) return "Die(" + JSON.stringify(row.defect) + ")"
  return "Interrupt"
}

function inspector(h: UI, state: PaymentState) {
  const {
    sim: { snapshot },
    decision,
    attempt,
    evaluations,
  } = state
  const member = snapshot.activities[0]
  const waiting = member?.status === "Retrying"
  const terminal = snapshot._tag === "Escalated"
  const cause = terminal ? snapshot.cause : state.cause
  const cooldown = Option.getOrUndefined(snapshot.at(Cooldown))
  const declined = Option.getOrUndefined(snapshot.at(NeedsNewCard))
  const halted = Option.getOrUndefined(snapshot.at(Halted))
  const error = halted ? undefined : cause?.reasons.find(Cause.isFailReason)
  const leaf = snapshot.configuration.at(-1)
  const channel = waiting
    ? "WaitRetry (Charge.Error held)"
    : halted
      ? "Charge.Defect"
      : error
        ? "Charge.Error"
        : "None"
  const policy = !state.retryEnabled
    ? "Retry off"
    : halted
      ? evaluations + " (bypassed on Die)"
      : waiting
        ? evaluations + " (scheduled attempt 2)"
        : attempt > 1
          ? evaluations + " (budget exhausted)"
          : error
            ? evaluations + " (while returned false)"
            : String(evaluations)
  const step = decision.trace?.[0]
  const winner = step?.winners[0]
  const arm =
    step &&
    winner &&
    snapshot.program.nodes[winner.source]?.dispatch[step.trigger]?.find(
      (edge) => edge.position === winner.position && edge.branch === winner.branch,
    )
  const branch = waiting
    ? "ChargeRetry scheduled attempt 2"
    : halted
      ? "on(Charge.Defect) → Halted"
      : error
        ? '.tag("' + arm?.labels?.[0] + '") → ' + (terminal ? "then.escalate()" : leaf)
        : "Awaiting outcome"
  const retained = terminal
    ? 'snapshot._tag: "Escalated" · snapshot.cause: ' + cause!.reasons.length + " Fail"
    : cooldown
      ? "Cooldown.retryAfterMs: " +
        cooldown.retryAfterMs +
        " · Cooldown.reasonCount: " +
        cooldown.reasonCount
      : declined
        ? 'NeedsNewCard.code: "' + declined.code + '"'
        : halted
          ? "Halted.incidentId: " + halted.incidentId
          : "Charging"
  const field = (label: string, value: string, ink?: string) =>
    h.div.children(h.dt(label), h.dd.attr("data-ink", ink).children(value))
  return h.div
    .class("cc-pair", "ae-status")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(
      h.dl.children(
        field(
          "Machine",
          terminal ? "Escalated (terminal)" : "Running · Payment → " + leaf,
          terminal ? "error" : halted || waiting ? "warn" : "active",
        ),
        field(
          "Charge activity",
          member
            ? member.status + " · attempt " + member.attempt + (waiting ? " (1 retry queued)" : "")
            : "Retired · attempt " + attempt,
        ),
        field(
          "Delivered channel",
          channel,
          halted ? "error" : waiting ? "warn" : error ? "active" : undefined,
        ),
        field("Matched branch", branch),
        field("Policy evaluations", policy),
      ),
      h.dl.children(
        field(
          "event.error",
          waiting
            ? "Not delivered yet (held by ChargeRetry)"
            : halted
              ? "Bypassed (routed to Charge.Defect)"
              : error
                ? failure(error.error)
                : "Awaiting outcome",
        ),
        h.div.children(
          h.dt(halted ? "event.incident.cause.reasons" : "event.cause.reasons"),
          h.dd.children(
            cause
              ? cause.reasons.map((row, index) => h.div.children(index + ": " + reason(row)))
              : waiting
                ? "Waiting for attempt 2 (attempt 1: " +
                  (state.trigger === "multi-fail" ? "RateLimited + CardDeclined" : "RateLimited") +
                  ")"
                : "No reasons yet",
          ),
        ),
        field(terminal ? "Terminal result" : "Retained state", retained),
      ),
    )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("ActivityErrorCursor")({}) {
  current = startPayment()
}

const Panel = Html.component({
  name: "ActivityError",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: commands,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, event) => {
    cursor.current = triggerPayment(cursor.current, event)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const state = cursor.current
    const status = state.sim.snapshot.activities[0]?.status
    const button = (id: Action, label: string, enabled = true, pressed?: boolean, detail?: string) =>
      h.button
        .attrs({
          type: "button",
          "data-command": id,
          "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
          "aria-current": id === state.trigger ? "true" : undefined,
        })
        .disabled(!enabled)
        .on("click", id)
        .children(label, detail && h.small(" (" + detail + ")"))
    const trigger = (id: Action, label: string, detail: string) =>
      button(id, label, status !== "Retrying", undefined, detail)
    return h.div
      .class("cc-instrument", "ae-lab")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "activityError" })
      .children(
        h.div.class("cc-bar").children(
          h.div
            .class("cc-options")
            .attrs({ role: "group", "aria-label": "Retry policy" })
            .children(
              button("off", "Retry: Off", true, !state.retryEnabled),
              button("on", "Retry: ChargeRetry (1× RateLimited)", true, state.retryEnabled),
            ),
          h.div
            .class("cc-actions")
            .children(
              state.retryEnabled && button("retry", "Run retry (attempt 2)", status === "Retrying"),
              button("Reset", "Reset"),
            ),
        ),
        h.div
          .class("ae-choices")
          .children(
            h.div.children(
              h.strong("Modeled errors"),
              trigger("rate-limited", "RateLimited", "1500 ms"),
              trigger("card-declined", "CardDeclined", "insufficient_funds"),
              trigger("multi-fail", "Multi-fail", "RateLimited + CardDeclined"),
              trigger("resource-unavailable", "ResourceUnavailable", "Busy"),
            ),
            h.div.children(
              h.strong("Defects"),
              trigger("die", "Die", "SDK TypeError"),
              trigger("mixed", "Mixed", "RateLimited + Die"),
            ),
          ),
        inspector(h, state),
      )
  },
})
export const activityErrorExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
