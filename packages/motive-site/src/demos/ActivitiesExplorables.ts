import { Cause, Effect, Layer, Logger, Queue, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../components/CodeFrame.js"
import type { SiteView } from "../components/Html.js"
import { SiteRoute, type Explorable } from "../contracts.js"
import { ChargeCard } from "../lessons/charts/orderChart.js"
import { sources } from "../lessons/sources/activities.js"
import { captureInput, compareCompletion, compareKeys, coverage } from "./activities/experiments.js"
import {
  describe,
  Flight,
  outcomes,
  recordFlight,
  runLive,
  simulate,
  simulateStep,
  type Outcome,
} from "./activities/flight.js"
import { styles } from "./activities/styles.js"

type UI = SiteView<string>
type Piece = View.Content<string> | string | false | undefined

function button(h: UI, id: string, label: string, enabled = true, pressed?: boolean) {
  return h.button
    .key(id)
    .attrs({
      type: "button",
      "data-command": id,
      "data-label": pressed === undefined ? undefined : label,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", id)
    .children(
      pressed === undefined
        ? label
        : h.span.children(pressed && h.span.attr("aria-hidden", "true").children("✓"), label),
    )
}
const row = (h: UI, ...parts: Piece[]) => h.div.class("ai-row").children(...parts)
const actions = (h: UI, ...parts: Piece[]) => h.div.class("ai-actions").children(...parts)
const label = (h: UI, text: string) => h.span.class("ai-label").children(text)
function modes(h: UI, title: string, labels: readonly string[], active: string) {
  return h.div
    .class("ai-modes")
    .attrs({ role: "group", "aria-label": title })
    .children(labels.map((item) => button(h, item, item, true, item === active)))
}
function snippet(h: UI, code: string, focus = "", broken = false) {
  return h.pre.class("ai-snippet").children(
    h.code.class("ms-source").children(
      tokenizeTypeScript(code).map((line) => {
        const highlight =
          focus &&
          line
            .map(({ text }) => text)
            .join("")
            .includes(focus)
        return h.span.attr("data-mark", highlight ? (broken ? "error" : "focus") : undefined).children(
          line.map(({ text, kind }, index) => {
            const token = h.span.attr("data-token", kind)
            if (text === "(" && line[index - 1]?.text !== " ") return token.children(text, h.wbr)
            const split = text.indexOf("WithoutCancellation")
            return split > 0
              ? token.children(text.slice(0, split), h.wbr, text.slice(split))
              : token.children(text)
          }),
        )
      }),
    ),
  )
}
function panel(h: UI, id: string, title: string, ...content: Piece[]) {
  return h.div
    .class("ai-panel")
    .attrs({ role: "group", "aria-label": title, "data-explorable": id })
    .children(...content)
}

const states = ["Charged", "Declined", "Cancelled", "Failed"]

const refTone = (number: number) => (number % 2 ? "odd" : "even")
function reference(h: UI, number: number) {
  return h.strong
    .class("ai-ref")
    .attr("data-tone", refTone(number))
    .children("ref #" + number)
}

function route(h: UI, state: string, run: Flight["active"], input: unknown) {
  const node = (name: string, ...body: Piece[]) =>
    h.div
      .class("ai-node")
      .attr("data-current", state === name ? "" : undefined)
      .children(h.strong(name), ...body)
  const fields = run && Schema.decodeUnknownSync(ChargeCard.spec.input)(input)
  return h.div
    .class("ai-route")
    .children(
      node("Draft"),
      h.span.class("ai-lead").attr("aria-hidden", "true"),
      node(
        "Charging",
        h.div
          .class("ai-socket")
          .children(
            h.span("ChargeCard"),
            run && fields ? reference(h, run.number) : h.span("Not armed"),
            fields && h.code(fields.orderId + " · " + fields.cents + "¢"),
          ),
      ),
      h.div.class("ai-branches").children(states.map((name) => node(name))),
    )
}

function rail(h: UI, flight: Flight) {
  const current = flight.selected ?? flight.commits.length - 1
  return h.div.class("ai-rail").children(
    flight.commits.map(({ action, plan, snapshot }, index) => {
      const title = action.startsWith("ChargeCard.")
        ? action.slice(11)
        : plan.length
          ? plan.map((intent) => intent._tag).join(" + ")
          : "Draft"
      return h.button
        .key(String(snapshot.seq))
        .attrs({
          type: "button",
          "data-commit": String(snapshot.seq),
          "aria-current": index === current ? "step" : undefined,
          "aria-label": "Commit " + snapshot.seq + " · " + action,
        })
        .on("click", "commit-" + index)
        .children(h.strong("#" + snapshot.seq), title)
    }),
  )
}

function lineOfCode(h: UI, action: string) {
  const needle =
    action === "SubmitOrder"
      ? "invoke(ChargeCard"
      : action === "RetryCharge"
        ? "on(RetryCharge"
        : action === "Cancel"
          ? "on(Cancel,"
          : action === "Initial"
            ? "export const ChargeCard"
            : "on(" + action
  const lines = sources.orderChart.split("\n")
  const index = lines.findIndex((line) => line.includes(needle))
  const indent = lines[index]!.search(/\S/u)
  // The declaration or rule ends at its own indentation, even when its
  // producer contains a multiline call.
  const end = lines.findIndex(
    (line, i) => i >= index && line.search(/\S/u) === indent && /\),?$/u.test(line),
  )
  const code = lines
    .slice(index, end + 1)
    .map((line) => line.slice(indent))
    .join("\n")
  return snippet(h, code, needle)
}
function track(h: UI, work: NonNullable<Flight["active"]>, cut: boolean) {
  return h.div
    .class("ai-meter")
    .attr("data-tone", refTone(work.number))
    .children(
      reference(h, work.number),
      h.div
        .class("ai-track")
        .attr("data-cut", cut ? "" : undefined)
        .style({ "--progress": work.progress + "%" })
        .children(h.span(), cut && h.b.attr("aria-hidden", "true").children("╱")),
    )
}

function flightPanel(h: UI, flight: Flight) {
  const { shown, retired, stale, selected, busy } = flight
  const pinned = selected !== undefined
  const active = shown?.work
  const snapshot = shown?.snapshot
  const state = snapshot?.configuration.at(-1) ?? "Draft"
  const action = shown?.action ?? "Initial"
  const previous = selected === undefined ? flight.commits.at(-2) : flight.commits[selected - 1]
  const work = active ?? previous?.work
  const canSend = !!flight.send && !busy && !pinned
  const canStart = state === "Draft" || state === "Cancelled"
  const stopped = action === "Cancel"
  const seq = snapshot?.seq ?? 1
  const marker = active ? "ref #" + active.number : "Closed"
  const shownKey = work?.key
  return panel(
    h,
    "flight",
    "Payment flight recorder",
    row(
      h,
      h.strong("Payment flight recorder"),
      h.a
        .attr("href", SiteRoute.Playground.href({ search: { example: "review-01" } }))
        .children("Open in Playground →"),
      actions(
        h,
        !pinned &&
          canStart &&
          button(h, "submit", state === "Draft" ? "Submit order ($49)" : "Submit again ($49)", canSend),
        !pinned && !!active && button(h, "cancel", "Cancel", canSend),
        !pinned && !!active && button(h, "retry", "Retry", canSend),
        pinned && button(h, "return", "Return to live"),
        button(h, "reset", "Reset"),
      ),
    ),
    h.div
      .class("ai-inset")
      .children(
        row(
          h,
          label(h, "State machine"),
          h.strong(pinned ? "Inspecting #" + seq : "Commit #" + seq + (seq === 1 ? " · Initial" : "")),
        ),
        route(h, state, active, snapshot?.activities[0]?.input),
        flight.commits.length > 1 && rail(h, flight),
      ),
    h.div.class("ai-seam").children(
      label(h, "Commit gate"),
      h.strong
        .class("ai-gate")
        .key("gate-" + seq)
        .attr("data-tone", active && refTone(active.number))
        .children(marker),
      !pinned && stale
        ? h.span
            .class("ai-rebound")
            .key("bounce-" + flight.deliveries)
            .children("↑ Done")
        : action !== "Initial" &&
            h.span
              .class("ai-packet")
              .attr("data-direction", action.startsWith("ChargeCard.") ? "up" : "down")
              .key("packet-" + seq)
              .children(
                action.startsWith("ChargeCard.")
                  ? "↑ " + action.slice(11)
                  : stopped
                    ? "↓ Stop"
                    : action === "RetryCharge"
                      ? "↓ Stop + Start"
                      : "↓ Start",
              ),
      !pinned &&
        stale &&
        h.strong
          .class("ai-stale")
          .attr("role", "status")
          .children("Stale · " + stale),
    ),
    h.div.class("ai-inset").children(
      row(
        h,
        label(h, pinned ? "Recorded invocation" : "Live Effect · simulated gateway"),
        h.span
          .class("ai-socket-state")
          .key("socket-" + seq)
          .attr("data-released", !active && work && !pinned ? "" : undefined)
          .attr("data-open", active ? "" : undefined)
          .children(
            active
              ? pinned
                ? "Started after commit"
                : "Socket open"
              : work
                ? "Finalizer released socket"
                : "Socket closed",
          ),
      ),
      !pinned && work && track(h, work, stopped),
      shownKey && h.div.class("ai-key").children(h.span("idempotencyKey"), h.code(shownKey)),
      !pinned &&
        retired &&
        h.div
          .class("ai-ghost")
          .attr("data-settled", state === "Charged" || state === "Declined" ? "" : undefined)
          .children(
            !stopped && track(h, retired, true),
            row(h, h.span("Charge interrupted"), button(h, "late", "Deliver late reply", canSend)),
            h.small("Simulator · send the old receipt to a copy of commit #" + seq + "."),
          ),
      !pinned &&
        !!active &&
        row(h, label(h, "Gateway reply"), modes(h, "Gateway reply", outcomes, flight.choice)),
      !pinned &&
        !!active &&
        actions(
          h,
          button(h, "pause", flight.paused ? "Resume" : "Pause"),
          button(h, "finish", "Reply now", canSend),
        ),
      h.div
        .class("ai-status")
        .attr("role", "status")
        .children(
          flight.problem
            ? "Couldn’t run the order. Reset to try again."
            : pinned
              ? "Inspecting " + state + ". Return to live to continue."
              : stale
                ? "Commit #" +
                  seq +
                  " stays in " +
                  state +
                  ". " +
                  (stale === "NotArmed"
                    ? stopped
                      ? "Submit again, then deliver the same late reply."
                      : "No charge is running."
                    : "The gate expects " + marker + ".")
                : state === "Draft"
                  ? "Submit the order, then cancel it before the reply arrives."
                  : active
                    ? "Try Cancel or Retry while the payment is in flight."
                    : stopped
                      ? "Cancellation sent no outcome. Try delivering the old receipt."
                      : describe(snapshot!),
        ),
    ),
    h.div
      .class("ai-code")
      .attr("data-initial", seq === 1 ? "" : undefined)
      .children(
        seq === 1
          ? h.details.children(h.summary("ChargeCard in orderChart.ts"), lineOfCode(h, action))
          : [
              row(h, label(h, "Commit #" + seq + " · " + action), h.code("orderChart.ts")),
              lineOfCode(h, action),
            ],
        active &&
          h.details.children(
            h.summary("Handler in chargeGateway.ts"),
            snippet(
              h,
              sources.chargeGateway.slice(sources.chargeGateway.indexOf("export const OrderLive")),
              "OrderChart.toLayer",
            ),
          ),
        h.details.children(
          h.summary("Snapshot and plan"),
          shown &&
            h.pre
              .class("ai-json")
              .children(JSON.stringify({ snapshot: shown.encoded, plan: shown.plan }, null, 2)),
          shown?.replay &&
            h.small(
              "The snapshot is live. The simulator reconstructs this outcome’s plan from the preceding commit.",
            ),
        ),
      ),
  )
}

class Attach extends Command.Service<Attach>()("Order/Attach", { args: {}, success: Schema.String }) {}
class Watch extends Command.Service<Watch>()("Order/Watch", {
  args: { flight: Flight },
  success: Schema.String,
  mode: "switch",
  stream: true,
}) {}
const watch = Watch.toLayer(({ flight }) =>
  Stream.callback<string>((queue) => {
    const draw = () => {
      Queue.offerUnsafe(queue, "paint")
    }
    return recordFlight(flight, draw).pipe(
      Effect.provide(Logger.layer([])),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (Cause.hasInterrupts(cause)) return
          flight.problem = true
          draw()
        }),
      ),
      Effect.forkScoped,
    )
  }),
)

const Recorder = Component.provide(
  Html.component({
    name: "PaymentFlight",
    props: Schema.Struct({}),
    model: Schema.Struct({ flight: Flight, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: ($) => $.set({ flight: new Flight(), revision: 0 }).run(Attach.make({})),
    update: ($, id) => {
      const flight = id === "reset" ? new Flight() : $.model.flight
      const next = { flight, revision: $.model.revision + 1 }
      if (id === "reset" || id === "mount") return $.set(next).run(Watch.make({ flight }))
      if (id === "paint") return next
      if (id.startsWith("commit-")) {
        const index = Number(id.slice(7))
        flight.selected = index === flight.commits.length - 1 ? undefined : index
      } else if (id === "return") flight.selected = undefined
      else if (id === "pause") flight.paused = !flight.paused
      else {
        const choice = outcomes.find((item) => id === item)
        if (choice) flight.choice = choice
        else if (!flight.busy && flight.send) {
          flight.busy = true
          flight.send(id)
        }
      }
      return next
    },
    head: () => [HtmlHead.style(styles)],
    view: (h, { flight }) => flightPanel(h, flight),
  }),
  Layer.merge(
    watch,
    Attach.toLayer(() => Effect.succeed("mount")),
  ),
)

export const recorder: Explorable = {
  _tag: "Explorable",
  title: "Payment flight recorder",
  outcome:
    "Cancel interrupts ChargeCard and releases the local socket. The simulator rejects a late receipt as Stale · NotArmed after cancellation or Stale · Superseded after re-entry. Neither reply advances the commit number.",
  render: (h, key) => Recorder(h, { key, props: {} }),
}

const cartridges = ["Simulator", "Live gateway", "Recovery"] as const
class Cartridge extends Schema.Class<Cartridge, { readonly brand: unique symbol }>("OrderCartridge")({}) {
  mode: (typeof cartridges)[number] = cartridges[0]
  choice: Outcome = "Approve"
  branch = simulate()
  result = ""
  include = false
  trial: "restart" | "attempt" | undefined
}
class RunGateway extends Command.Service<RunGateway>()("Order/Run", {
  args: { choice: Schema.Literals(outcomes), generation: Schema.Int },
  mode: "switch",
  success: Schema.String,
}) {}
const makeGateway = RunGateway.toLayer(({ choice, generation }) =>
  runLive(choice).pipe(
    Effect.provide(Logger.layer([])),
    Effect.matchCause({
      onSuccess: (text) => text,
      onFailure: () => "Couldn’t run the gateway. Try again.",
    }),
    Effect.map((text) => generation + ":" + text),
  ),
)

function pluggedIn(h: UI, card: Cartridge) {
  if (card.mode === "Simulator") {
    const { snapshot, trace } = card.branch
    const active = snapshot.activities.length > 0
    const last = trace.at(-1)?.op
    const preview =
      last === "reject"
        ? `run.reject(ChargeCard,
  Cause.fail(CardDeclined.make({
    reason: "insufficient funds",
  })),
)`
        : last === "resolve"
          ? `run.resolve(ChargeCard, {
  receiptId: "rcpt-9",
})`
          : !last
            ? `const snapshot = run.snapshot
run = Effect.runSync(
  Simulator.fromSnapshot(OrderChart, snapshot),
)`
            : `let run = Result.getOrThrow(
  start.send(order),
)`
    return [
      snippet(h, preview),
      actions(
        h,
        button(h, "resolve", "Resolve", active),
        button(h, "reject", "Reject", active),
        button(h, "crash", "Simulate crash", active),
        button(h, "again", "Reset"),
      ),
      h.div
        .class("ai-status")
        .attr("role", "status")
        .children(
          "Commit #" +
            snapshot.seq +
            " · " +
            describe(snapshot) +
            (!last ? " · Resumed from the snapshot with the same input." : ""),
        ),
    ]
  }
  if (card.mode === "Live gateway") {
    const reply = [
      'Effect.succeed({\n  receiptId: "rcpt-9",\n})',
      'Effect.fail(\n  CardDeclined.make({\n    reason: "insufficient funds",\n  }),\n)',
      'Effect.die(\n  new Error("Gateway unavailable"),\n)',
      "Effect.interrupt",
    ][outcomes.indexOf(card.choice)]!
    return [
      modes(h, "Effect exit", outcomes, card.choice),
      snippet(
        h,
        `const PaymentGatewayLive =
  Layer.succeed(PaymentGateway, {
    charge: () =>
      ${reply.replaceAll("\n", "\n      ")},
  })
OrderLive.pipe(
  Layer.provide(PaymentGatewayLive)
)`,
        "charge:",
      ),
      row(
        h,
        button(h, "run", "Run handler"),
        h.div
          .class("ai-status")
          .attr("role", "status")
          .children(card.result || "Ready to charge $49."),
      ),
    ]
  }
  const trial = card.trial
  const result = trial && compareKeys(card.include, trial === "attempt")
  return [
    trial === "attempt"
      ? h.div(
          "This trial isolates ",
          h.code("Charging"),
          " and adds ",
          h.code(".retry(ChargeRetry)"),
          " to ",
          h.code("invoke(ChargeCard, …)"),
          ".",
        )
      : h.div(
          "A restart resumes the same attempt. A retry policy can give the same invocation a second attempt.",
        ),
    h.label
      .class("ai-check")
      .children(
        h.input
          .attrs({ type: "checkbox", "data-command": "include" })
          .checked(card.include)
          .on("change", "include"),
        h.code("includeAttempt: " + card.include),
      ),
    actions(
      h,
      button(h, "restart", "Simulate crash and resume"),
      button(h, "attempt", "Retry after failure"),
    ),
    result &&
      h.div
        .class("ai-ledger")
        .attr("data-same", String(result.distinct === 1))
        .children(
          result.keys.map((key, index) =>
            h.div.children(
              label(h, index === 0 ? "Attempt 1" : trial === "attempt" ? "Attempt 2" : "Attempt 1 resumed"),
              h.code(key),
            ),
          ),
        ),
    h.div
      .class("ai-status")
      .attr("role", "status")
      .children(result ? result.summary : "Compare the keys sent on two gateway calls."),
  ]
}

const Layers = Component.provide(
  Html.component({
    name: "PaymentLayers",
    props: Schema.Struct({}),
    model: Schema.Struct({ card: Cartridge, generation: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ card: new Cartridge(), generation: 0 }),
    update: ($, id) => {
      const { card, generation } = $.model
      const next = { card, generation: generation + 1 }
      const mode = cartridges.find((value) => id === value)
      const choice = outcomes.find((value) => id === value)
      if (mode) {
        card.mode = mode
        if (card.result === "Charging…") card.result = ""
      } else if (choice) {
        card.choice = choice
        card.result = ""
      } else if (id === "run") {
        card.result = "Charging…"
        return $.set(next).run(RunGateway.make({ choice: card.choice, generation: next.generation }))
      } else if (id === "include") card.include = !card.include
      else if (id === "attempt" || id === "restart") card.trial = id
      else if (id === "again") card.branch = simulate()
      else if (id === "resolve" || id === "reject" || id === "crash")
        card.branch = simulateStep(card.branch, id)
      else if (id.startsWith(generation + ":")) card.result = id.slice(id.indexOf(":") + 1)
      return next
    },
    view(h, { card }) {
      const live = card.mode === "Live gateway"
      return panel(
        h,
        "layers",
        "Swap the Layer",
        row(h, h.strong("Run the same payment"), modes(h, "Runtime", cartridges, card.mode)),
        h.div.class("ai-plug").children(
          h.div.class("ai-machine").children(
            label(
              h,
              card.mode === "Recovery" && card.trial === "attempt" ? "Retry experiment" : "State machine",
            ),
            h.strong("OrderChart"),
            h.code("ChargeCard"),
            h.small("orderId, cents → receiptId or CardDeclined"),
            h.span
              .class("ai-pin")
              .attr("data-live", String(live))
              .children(
                live
                  ? "PaymentGatewayLive attached"
                  : card.mode === "Simulator"
                    ? "No handler required"
                    : "Simulated recovery",
              ),
          ),
          h.div
            .class("ai-cartridge")
            .key(card.mode)
            .children(
              label(
                h,
                live
                  ? "Memory engine · simulated gateway"
                  : card.mode === "Simulator"
                    ? "Simulator · manual replies"
                    : "idempotencyKey · simulated ledger",
              ),
              ...pluggedIn(h, card),
            ),
        ),
      )
    },
  }),
  makeGateway,
)

export const layers: Explorable = {
  _tag: "Explorable",
  title: "Swap the Layer",
  outcome:
    "The simulator takes manual replies. The memory engine runs PaymentGateway through a Layer. A simulated restart reuses the same idempotency key. Only a new retry attempt with includeAttempt enabled gets a distinct key.",
  render: (h, key) => Layers(h, { key, props: {} }),
}

const cases = ["Missing Error", "Guarded Done", "Re-entry", "Input"] as const
function connector(h: UI, guarded: boolean, fixed: boolean) {
  const wire = guarded ? "M0 33H16Q24 33 24 41V44Q24 52 35 52H" : "M0 33H"
  return h.div
    .class("ai-wires")
    .attr("data-fixed", String(fixed))
    .children(
      h.code(guarded ? "Done" : "Error"),
      h.svg
        .attrs({ viewBox: "0 -4 64 74", "aria-hidden": "true" })
        .children(
          guarded && h.path.attrs({ d: "M0 33H16Q24 33 24 25V22Q24 14 35 14H64", class: "ai-valid" }),
          h.path.attrs({ d: wire + (fixed ? "64" : "40q8 0 8 7") }),
          !fixed && h.circle.attrs({ cx: "48", cy: guarded ? "62" : "43", r: "3" }),
        ),
      h.div.children(
        guarded && h.code("Charged"),
        h.code(fixed ? (guarded ? "CheckReceipt" : "Declined") : guarded ? "No fallback" : "No listener"),
      ),
    )
}

function mistake(h: UI, guarded: boolean, fixed: boolean) {
  const result = coverage(guarded, fixed)
  const code = guarded
    ? fixed
      ? `on(ChargeCard.Done, ({ match }) =>
  match
    .when(
      ({ event }) =>
        event.value.receiptId
          .length > 0,
      (then) => then(Charged),
    )
    .orElse((then) =>
      then(CheckReceipt),
    ),
)`
      : `on(ChargeCard.Done, Charged)
  .when(({ event }) =>
    event.value.receiptId
      .length > 0,
  )`
    : "invoke(ChargeCard, payment),\non(ChargeCard.Done, Charged)," +
      (fixed ? "\non(ChargeCard.Error, Declined)," : "")
  return h.div.class("ai-inset").children(
    row(
      h,
      h.strong(guarded ? "What if the receipt ID is empty?" : "What if the card is declined?"),
      modes(h, "Declaration", ["Broken", "Fixed"], fixed ? "Fixed" : "Broken"),
    ),
    h.div
      .class("ai-split")
      .children(
        snippet(
          h,
          code,
          guarded ? (fixed ? ".orElse" : ".when") : fixed ? "ChargeCard.Error" : "invoke",
          !fixed,
        ),
        connector(h, guarded, fixed),
      ),
    h.div
      .class("ai-status")
      .attr("role", "status")
      .attr("data-valid", String(fixed))
      .children(
        fixed
          ? "The state machine assembled. " +
              (guarded ? "An empty receipt ID" : "A decline") +
              " took the simulator to " +
              result +
              "."
          : result +
              " · " +
              (guarded ? "The guard can refuse Done." : "Charging has no rule for ChargeCard.Error."),
      ),
  )
}

const Bench = Html.component({
  name: "PaymentBench",
  props: Schema.Struct({}),
  model: Schema.Struct({
    tab: Schema.Literals(cases),
    fixed: Schema.Boolean,
    changed: Schema.Boolean,
    crashed: Schema.Boolean,
  }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ tab: cases[0], fixed: false, changed: false, crashed: false }),
  update: ({ model }, id) => {
    const tab = cases.find((value) => value === id)
    if (tab || id === "reset")
      return { tab: tab ?? model.tab, fixed: false, changed: false, crashed: false }
    if (id === "restart") return { ...model, crashed: true }
    if (id === "resolve" || id === "update") return { ...model, changed: true }
    return { ...model, fixed: id === "Fixed" }
  },
  view(h, { tab, fixed, changed, crashed }) {
    const content = () => {
      if (tab === "Re-entry")
        return h.div.class("ai-inset").children(
          row(
            h,
            h.strong("What stays in Charging?"),
            actions(h, button(h, "resolve", "Resolve", !changed), button(h, "reset", "Reset")),
          ),
          h.div
            .class("ai-pair")
            .children(
              compareCompletion(changed).map(({ count, ref }, index) =>
                h.div
                  .class("ai-tile")
                  .children(
                    snippet(
                      h,
                      index ? "on(ChargeCard.Done, Charging)\n  .reenter()" : "on(ChargeCard.Done)",
                    ),
                    h.strong("Charging"),
                    ref ? reference(h, ref) : h.span.class("ai-badge").children("Empty"),
                    h.div(count + (count === 1 ? " running Activity" : " running Activities")),
                    !!index &&
                      changed &&
                      h.svg
                        .class("ai-loop")
                        .attrs({ viewBox: "0 0 58 34", "aria-hidden": "true" })
                        .children(
                          h.path.attr("d", "M2 10H39Q52 10 52 21T39 32H16Q5 32 5 21M10 4 2 10l8 6"),
                        ),
                  ),
              ),
            ),
          h.div
            .class("ai-status")
            .attr("role", "status")
            .children(
              changed
                ? "Only re-entry starts a fresh charge. Both state machines stay in Charging."
                : "Resolve the same receipt in both simulators.",
            ),
        )
      if (tab === "Input") {
        const data = captureInput(changed, crashed)
        return h.div.class("ai-inset").children(
          row(
            h,
            h.strong("Which amount did the handler get?"),
            actions(
              h,
              button(h, "update", "Update to 9900¢", !changed),
              button(h, "restart", "Simulate restart", changed && !crashed),
              button(h, "reset", "Reset"),
            ),
          ),
          snippet(
            h,
            `on(Update).update(
  Charging,
  ({ event }) => ({
    cents: event.cents,
  }),
)`,
          ),
          h.div
            .class("ai-pair")
            .children(
              h.div.class("ai-tile").children(label(h, "Charging.cents"), h.strong(String(data.cents))),
              h.div
                .class("ai-tile")
                .children(label(h, "ChargeCard input.cents"), h.strong(String(data.input))),
            ),
          h.div
            .class("ai-status")
            .attr("role", "status")
            .children(
              crashed
                ? "The simulator resumed with the original input."
                : changed
                  ? "The state changed. The running charge still has 4900¢."
                  : "The Activity captured 4900¢ on entry.",
            ),
        )
      }
      return mistake(h, tab === "Guarded Done", fixed)
    }
    return panel(
      h,
      "contract",
      "Break the contract",
      row(h, h.strong("Break the contract"), modes(h, "Example", cases, tab)),
      content(),
    )
  },
})

export const contract: Explorable = {
  _tag: "Explorable",
  title: "Break the contract",
  outcome:
    "A missing Error listener or a guarded Done listener without a fallback fails assembly with WorkOutcomeNeedsHandler. A targetless completion clears the Activity. Re-entry starts a new one. A later update leaves the captured input unchanged.",
  render: (h, key) => Bench(h, { key, props: {} }),
}
