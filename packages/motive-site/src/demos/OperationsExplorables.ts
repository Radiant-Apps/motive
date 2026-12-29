import { StatechartEngine } from "@radiantops/motive"
import { Cause, DateTime, Effect, Queue, References, Schema, Stream, type Scope } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { defaults, operations, roles, startGate, type Settings } from "./operations/policyGate.js"
import { styles } from "./operations/styles.js"
import { compareVersions, startTriage } from "./operations/triage.js"

class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>("OperationsFrame")({}) {
  draw?: Draw
  inbox?: Queue.Queue<string>
  error?: string
}
type UI = SiteView<Frame | string>
type Draw = (h: UI) => View.Content<Frame | string>
type Dispatch<E> = (action: string) => Effect.Effect<Draw, E>

// Commands start only on the client. One stream owns the scope of a run,
// including the pending timer and any IndexedDB generation. Reset switches
// streams, and navigating away interrupts the subscription.
function panel<E, F>(
  id: string,
  title: string,
  outcome: string,
  initial: Draw,
  open: Effect.Effect<Dispatch<E>, F, Scope.Scope>,
): Explorable {
  class Run extends Command.Service<Run>()("@radiantops/motive-site/" + id, {
    args: {},
    success: Frame,
    stream: true,
    mode: "switch",
  }) {}
  const run = Run.toLayer(() =>
    Stream.callback<Frame>((frames) =>
      Effect.gen(function* () {
        const inbox = yield* Queue.bounded<string>(1)
        const dispatch = yield* open
        let action = "Start"
        while (true) {
          const draw = yield* dispatch(action)
          Queue.offerUnsafe(frames, Object.assign(new Frame(), { draw, inbox }))
          action = yield* Queue.take(inbox)
        }
      }).pipe(
        // The fixtures deliberately die. Show their public evidence in the panel.
        Effect.provideService(References.MinimumLogLevel, "None"),
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!Cause.hasInterruptsOnly(cause))
              Queue.offerUnsafe(frames, Object.assign(new Frame(), { error: String(Cause.squash(cause)) }))
          }),
        ),
      ),
    ),
  )
  const Panel = Component.provide(
    Html.component({
      name: "Operations-" + id,
      props: Schema.Struct({}),
      model: Frame,
      message: Schema.Union([Schema.String, Frame]),
      restore: false,
    }).make({
      init: ($) => $.set(new Frame()).run(Run.make({})),
      update($, action) {
        if (typeof action !== "string") return action
        if (action === "Reset") return $.set(new Frame()).run(Run.make({}))
        // A command has one outstanding reply. Ignore repeated clicks until it arrives.
        const { draw, inbox } = $.model
        if (!inbox || !Queue.offerUnsafe(inbox, action)) return $.model
        return Object.assign(new Frame(), { draw })
      },
      head: () => (id === "triage" ? [HtmlHead.style(styles)] : []),
      view(h, frame) {
        return h.section
          .class("op-lab")
          .attrs({ "data-explorable": id, "aria-label": title })
          .children(
            h.div.class("op-heading").children(h.h3(breakIdentifier(h, title)), button(h, "Reset")),
            frame.error
              ? h.div.class("op-area").attr("role", "alert").children(frame.error)
              : h.div
                  .attrs({ "aria-busy": frame.inbox ? "false" : "true" })
                  .children((frame.draw ?? initial)(h)),
          )
      },
    }),
    run,
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label = id, pressed?: boolean, disabled = false) {
  return h.button
    .key(id)
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(breakIdentifier(h, label))
}
const seq = (value: number) => "seq\u00a0#" + value
type Tone = "ok" | "error" | "warn"
type Fact = readonly [string, string | number, Tone?]
function facts(h: UI, rows: readonly Fact[]) {
  return h.dl
    .class("op-facts")
    .children(
      rows.map(([key, value, tone]) =>
        h.div
          .key(key)
          .children(
            h.dt(breakIdentifier(h, key)),
            h.dd.attr("data-tone", tone).children(breakIdentifier(h, String(value))),
          ),
      ),
    )
}
function incidentForDisplay({ incidentId, cause, duties, ...context }: StatechartEngine.Incident) {
  return { incidentId, cause, duties, ...context }
}
function wire(h: UI, data: unknown) {
  // Keep the closing quote and comma with the last group of a long digest.
  const json = JSON.stringify(data, null, "\t").split(/([a-f0-9]{8}",)/gu)
  return h.div
    .class("op-wire")
    .children(
      h.pre
        .attrs({ tabindex: "0", "aria-label": "Wire response" })
        .children(json.map((part, index) => (index % 2 ? h.span(part) : part))),
    )
}

const symptoms = [
  "Parked root",
  "Exhausted outbox",
  "Stuck timer",
  "Version mismatch",
  "Lost reply",
] as const
type Symptom = (typeof symptoms)[number]

function consoleView(
  tab: Symptom,
  target: string,
  rows: readonly Fact[],
  controls: Draw,
  result: Fact,
  response?: unknown,
): Draw {
  return (h) =>
    h.div.children(
      h.div
        .class("op-area", "op-tabs")
        .children(symptoms.map((name) => button(h, name, name, tab === name))),
      h.div
        .class("op-pair")
        .children(
          h.div.class("op-area").children(h.h4(target), facts(h, rows)),
          h.div
            .class("op-area", "op-probe")
            .children(
              controls(h),
              h.div
                .attr("role", "status")
                .children(facts(h, [result]), response !== undefined && wire(h, response)),
            ),
        ),
    )
}
const probe = (h: UI, incident = false) =>
  h.div
    .class("op-actions")
    .children(
      button(h, "snapshot", "client.snapshot", !incident),
      button(h, "incident", "ops.incident", incident),
    )

const openTriage = Effect.gen(function* () {
  const demo = yield* startTriage(indexedDB)
  let symptom: Symptom = "Parked root"
  let compatible = false
  return (action: string) =>
    Effect.gen(function* () {
      symptom = symptoms.find((name) => action === name) ?? symptom
      switch (symptom) {
        case "Parked root": {
          const { incident, timeline, count, refusal } = yield* demo.parked
          const { incidentId, cause, duties } = incident
          return consoleView(
            symptom,
            "Fulfillment / order-42",
            [
              ["client.timeline", seq(timeline.entries.at(-1)!.seq)],
              ["ops.listParked", count],
              ["incidentId", incidentId],
              ["origin", incident.origin],
              ["cause", JSON.stringify(cause)],
              ["duties", duties.map((duty) => duty.kind + " · " + duty.state).join(", ") || "[]"],
              ["client.snapshot", refusal._tag, "error"],
            ],
            (h) => probe(h, action === "incident"),
            ["Parked root", "ops.redriveParked / ops.interruptParked", "warn"],
            action === "incident" ? incidentForDisplay(incident) : refusal,
          )
        }
        case "Exhausted outbox": {
          const box = yield* demo.outbox
          const { head, snapshot, pending, deliveries, parked } = yield* action === "repair"
            ? box.repair
            : box.read
          const [row] = pending
          return consoleView(
            symptom,
            "Fulfillment / order-43",
            [
              ["headCheckpoint", head.status + " · " + seq(head.seq)],
              ["ops.listParked", parked.length],
              ["outboxPending", pending.length],
              ...(row
                ? ([
                    ["(seq, actionIndex)", "(" + row.seq + ", " + row.actionIndex + ")"],
                    ["attempts", row.attempts],
                  ] as const)
                : []),
              ["client.snapshot", "OK · " + snapshot.configuration.at(-1), "ok"],
            ],
            (h) => button(h, "repair", "Fix webhook & call ops.redriveOutbox", action === "repair", !row),
            ["OrderConfirmed", row?.status ?? deliveries.at(-1) + " · delivered", row ? "warn" : "ok"],
          )
        }
        case "Stuck timer": {
          const { snapshot, parked } = yield* action === "release" ? demo.release : demo.timer
          const [timer] = snapshot.timers
          return consoleView(
            symptom,
            "HoldOrder / order-44",
            [
              ["client.snapshot", snapshot._tag + " · " + seq(snapshot.seq), "ok"],
              ["ops.listParked", parked.length],
              ["state", snapshot.configuration.at(-1)!],
              ["snapshot.timers", timer ? snapshot.timers.length : "[]"],
              ...(timer?.deadline
                ? ([["deadline", DateTime.formatIso(DateTime.makeUnsafe(timer.deadline))]] as const)
                : []),
              [
                "durable outboxPending",
                timer
                  ? "pending Timer · nextDeliverAt (not redrivable)"
                  : "Timer duty removed on owner exit",
                timer ? "warn" : "ok",
              ],
            ],
            (h) => button(h, "release", "Send ReleaseHold (state exits)", action === "release", !timer),
            [
              "HoldExpiry",
              timer
                ? "Armed · 15 minutes (wait for wake, not redriveOutbox)"
                : snapshot.configuration.includes("Expired")
                  ? "Expired"
                  : "Cancelled on state exit",
              timer ? "warn" : "ok",
            ],
          )
        }
        case "Version mismatch": {
          if (action === "compatibility") compatible = !compatible
          const { before, after, same, readsMessages } = compareVersions(compatible)
          return consoleView(
            symptom,
            "OrderV1 / OrderV2",
            [
              ["OrderV1", before.path + "." + before.fields.join(", ")],
              ["OrderV2", after.path + "." + after.fields.join(", ")],
              ["Migration.canonical", same ? "Same" : "Mismatch", same ? "ok" : "warn"],
              ["Migration.make", same ? "Optional" : "Required"],
            ],
            (h) => button(h, "compatibility", "List v1 in readsMessagesFrom", compatible),
            ["Migration.readsMessages", String(readsMessages), readsMessages ? "ok" : "error"],
          )
        }
        case "Lost reply": {
          const response =
            action === "same" || action === "changed"
              ? yield* demo.retry(action === "same" ? 120 : 999)
              : undefined
          const snapshot = yield* demo.submission
          return consoleView(
            symptom,
            "OrderSubmit / order-45",
            [
              ["address", "SubmitOrder"],
              ["PrimaryKey", "45"],
              ["total", 120],
              ["client.snapshot", seq(snapshot.seq), "ok"],
            ],
            (h) =>
              h.div
                .class("op-actions")
                .children(
                  button(h, "same", "Retry identical key & bytes (total: 120)", action === "same"),
                  button(
                    h,
                    "changed",
                    "Retry same key, changed payload (total: 999)",
                    action === "changed",
                  ),
                ),
            response && "_tag" in response
              ? ["SubmitOrder", response._tag, "error"]
              : response && "position" in response
                ? ["CommandReceipt", seq(response.position.seq), "ok"]
                : ["SubmitOrder", "Lost reply", "warn"],
            response,
          )
        }
      }
    })
})

type Gate = Effect.Success<ReturnType<typeof startGate>>
type Reply = Effect.Success<ReturnType<Gate["call"]>>
const toggles = [
  ["redact", "redactIncident", "wired", "omitted"],
  ["delivery", "outbox delivery", '"engine"', "disabled"],
  ["stale", "expectedIncidentId", "stale", "current"],
  ["fixed", "VerifyOrder fix", "deployed", "off"],
] as const

const auditSteps = [
  { id: "authorize", label: "authorize" },
  { id: "authorizeRow", label: "authorizeRow" },
  { id: "engine", label: "Engine read / mutation" },
  { id: "redactIncident", label: "redactIncident" },
] as const

function auditStatus(
  id: (typeof auditSteps)[number]["id"],
  settings: Settings,
  reply?: Reply,
): readonly [string, Tone?, string?] {
  if (!reply) return ["…"]
  const { operation, trace } = reply
  const step = trace.find((row) => row.hook === id)
  if (step) {
    if (step.result === "AccessDenied") return ["AccessDenied", "error", step.detail]
    return [step.result === "Applied" ? "Applied & Schema-verified" : "Granted", "ok", step.detail]
  }
  const missing = operation === "incident" && !settings.redact
  const disabled = operation === "redriveOutbox" && !settings.delivery
  const refused = trace.some((row) => row.result === "AccessDenied")
  if (id === "authorizeRow" && !refused) {
    if (disabled) return ["Blocked (outbox delivery disabled)", "error"]
    if (operation === "redriveParked") return ["Skipped (no named rows)"]
  }
  if (id === "engine") {
    if (missing) return ["Blocked before engine (redactIncident omitted)", "error"]
    if (disabled || refused) return ["Blocked before engine", "error"]
    return ["Executed", "ok"]
  }
  if (id === "redactIncident") {
    if (missing) return ["Omitted: AccessDenied", "error"]
    if (operation === "listParked" && !settings.redact) return ["Skipped (omitted)"]
  }
  return ["Not required"]
}

function tier(
  h: UI,
  label: string,
  group: string,
  controls: readonly (View.Content<Frame | string> | undefined)[],
) {
  return h.div
    .class("op-area", "op-tier")
    .attrs({ role: "group", "aria-label": label })
    .children(h.div.class("op-tier-label").children(label), h.div.class(group).children(controls))
}

function gateView(settings: Settings, reply?: Reply): Draw {
  return (h) => {
    const response = reply?.response
    const row: unknown = Array.isArray(response) ? response[0] : response
    const incident = Schema.is(StatechartEngine.Incident)(row) ? row : undefined
    const error = response && "_tag" in response ? String(response._tag) : undefined
    const outcome = response && "outcome" in response ? String(response.outcome) : undefined
    const label =
      error ??
      outcome ??
      (reply?.operation === "redriveOutbox"
        ? "Accepted (void)"
        : Array.isArray(response)
          ? "Engine.Incident[]"
          : "Engine.Incident")
    const displayResponse =
      reply?.operation === "redriveOutbox" && !error
        ? {
            rpcReturn: "void",
            target: reply.outbox,
            rowIds: reply.outboxRowId ? [reply.outboxRowId] : [],
            effect: "Requeued eligible outbound row and woke target",
          }
        : Array.isArray(response)
          ? response.map(incidentForDisplay)
          : incident
            ? incidentForDisplay(incident)
            : response
    return h.div.children(
      h.div
        .class("op-area", "op-target")
        .children(
          reply?.outbox
            ? [
                h.strong(reply.outbox.chartName + " / " + reply.outbox.instanceId),
                "·",
                h.strong.attr("data-tone", "ok").children(reply.outboxStatus),
                h.span.class("op-separator").children("·"),
                h.span
                  .attr("data-tone", reply.exhausted ? "warn" : "ok")
                  .children(reply.exhausted ? "1 exhausted outbox row" : "Outbox redrive queued"),
              ]
            : [
                h.strong("Order / order-42"),
                reply && "·",
                reply && h.span(seq(reply.seq)),
                reply && "·",
                reply &&
                  h.strong
                    .attr("data-tone", reply.status === "Parked" ? "warn" : "ok")
                    .children(reply.status),
                reply?.incidentId && h.span.class("op-separator").children("·"),
                reply?.incidentId && h.code(breakIdentifier(h, reply.incidentId)),
              ],
        ),
      tier(h, "Role", "op-access", [
        h.div
          .class("op-roles")
          .children(roles.map((role) => button(h, role, role, role === settings.role))),
        incident &&
          h.div
            .class("op-evidence")
            .attr("role", "status")
            .children(
              h.code("cause: " + incident.cause.map(({ kind }) => kind).join(", ")),
              incident.duties.map((duty) =>
                h.code.key(duty.id).children("destination: ", h.strong(JSON.stringify(duty.destination))),
              ),
            ),
      ]),
      tier(
        h,
        "Policy & inputs",
        "op-toggles",
        toggles.map(([id, name, on, off]) => {
          const fault = id === "stale" ? settings[id] : id !== "fixed" && !settings[id]
          return h.button
            .key(id)
            .attrs({
              type: "button",
              role: "switch",
              "aria-label": name,
              "data-command": id,
              "data-tone": fault ? "warn" : undefined,
              "aria-checked": settings[id] ? "true" : "false",
            })
            .on("click", id)
            .children(h.span(breakIdentifier(h, name)), h.strong(settings[id] ? on : off))
        }),
      ),
      tier(
        h,
        "Call",
        "op-calls",
        operations.map((operation) =>
          button(h, operation, "StatechartOps/" + operation, reply?.operation === operation),
        ),
      ),
      h.div
        .class("op-pair")
        .attr("role", "status")
        .children(
          h.div.class("op-area").children(
            h.h4("Policy Audit Trail"),
            h.ol.children(
              auditSteps.map(({ id, label }) => {
                const [status, tone, detail] = auditStatus(id, settings, reply)
                return h.li
                  .key(id)
                  .children(
                    h.div.children(h.code(label), h.span.attr("data-tone", tone).children(status)),
                    detail && h.small(breakIdentifier(h, detail)),
                  )
              }),
            ),
          ),
          h.div
            .class("op-area", "op-output")
            .children(
              h.h4
                .attr("data-tone", error ? "error" : outcome === "StillParked" ? "warn" : "ok")
                .children(reply ? label : "Wire response"),
              displayResponse !== undefined && wire(h, displayResponse),
            ),
        ),
    )
  }
}

const openGate = Effect.gen(function* () {
  const gate = yield* startGate(indexedDB)
  let settings = defaults
  return (action: string) =>
    Effect.gen(function* () {
      const role = roles.find((name) => name === action)
      const toggle = toggles.find(([id]) => id === action)
      if (role) settings = { ...settings, role }
      if (toggle) settings = { ...settings, [toggle[0]]: !settings[toggle[0]] }
      const operation =
        operations.find((name) => name === action) ?? (action === "redact" ? "incident" : "listParked")
      return gateView(settings, yield* gate.call(operation, settings))
    })
})

export const triageConsole = panel(
  "triage",
  "Live Triage Console",
  "Compare five real Motive failure states side by side: a parked root fails client.snapshot with InstanceParked while ops.listParked returns its Engine.Incident; an exhausted emit leaves the state machine Running; an armed timer stays pending in durable storage with nextDeliverAt until the owning state exits (and is ineligible for redriveOutbox); incompatible manifests fail Migration.readsMessages; and retrying a keyed SubmitOrder returns the saved receipt for identical bytes or Conflict for changed bytes.",
  consoleView(
    "Parked root",
    "Fulfillment / order-42",
    [
      ["client.timeline", "…"],
      ["ops.listParked", "…"],
    ],
    probe,
    ["client.snapshot", "…"],
  ),
  openTriage,
)

export const policyGate = panel(
  "policy",
  "Operator Policy & Redaction Gate",
  "Running real OpsRpc.handlers against live StatechartOps drivers: a viewer can listParked but hits AccessDenied on mutations; omitting redactIncident blocks StatechartOps/incident with AccessDenied; omitting outbox delivery blocks redriveOutbox; a stale expectedIncidentId fails ParkIncidentConflict; and an authorized admin redrive with a deployed fix reaches ReplayCommitted.",
  gateView(defaults),
  openGate,
)
