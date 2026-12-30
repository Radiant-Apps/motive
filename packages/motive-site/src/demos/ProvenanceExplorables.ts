import { Effect, Option, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { Bench, inspect, Rows, runBench, runChain } from "./observability/captureTrace.js"
import { styles } from "./observability/tracingStyles.js"

const Phase = Schema.Literals(["Ready", "Running", "Live", "Failed"])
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
function status(phase: typeof Phase.Type) {
  return {
    Ready: "Ready to run",
    Running: "Running…",
    Live: "Memory engine",
    Failed: "Run failed. Try again.",
  }[phase]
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
          return { phase: "Ready", rows: [], seq: 4, skew: false, restart: false }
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
            .children(h.h3(chainTitle), h.span.attr("role", "status").children(status(phase))),
          h.div
            .class("pt-note")
            .children(
              "Run the four commits, then pick a row. The lab shortens Hold to 20 ms and offsets only the worker log times.",
            ),
          h.div
            .class("pt-tools")
            .children(
              command(h, "Run", "Run full chain", undefined, phase === "Running"),
              command(h, "Reset", "Reset", undefined, phase === "Running"),
              command(h, "Offset", "Offset log clock (+15s)", skew, !live),
              command(h, "Restart", "Drop process context (JSON)", restart, !live),
            ),
          h.div.class("pt-grid").children(
            h.div.class("pt-steps").children(
              h.div.class("pt-line").children(h.strong("Commit"), h.span("Log time · UTC")),
              ["Start", "Reserve", "CheckRisk.Done", "Hold.Done"].map((name, i) => {
                const row = rows[i]
                const time = row
                  ? new Date(
                      row.occurredAt + (skew && row.provenance._tag === "CommittedIntent" ? 15000 : 0),
                    )
                      .toISOString()
                      .slice(11, 23)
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
                    ),
                    h.code(time),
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
                  h.code(
                    selected
                      ? [
                          "#" + selected.row.seq,
                          ...links.map((link) => {
                            if (link.kind === "PrunedAncestor") return link.kind
                            const p = link.row.provenance
                            return p._tag === "ExternalAdmission"
                              ? p._tag
                              : "#" + p.seq + " · actionIndex " + p.actionIndex
                          }),
                        ].join(" → ")
                      : "Follow each action back to its admission.",
                  ),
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
const benchTitle = "Compare spans, evidence and the original error"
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
    message: Schema.Union([BenchResult, Schema.Literals(["Collect", "Raw", "Safe", "Drop"])]),
  }).make({
    init: ($) =>
      $.set({ phase: "Running", result: null, safe: false, drop: false }).run(
        Collect.make({ safe: false }),
      ),
    update($, message) {
      const m = $.model
      if (typeof message !== "string") return { ...m, phase: "Live", result: message }
      if (message === "Failed") return { ...m, phase: "Failed", result: null }
      if (message === "Drop") return { ...m, drop: !m.drop }
      const safe = message === "Collect" ? m.safe : message === "Safe"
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
          h.div
            .class("pt-head")
            .children(h.h3(benchTitle), h.span.attr("role", "status").children(status(phase))),
          h.div
            .class("pt-note")
            .children(
              "The lab catches a synthetic gateway failure inside CheckRisk and continues with an approval. It builds the incident from the Reserve admission and the caught cause. Drop spans simulates 0% export after collection.",
            ),
          h.div
            .class("pt-tools")
            .children(
              command(h, "Collect", "Capture spans", undefined, busy),
              command(h, "Drop", "Drop spans", drop, !result),
              h.div
                .attrs({ role: "group", "aria-label": "Activity error mode" })
                .children(
                  command(h, "Raw", "Raw vendor Error", !safe, busy),
                  command(h, "Safe", "Sanitized boundary", safe, busy),
                ),
            ),
          h.div
            .class("pt-results")
            .attrs({ "aria-live": "polite", "aria-busy": busy ? "true" : "false" })
            .children(
              h.div.class("pt-spans").children(
                h.strong("Span attributes"),
                h.span(
                  drop
                    ? "Dropped by sampler"
                    : result
                      ? spans.length + " spans · showing Reserve and CheckRisk"
                      : "Capture a run to inspect its attributes.",
                ),
                ["Statechart.execute", "Statechart.activity"].map((name) => {
                  const span = spans.find(
                    (s) =>
                      s.name === name &&
                      (name === "Statechart.activity" || s.attributes["motive.step.seq"] === 2),
                  )
                  return h.div.key(name).children(
                    h.strong(name),
                    h.code(
                      drop
                        ? "No export"
                        : span
                          ? Object.entries(span.attributes)
                              .map(
                                ([key, value]) =>
                                  key + " = " + (typeof value === "string" ? value : JSON.stringify(value)),
                              )
                              .join("\n")
                          : "",
                    ),
                  )
                }),
                check(result?.cleanAttributes ?? false, "No header, token or amount in attributes"),
                check(result?.cleanProvenance ?? false, "No traceId or spanId in provenance"),
              ),
              h.div.class("pt-output").children(
                h.div.children(
                  h.strong("Engine.Evidence"),
                  h.code(result ? JSON.stringify(result.evidence) : "Ordered reasons"),
                  h.strong("Incident.redact"),
                  h.code(
                    result?.incident.replaceAll(",", ", ") ??
                      "The lab builds an incident from the Reserve admission and the caught cause.",
                  ),
                  check(!!result?.cleanEvidence && result.noCorrelation, "No token or correlation"),
                ),
                h.div.children(
                  h.strong("Activity boundary"),
                  h.code
                    .class("pt-check")
                    .attr("data-warn", String(!!result?.boundary.includes("Bearer")))
                    .children(
                      result?.boundary.replaceAll(",", ", ") ?? "Inspect the error before redaction.",
                    ),
                  h.span("A raw logger or transport could see this value."),
                ),
              ),
            ),
          h.div
            .class("pt-foot")
            .children(
              h.strong("Durable chain"),
              h.code(result?.chain ?? "Run to follow Hold.Done back to Reserve."),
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
    "Hold.Done at #4 points to Capture/42 #3 · actionIndex 1. CheckRisk.Done points to #2 · actionIndex 0. The ExternalAdmission survives clock skew and a JSON round-trip, while Provenance.correlationOf returns Option.none() on the copy.",
}
export const captureBench: Explorable = {
  _tag: "Explorable",
  title: benchTitle,
  render: (h, key) => Redaction(h, { key, props: {} }),
  outcome:
    "Dropping spans preserves the committed chain. Engine.Evidence and Incident.redact omit the synthetic token in both modes. Only sanitizing the Activity boundary keeps it out of the original defect.",
}
