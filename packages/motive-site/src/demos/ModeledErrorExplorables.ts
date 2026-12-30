import { StatechartEngine } from "@radiantops/motive"
import { Cause, Deferred, Effect, Layer, Logger, Predicate, Schema, Stream } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  Listener,
  Outcome,
  openReview,
  triggerDefect,
  type ReviewReading,
  type SupervisionReading,
} from "./modeledError/runner.js"
import { styles } from "./modeledError/styles.js"

type UI = SiteView<string>
const Choice = Schema.Union([Outcome, Listener])
class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("ReviewSession")({
  choice: Choice,
}) {
  readonly cancel = Deferred.makeUnsafe<void>()
  review?: ReviewReading
  supervision?: SupervisionReading
  error?: string
}

class Boot extends Command.Service<Boot>()("motive-site/BootReview", {
  args: {},
  success: Schema.Literal("boot"),
}) {}
class Cancel extends Command.Service<Cancel>()("motive-site/CancelReview", {
  args: { session: Session },
  success: Schema.Literal("sent"),
}) {}
class Run extends Command.Service<Run>()("motive-site/RunReview", {
  args: { session: Session },
  stream: true,
  mode: "switch",
  success: Schema.String,
}) {}

const live = Run.toLayer(({ session }) => {
  const { choice } = session
  const run = Schema.is(Listener)(choice)
    ? Stream.fromEffect(triggerDefect(choice)).pipe(
        Stream.map((result) => {
          session.supervision = result
          return "updated"
        }),
      )
    : Stream.unwrap(
        openReview(choice).pipe(
          Effect.map(({ reading, cancel }) => {
            const initial = Stream.succeed(reading)
            if (!cancel) return initial
            // Keep this engine alive while the reader decides when to leave Checking.
            return Stream.concat(
              initial,
              Stream.fromEffect(
                Effect.andThen(Deferred.await(session.cancel), Effect.timeout(cancel, "5 seconds")),
              ),
            )
          }),
        ),
      ).pipe(
        Stream.map((result) => {
          session.review = result
          return "updated"
        }),
      )
  return run.pipe(
    Stream.provide(Layer.fresh(StatechartEngine.layerMemory)),
    Stream.provideService(Logger.CurrentLoggers, new Set()),
    Stream.catchCause((cause) => {
      session.error = Cause.pretty(cause)
      return Stream.succeed("updated")
    }),
  )
})

function button(h: UI, command: string, text: string, pressed?: boolean) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .on("click", command)
    .children(text)
}

function field(h: UI, name: string, value: string | number) {
  return h.div.class("me-field").children(h.span(name), h.code(breakLongIdentifier(h, String(value))))
}

function describe(value: unknown): string {
  if (Predicate.hasProperty(value, "_tag")) return String(value._tag)
  if (value instanceof Error) return value.name
  return String(value)
}

function reviewResult(h: UI, { attempts, state, failure, halted, timeline, activities }: ReviewReading) {
  const channel = failure
    ? "ReviewOrder.Error"
    : halted
      ? "ReviewOrder.Defect"
      : state === "Cancelled"
        ? "None (cancelled)"
        : "Pending"
  const reasons = failure?.cause.reasons ?? halted?.incident.cause.reasons
  const payload = failure?.error ?? halted?.defect
  return h.div
    .class("me-result")
    .attr("data-state", state)
    .children(
      h.div
        .class("me-summary")
        .children(
          field(h, "Attempts", attempts.length),
          field(h, "Channel fired", channel),
          field(h, "Landed state", state),
        ),
      h.div.class("me-strip").children(h.span("Runtime.CurrentAttempt"), h.code(attempts.join(" → "))),
      h.div
        .class("me-entries")
        .attrs({ role: "group", "aria-label": "client.timeline()" })
        .children(
          timeline.map(({ seq, event }) =>
            h.div.attr("data-event", event).children(h.span(String(seq)), h.code(event)),
          ),
        ),
      reasons &&
        h.div.class("me-payload").children(
          h.div.children(
            field(h, failure ? "event.error" : "event.defect (Cause.squash)", describe(payload)),
            failure && h.code(failure.error.code),
            payload instanceof Error && h.div.class("me-message").children(payload.message),
          ),
          field(
            h,
            failure ? "event.cause.reasons" : "event.incident.cause.reasons",
            "[" +
              reasons
                .map((r) => {
                  if (reasons.length === 1) return r._tag
                  if (Cause.isDieReason(r)) return "Die(" + describe(r.defect) + ")"
                  if (Cause.isFailReason(r)) return "Fail(" + describe(r.error) + ")"
                  return r._tag
                })
                .join(", ") +
              "]",
          ),
        ),
      halted &&
        h.div
          .class("me-incident")
          .children(
            field(h, "event.incident.origin", halted.incident.origin),
            field(h, "event.incident.incidentId", halted.incident.incidentId),
          ),
      !reasons &&
        h.div
          .class("me-strip")
          .children(
            field(h, "snapshot.activities.length", activities),
            state === "Checking"
              ? button(h, "cancel", "CancelReview()")
              : button(h, "restart", "Run again"),
          ),
    )
}

function supervisionResult(h: UI, run: SupervisionReading) {
  const parked = run.snapshot === "InstanceParked"
  const state = parked ? "Parked" : run.state
  const matched = parked
    ? "None (root parked)"
    : run.listener === "exact"
      ? "Checking · ReviewOrder.Defect"
      : "OrderReview · State.defect(OrderReview)"
  return h.div
    .class("me-result")
    .attr("data-state", state)
    .children(
      h.div
        .class("me-strip")
        .children(
          h.div
            .class("me-transition")
            .children(
              h.code(run.start.state + " (#" + run.start.seq + ")"),
              " → ",
              h.code(state + " (#" + run.seq + ")"),
            ),
          field(h, "Listener matched", matched),
        ),
      h.div
        .class("me-summary")
        .children(
          field(h, "Last committed state", run.state),
          field(h, "client.snapshot", run.snapshot),
          field(h, "snapshot.activities.length", parked ? "None (parked)" : run.activities),
        ),
      h.div
        .class("me-payload")
        .children(
          parked
            ? field(h, "InstanceParked.incidentId", run.incidentId)
            : field(h, "event.incident.origin", run.halted.incident.origin),
          field(
            h,
            'ops.listParked("OrderReview") · incident IDs',
            JSON.stringify(run.parked.map((item) => item.incidentId)),
          ),
        ),
    )
}

export const listenerRules = {
  exact:
    "on(ReviewOrder.Defect, Halted, ({ event }) => ({ incident: event.incident, defect: event.defect }))",
  scope:
    "on(State.defect(OrderReview), Halted, ({ event }) => ({ incident: event.incident, defect: event.defect }))",
  unhandled: "// no Defect or State.defect listener attached",
}
function controls(h: UI, { choice }: Session) {
  if (Schema.is(Listener)(choice))
    return [
      h.div
        .class("me-choices", "me-modes")
        .children(
          button(h, "exact", "Exact listener", choice === "exact"),
          button(h, "scope", "Scope listener", choice === "scope"),
          button(h, "unhandled", "No defect listener", choice === "unhandled"),
        ),
      h.div.class("me-rule").children(h.code(listenerRules[choice]), button(h, "trigger", "Run again")),
    ]
  const mixed = choice === "mixed" || choice === "reverse"
  return [
    h.div
      .class("me-choices")
      .children(
        button(h, "fail", "Effect.fail", choice === "fail"),
        button(h, "die", "Effect.die", choice === "die"),
        button(h, "mixed", "Mixed Fail + Die", mixed),
        button(h, "interrupt", "Effect.interrupt", choice === "interrupt"),
        button(h, "never", "Effect.never", choice === "never"),
      ),
    mixed &&
      h.div
        .class("me-order")
        .children(
          h.span("Cause.reasons"),
          button(h, "forward", "[Fail, Die]", choice === "mixed"),
          button(h, "reverse", "[Die, Fail]", choice === "reverse"),
        ),
  ]
}

function instrument(id: string, title: string, initial: "fail" | "exact", outcome: string): Explorable {
  const Panel = Component.provide(
    Html.component({
      name: "OrderReview-" + id,
      props: Schema.Struct({}),
      restore: false,
      message: Schema.String,
      model: Schema.Struct({ session: Session, busy: Schema.Boolean }),
    }).make({
      init: ($) => $.set({ session: new Session({ choice: initial }), busy: true }).run(Boot.make({})),
      head: () => (initial === "fail" ? [HtmlHead.style(styles)] : []),
      update: ($, action) => {
        const { session } = $.model
        if (action === "sent") return $.model
        if (action === "updated") return { session, busy: false }
        if (action === "cancel") {
          return $.set({ session, busy: true }).run(Cancel.make({ session }))
        }
        const choice = action === "forward" ? "mixed" : Schema.is(Choice)(action) ? action : session.choice
        const next = new Session({ choice })
        return $.set({ session: next, busy: true }).run(Run.make({ session: next }))
      },
      view(h, { session, busy }) {
        return h.div
          .class("me-lab")
          .attrs({
            "data-explorable": id,
            role: "group",
            "aria-label": title,
            "aria-busy": busy ? "true" : "false",
          })
          .children(
            h.div
              .class("me-head")
              .children(
                h.h3(title),
                h.code(initial === "fail" ? "ReviewBackoff · 2 × 20 ms" : "ReviewOrder · Effect.die"),
              ),
            controls(h, session),
            h.div
              .attrs({ role: "status", "aria-atomic": "true" })
              .children(
                session.review && reviewResult(h, session.review),
                session.supervision && supervisionResult(h, session.supervision),
                busy && h.div.class("me-wait").children("Running…"),
              ),
            session.error && h.div.attr("role", "alert").children(session.error),
          )
      },
    }),
    Layer.mergeAll(
      live,
      Cancel.toLayer(({ session }) =>
        Deferred.succeed(session.cancel, undefined).pipe(Effect.as("sent" as const)),
      ),
      Boot.toLayer(() => Effect.succeed("boot" as const)),
    ),
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const outcomesLab = instrument(
  "review-outcomes",
  "ReviewOrder across Effect outcomes",
  "fail",
  "3 attempts for Effect.fail vs 1 for Effect.die, mixed Fail + Die, Effect.interrupt, and CancelReview.",
)
export const listenersLab = instrument(
  "review-listeners",
  "Who handles the defect?",
  "exact",
  "Exact listener: Halted. Scope listener: Halted. No defect listener: InstanceParked.",
)
