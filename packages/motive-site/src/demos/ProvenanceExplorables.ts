import { Effect, Option, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { Bench, inspect, Rows, runBench, runChain } from "./observability/captureTrace.js"
import { styles } from "./observability/tracingStyles.js"

const Phase = Schema.Literals(["Running", "Live", "Failed"])
const ChainResult = Schema.Union([Rows, Schema.Literal("Failed")])
class Trace extends Command.Service<Trace>()("@radiantops/motive-site/TraceCapture", {
  args: {},
  success: ChainResult,
  mode: "switch",
}) {}
const ChainMessage = Schema.Union([
  ChainResult,
  Schema.Int,
  Schema.Literals(["Run", "Reset", "Offset", "Restart"]),
])
const chainTitle = "Trace the hold on Capture/42"
const triggers: Record<string, string> = { Outcome: "CheckRisk.Done", Timer: "Hold.Done" }
function command<M>(h: SiteView<M>, message: M, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .attrs({
      type: "button",
      "data-command": String(message),
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", message)
    .children(label)
}
function hops<M>(h: SiteView<M>, steps: readonly string[]) {
  return h.code
    .class("pt-hops")
    .children(
      steps.map((step, index) =>
        h.span.children(index > 0 && h.span.class("pt-arrow").children(" → "), step),
      ),
    )
}
const Chain = Component.provide(
  Html.component({
    name: "CaptureTrace",
    props: Schema.Struct({}),
    restore: false,
    model: Schema.Struct({
      phase: Phase,
      rows: Rows,
      seq: Schema.Int,
      skew: Schema.Boolean,
      restart: Schema.Boolean,
    }),
    message: ChainMessage,
  }).make({
    init: ($) =>
      $.set({ phase: "Running", rows: [], seq: 4, skew: false, restart: false }).run(Trace.make({})),
    head: () => [HtmlHead.style(styles)],
    update($, message) {
      const m = $.model
      if (typeof message === "number") return { ...m, seq: message }
      if (typeof message !== "string")
        return { ...m, rows: message, phase: "Live", seq: message.at(-1)!.seq }
      switch (message) {
        case "Run":
          return $.set({ ...m, phase: "Running" }).run(Trace.make({}))
        case "Failed":
          return { ...m, phase: "Failed" }
        case "Offset":
          return { ...m, skew: !m.skew }
        case "Restart":
          return { ...m, restart: !m.restart }
        case "Reset":
          return { ...m, seq: 4, skew: false, restart: false }
      }
    },
    view(h, { phase, rows, seq, restart, skew }) {
      const selected = rows.length ? inspect(rows, seq, restart) : undefined
      const cause = selected?.row.provenance
      const links = selected?.chain ?? []
      const context = selected?.correlation
      const live = phase === "Live"
      return h.div
        .class("pt-lab")
        .attrs({
          role: "group",
          "aria-label": chainTitle,
          "data-explorable": "capture-trace",
          "data-phase": phase,
        })
        .children(
          h.div
            .class("pt-head")
            .children(
              h.h3(chainTitle),
              h.span
                .attr("role", "status")
                .children(
                  phase === "Failed"
                    ? "Run failed. Try again."
                    : [skew && "Clock +15s", restart && "Context dropped"].filter(Boolean).join(" · "),
                ),
            ),
          h.div
            .class("pt-note")
            .children(
              "Pick a commit from the memory engine. Hold runs for 20 ms. Only worker log times shift.",
            ),
          h.div.class("pt-tools").children(
            h.div
              .class("pt-actions")
              .children(
                command(h, "Run", phase === "Running" ? "Running…" : "Run", undefined, phase === "Running"),
                command(h, "Reset", "Reset", undefined, !live),
              ),
            h.div
              .class("pt-faults")
              .attrs({ role: "group", "aria-label": "Simulated faults" })
              .children(
                command(h, "Offset", "Offset log clock (+15s)", skew, !live),
                command(h, "Restart", "Drop process context", restart, !live),
              ),
          ),
          h.div.class("pt-grid").children(
            h.div.class("pt-steps").children(
              h.div.class("pt-line").children(h.strong("Commit"), h.span("Log time · UTC")),
              ["Start", "Reserve", "CheckRisk.Done", "Hold.Done"].map((name, i) => {
                const row = rows[i]
                const offset = skew && row?.provenance._tag === "CommittedIntent"
                const time = row
                  ? new Date(row.occurredAt + (offset ? 15000 : 0)).toISOString().slice(11, 23)
                  : "··:··:··.···"
                const linked = links.some((link) => link.kind === "Step" && link.row.seq === row?.seq)
                return h.button
                  .key(name)
                  .attrs({
                    type: "button",
                    "data-command": String(i + 1),
                    "aria-pressed": row?.seq === seq ? "true" : "false",
                    "data-linked": String(linked),
                  })
                  .disabled(!live)
                  .on("click", row?.seq ?? i + 1)
                  .children(
                    h.span.class("pt-marker").children(row ? "#" + row.seq : String(i + 1)),
                    h.span.children(
                      h.strong(row ? (triggers[row.event._tag] ?? row.event._tag) : name),
                      h.span(row?.state.at(-1) ?? "Awaiting run"),
                      linked &&
                        row?.provenance._tag === "ExternalAdmission" &&
                        h.span.class("pt-role").children(" · Root"),
                      linked &&
                        row?.seq !== seq &&
                        row?.provenance._tag === "CommittedIntent" &&
                        h.span.class("pt-role").children(" · Ancestor"),
                    ),
                    h.span
                      .class("pt-stamp")
                      .attr("data-offset", String(offset))
                      .children(h.code(time), offset && h.strong("+15s")),
                  )
              }),
            ),
            h.div
              .class("pt-detail")
              .attrs({ role: "status", "aria-atomic": "true" })
              .children(
                h.div.children(
                  h.strong("Durable provenance"),
                  h.code(cause?._tag ?? "Select a commit after running"),
                  h.code(
                    cause
                      ? cause._tag === "ExternalAdmission"
                        ? "admissionId " + cause.admissionId
                        : cause.owner.chartName +
                          "/" +
                          cause.owner.instanceId +
                          " #" +
                          cause.seq +
                          " · actionIndex " +
                          cause.actionIndex
                      : "",
                  ),
                ),
                h.div.children(
                  h.strong("Causal chain"),
                  selected
                    ? hops(h, [
                        "#" + selected.row.seq,
                        ...links.map((link) => {
                          if (link.kind === "PrunedAncestor") return link.kind
                          const p = link.row.provenance
                          return p._tag === "ExternalAdmission"
                            ? p._tag
                            : "#" + p.seq + " · actionIndex " + p.actionIndex
                        }),
                      ])
                    : h.code("Run to see the chain."),
                  skew && h.span.class("pt-skew").children("Clock skewed +15s · chain intact"),
                ),
                h.div.children(
                  h.strong("Process-local correlation"),
                  h.code(
                    context
                      ? Option.isSome(context)
                        ? "Option.some(" + JSON.stringify(context.value).replaceAll(",", ", ") + ")"
                        : "Option.none()"
                      : "Provenance.correlationOf",
                  ),
                  h.span
                    .class("pt-check")
                    .children(
                      selected ? (restart ? "JSON copy · chain intact" : "In process · chain intact") : "",
                    ),
                ),
              ),
          ),
        )
    },
  }),
  Trace.toLayer(() =>
    runChain.pipe(
      Effect.timeout("5 seconds"),
      Effect.catchCause(() => Effect.succeed("Failed" as const)),
    ),
  ),
)

const BenchResult = Schema.Union([Bench, Schema.Literal("Failed")])
class Collect extends Command.Service<Collect>()("@radiantops/motive-site/CaptureBench", {
  args: { safe: Schema.Boolean },
  success: BenchResult,
  mode: "switch",
}) {}
function incidentJson<M>(h: SiteView<M>, json: string) {
  return h.code.children(
    json
      .split(/("[a-f0-9]{64}")/u)
      .map((part, i) => (i % 2 ? h.span.class("pt-digest").children(part) : part)),
  )
}
const benchTitle = "Compare spans, evidence, and the original error"
const Redaction = Component.provide(
  Html.component({
    name: "CaptureBench",
    props: Schema.Struct({}),
    restore: false,
    model: Schema.Struct({
      phase: Phase,
      result: Schema.NullOr(Bench),
      safe: Schema.Boolean,
      drop: Schema.Boolean,
    }),
    message: Schema.Union([BenchResult, Schema.Literals(["Export", "Raw", "Safe", "Drop"])]),
  }).make({
    init: ($) =>
      $.set({ phase: "Running", result: null, safe: false, drop: false }).run(
        Collect.make({ safe: false }),
      ),
    update($, message) {
      const m = $.model
      if (typeof message !== "string") return { ...m, phase: "Live", result: message }
      if (message === "Failed") return { ...m, phase: "Failed", result: null }
      if (message === "Drop" || message === "Export") return { ...m, drop: message === "Drop" }
      const safe = message === "Safe"
      if (safe === m.safe && m.result) return m
      return $.set({ ...m, phase: "Running", safe }).run(Collect.make({ safe }))
    },
    view(h, { phase, safe, drop, result }) {
      const spans = result?.spans ?? []
      const busy = phase === "Running"
      const check = (ok: boolean, label: string) =>
        h.span
          .class("pt-check")
          .attr("data-warn", String(!ok))
          .children(result ? (ok ? "✓ " + label : "Check failed") : "")
      return h.div
        .class("pt-lab")
        .attrs({
          role: "group",
          "aria-label": benchTitle,
          "data-explorable": "capture-bench",
          "data-phase": phase,
        })
        .children(
          h.div.class("pt-head").children(h.h3(benchTitle)),
          h.div
            .class("pt-note")
            .children(
              "CheckRisk catches a simulated error and approves the hold. See what survives when your collector drops the trace.",
            ),
          h.div.class("pt-tools").children(
            h.div
              .class("pt-segment")
              .attrs({ role: "group", "aria-label": "Spans" })
              .children(
                h.strong("Spans"),
                command(h, "Export", "Exported", !drop, !result),
                command(h, "Drop", "Dropped", drop, !result),
              ),
            h.div
              .class("pt-segment")
              .attrs({ role: "group", "aria-label": "Activity boundary" })
              .children(
                h.strong("Activity boundary"),
                command(h, "Raw", "Raw vendor Error", !safe, busy),
                command(h, "Safe", "Sanitized", safe, busy),
              ),
          ),
          h.div
            .class("pt-results")
            .attrs({
              "data-dropped": String(drop),
              "aria-live": "polite",
              "aria-busy": busy ? "true" : "false",
            })
            .children(
              h.div.class("pt-spans").children(
                h.strong("Span attributes"),
                !result
                  ? h.span(phase === "Failed" ? "Run failed. Select a boundary to retry." : "Collecting…")
                  : drop
                    ? [
                        h.span("0% export · no spans sent"),
                        check(
                          result.cleanProvenance && result.cleanEvidence && result.noCorrelation,
                          "Durable provenance and the redacted incident stayed intact.",
                        ),
                      ]
                    : [
                        h.span(spans.length + " spans · showing Reserve and CheckRisk"),
                        ...["Statechart.execute", "Statechart.activity"].map((name) => {
                          const span = spans.find(
                            (s) =>
                              s.name === name &&
                              (name === "Statechart.activity" || s.attributes["motive.step.seq"] === 2),
                          )
                          return h.div.key(name).children(
                            h.strong(name),
                            h.code(
                              Object.entries(span?.attributes ?? {})
                                .map(
                                  ([key, value]) =>
                                    key +
                                    " = " +
                                    (typeof value === "string" ? value : JSON.stringify(value)),
                                )
                                .join("\n"),
                            ),
                          )
                        }),
                        check(result.cleanAttributes, "No header, token, or amount in attributes"),
                        check(result.cleanProvenance, "No traceId or spanId in provenance"),
                      ],
              ),
              h.div.class("pt-boundary").children(
                h.strong("Activity boundary"),
                h.code
                  .class("pt-check")
                  .attr("data-warn", String(!!result?.boundary.includes("Bearer")))
                  .children(result?.boundary.replaceAll(",", ", ") ?? ""),
                result &&
                  h.span(
                    result.boundary.includes("Bearer")
                      ? "A raw logger or transport sees the bearer token."
                      : "Token stripped at the boundary. Loggers and transports see only the safe defect.",
                  ),
              ),
              h.div
                .class("pt-evidence")
                .children(
                  h.strong("Engine.Evidence"),
                  h.code(result ? JSON.stringify(result.evidence) : "Ordered reasons"),
                ),
              h.div
                .class("pt-output")
                .children(
                  h.strong("Incident.redact · provenance and cause"),
                  incidentJson(h, result?.excerpt ?? ""),
                  result &&
                    h.details.children(
                      h.summary("Full redacted incident"),
                      incidentJson(h, result.incident),
                    ),
                  check(!!result?.cleanEvidence && result.noCorrelation, "No token or correlation"),
                ),
            ),
          h.div
            .class("pt-foot")
            .children(
              h.strong("Durable chain"),
              result ? hops(h, result.chain) : h.code("Waiting for Hold.Done"),
            ),
        )
    },
  }),
  Collect.toLayer(({ safe }) =>
    runBench(safe).pipe(
      Effect.timeout("5 seconds"),
      Effect.catchCause(() => Effect.succeed("Failed" as const)),
    ),
  ),
)

export const captureTrace: Explorable = {
  _tag: "Explorable",
  title: chainTitle,
  render: (h, key) => Chain(h, { key, props: {} }),
  outcome:
    "In memory, Hold.Done at #4 points to Capture/42 #3 · actionIndex 1. CheckRisk.Done points to #2 · actionIndex 0. The ExternalAdmission survives clock skew and a JSON round-trip, while Provenance.correlationOf returns Option.none() on the copy.",
}
export const captureBench: Explorable = {
  _tag: "Explorable",
  title: benchTitle,
  render: (h, key) => Redaction(h, { key, props: {} }),
  outcome:
    "Dropping spans preserves the committed chain. Engine.Evidence and Incident.redact omit the synthetic token in both modes. Only sanitizing the Activity boundary keeps it out of the original defect.",
}
