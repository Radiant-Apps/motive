import { Effect, Option, Schema } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  Chain,
  correlation,
  exampleDefect,
  initialEvidenceChain,
  runEvidenceChain,
} from "./observability/evidenceChain.js"
import { styles } from "./observability/styles.js"

const hops = ["Decision", "Outbox", "Delivery", "Receiver"] as const
const Hop = Schema.Literals(hops)
const Model = Schema.Struct({
  chain: Schema.NullOr(Chain),
  hop: Hop,
  phase: Schema.Literals(["Preview", "Running", "Live", "Failed"]),
  restart: Schema.Boolean,
  dropFirstAck: Schema.Boolean,
})
const Outcome = Schema.Union([Chain, Schema.Literal("Failed")])
const Message = Schema.Union([Hop, Outcome, Schema.Literals(["Toggle", "Run", "Restart"])])
type UI = SiteView<typeof Message.Type>
type Content = View.Content<typeof Message.Type> | string | false
class Run extends Command.Service<Run>()("@radiantops/motive-site/EvidenceChain", {
  args: { dropFirstAck: Schema.Boolean },
  mode: "switch",
  success: Outcome,
}) {}

function coordinate({ owner, seq, actionIndex }: Chain["child"]["provenance"]) {
  return owner.chartName + "/" + owner.instanceId + " #" + seq + " · actionIndex " + actionIndex
}
function key(h: UI, value: string) {
  return h.code
    .class("ob-key")
    .attr("title", value)
    .children(value.slice(0, 8), h.wbr, value.slice(8, 16) + "…")
}

function detail(h: UI, chain: Chain, { hop, restart }: typeof Model.Type) {
  const { parent, child, timer, attempts, accepted, acceptedOnAttempt, duplicatesIgnored } = chain
  const first = attempts[0]!
  const { origin, provenance, event } = first
  const row = (name: string, ...content: Content[]) => h.div.children(h.dt(name), h.dd(...content))
  const panel = (question: string, limit: string, ...rows: Content[]) =>
    h.div
      .class("ob-detail")
      .attrs({ role: "status", "aria-atomic": "true" })
      .children(
        h.strong(question),
        h.dl(...rows),
        h.div.class("ob-limit").children(h.strong("Cannot prove"), h.span(limit)),
      )
  switch (hop) {
    case "Decision":
      return panel(
        "What did Authorize commit, and which work did it start?",
        "Whether the webhook arrived, even if the snapshot is terminal.",
        row(
          "Parent #" + parent.seq,
          parent.from + " → " + parent.to,
          h.code(parent.provenance._tag + " " + parent.provenance.admissionId),
        ),
        row(
          "Child birth #" + child.seq,
          "Receipt/" + child.id.slice(0, 14) + "…",
          h.code(child.provenance._tag + " · " + coordinate(child.provenance)),
        ),
        row(
          "Timer firing #" + timer.seq,
          "SlaTimer.Done · " + parent.to + " → " + timer.state,
          h.code(timer.provenance._tag + " · " + coordinate(timer.provenance)),
        ),
        row("Snapshot #" + timer.seq, timer.status + " · " + timer.state),
      )
    case "Outbox":
      return panel(
        "Which committed action requested the webhook?",
        "Whether the receiver already committed a write while the duty was open.",
        row("Duty coordinate", h.code(coordinate(provenance))),
        row("Destination", h.code("Emit · " + event._tag + " · " + event.orderId)),
        row(
          "Action origin",
          h.code(origin.phase + " · " + origin.statePath + " · microstep " + origin.microstep),
        ),
        row("idempotencyKey", key(h, first.idempotencyKey)),
        row(
          "Duty lifecycle",
          h.code(
            "pending → delivering",
            ...attempts.slice(1).map((a, i) => " (Attempt " + (i + 1) + " ack lost) → " + a.redelivery),
            " → delivered",
          ),
        ),
      )
    case "Delivery": {
      const fields = correlation(first, restart)
      return panel(
        "Which attempts reached the handler?",
        "How many writes the receiver committed. Spans can also be sampled out.",
        ...attempts.map((a, i) =>
          row(
            "Attempt " + (i + 1),
            h.span.class("ob-result").attr("data-lost", String(a.lost)).children(a.redelivery),
            a.lost
              ? "HTTP ack lost after receiver commit"
              : a.duplicate
                ? "200 OK · duplicate suppressed"
                : "200 OK · accepted",
            key(h, a.idempotencyKey),
          ),
        ),
        row(
          provenance._tag,
          restart && h.span.class("ob-result").children("Survived JSON"),
          h.code(coordinate(provenance)),
        ),
        row(
          "Provenance.correlationOf",
          Option.isSome(fields)
            ? h.code("Option.some(", h.wbr, JSON.stringify(fields.value).replaceAll(",", ", "), ")")
            : h.span.class("ob-result").attr("data-lost", "true").children("Dropped → Option.none()"),
        ),
        row(
          "Span names",
          h.code(
            "Statechart.execute (memory) · Statechart/Order/Apply (Cluster commands) · Statechart/Order/Due (Cluster timers) · Statechart.activity (Activities)",
          ),
        ),
        row(
          "Engine.Evidence",
          h.code(
            "Cause.die(" + JSON.stringify(exampleDefect) + ") → ",
            h.wbr,
            JSON.stringify(chain.redacted),
          ),
        ),
      )
    }
    case "Receiver":
      return panel(
        "How many webhooks did the receiver accept?",
        "Which state machine steps led here. Join the receiver’s record to the delivery by key.",
        row("Receiver key", key(h, first.idempotencyKey)),
        row("Webhooks accepted", accepted + " · Attempt " + acceptedOnAttempt),
        row("Duplicates suppressed", String(duplicatesIgnored)),
        row(
          "Result",
          "1 Authorize commit → " +
            attempts.length +
            (attempts.length === 1 ? " attempt" : " attempts") +
            " → " +
            accepted +
            " webhook",
        ),
      )
  }
}

const title = "Trace the webhook for Order/ord-42"
const Explorer = Component.provide(
  Html.component({
    name: "EvidenceChain",
    props: Schema.Struct({}),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({
      chain: null,
      hop: "Decision",
      phase: "Preview",
      restart: false,
      dropFirstAck: true,
    }),
    head: () => [HtmlHead.style(styles)],
    update($, message) {
      const model = $.model
      if (typeof message !== "string") return { ...model, chain: message, phase: "Live" }
      if (message === "Failed")
        return { ...model, phase: "Failed", dropFirstAck: model.chain?.attempts[0]!.lost ?? true }
      if (message === "Restart") return { ...model, hop: "Delivery", restart: !model.restart }
      if (message !== "Run" && message !== "Toggle") return { ...model, hop: message }
      const dropFirstAck = message === "Toggle" ? !model.dropFirstAck : model.dropFirstAck
      return $.set({ ...model, phase: "Running", dropFirstAck, restart: false }).run(
        Run.make({ dropFirstAck }),
      )
    },
    view(h, model) {
      const { hop, restart, dropFirstAck, phase } = model
      // A serialized preview would lose its WeakMap entry before the first click.
      const chain = model.chain ?? initialEvidenceChain()
      const first = chain.attempts[0]!
      const labels = [
        "#" + chain.parent.seq + " · " + chain.parent.to,
        first.lost ? "Retried · delivered" : "Delivered first try",
        chain.attempts.map((a) => a.redelivery).join(" + "),
        chain.accepted + " accepted · " + chain.duplicatesIgnored + " ignored",
      ]
      const state = {
        Preview: "Simulator preview",
        Running: "Running…",
        Live: "Live engine result",
        Failed: "Run failed. Showing previous result.",
      }[phase]
      return h.div
        .class("ob-chain")
        .attrs({ "data-explorable": "evidence-chain", role: "group", "aria-label": title })
        .children(
          h.div
            .class("ob-top")
            .children(
              h.h3("Order/ord-42"),
              h.span.class("ob-state").attrs({ role: "status", "data-phase": phase }).children(state),
            ),
          h.div
            .class("ob-caption")
            .children(
              "The example shortens the timer to 15 milliseconds and uses a local webhook receiver.",
            ),
          h.div.class("ob-controls").children(
            h.button
              .attrs({ type: "button", "aria-pressed": dropFirstAck ? "true" : "false" })
              .on("click", "Toggle")
              .children(
                h.span.attr("aria-hidden", "true").children(dropFirstAck ? "✓" : ""),
                "Drop 1st webhook ack",
              ),
            h.button
              .class("ob-run")
              .attrs({ type: "button", "data-phase": phase })
              .on("click", "Run")
              .children(phase === "Preview" ? "Run live engine" : "Re-run"),
            h.button
              .attrs({ type: "button", "aria-pressed": restart ? "true" : "false" })
              .on("click", "Restart")
              .children(
                h.span.attr("aria-hidden", "true").children(restart ? "✓" : ""),
                "Simulate restart (JSON round-trip)",
              ),
          ),
          h.div
            .class("ob-hops")
            .attrs({ role: "group", "aria-label": "Evidence by stage" })
            .children(
              hops.map((name, i) =>
                h.button
                  .key(name)
                  .attrs({ type: "button", "aria-pressed": hop === name ? "true" : "false" })
                  .on("click", name)
                  .children(
                    h.span.class("ob-step").children(String(i + 1)),
                    h.strong(name),
                    h.span.class("ob-summary").children(labels[i]!),
                  ),
              ),
            ),
          detail(h, chain, model),
        )
    },
  }),
  Run.toLayer((args) =>
    runEvidenceChain(args).pipe(Effect.catchCause(() => Effect.succeed("Failed" as const))),
  ),
)
export const explorables = {
  "evidence-chain": { title, render: (h, key) => Explorer(h, { key, props: {} }) },
} satisfies Record<string, Pick<Explorable, "title" | "render">>
