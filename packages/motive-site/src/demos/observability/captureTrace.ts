import { Incident, Provenance, Statechart, StatechartEngine } from "@radiantops/motive"
import { Inspection, evidence } from "@radiantops/motive/driver"
import { Cause, Effect, Exit, Layer, Option, Schema, Tracer } from "effect"
import { CaptureChart, runCaptureTrace } from "../../lessons/wave2e/charts/capture.js"
import { reconstructChain } from "../../lessons/wave2e/charts/reconstruct.js"
import { scoreHold, RiskGateway } from "../../lessons/wave2e/charts/risk.js"
import { SafeRiskDefect } from "../../lessons/wave2e/charts/sanitize.js"

export const Rows = Schema.Array(
  Schema.Struct({
    ...Inspection.Target.fields,
    seq: Schema.Int,
    occurredAt: Schema.Finite,
    event: Schema.Struct({ _tag: Schema.String }),
    state: Schema.Array(Schema.String),
    provenance: Inspection.Provenance,
  }),
)
type Rows = typeof Rows.Type

export const runChain = runCaptureTrace.pipe(
  Effect.map(({ rows }): Rows => {
    // Keep the original objects as the keys of Provenance's WeakMap.
    if (!Schema.is(Rows)(rows)) throw new Error("Unexpected Capture timeline")
    return rows
  }),
)

export function inspect(rows: Rows, seq: number, restart: boolean) {
  const visible: Rows = restart ? JSON.parse(JSON.stringify(rows)) : rows
  const row = visible.find((entry) => entry.seq === seq)!
  return {
    row,
    chain: reconstructChain(visible, row),
    correlation: Provenance.correlationOf(row.provenance),
  }
}

export const Bench = Schema.Struct({
  spans: Schema.Array(Schema.Struct({ name: Schema.String, attributes: Schema.JsonObject })),
  chain: Schema.Array(Schema.String),
  boundary: Schema.String,
  evidence: StatechartEngine.Evidence,
  incident: Schema.String,
  excerpt: Schema.String,
  noCorrelation: Schema.Boolean,
  cleanAttributes: Schema.Boolean,
  cleanProvenance: Schema.Boolean,
  cleanEvidence: Schema.Boolean,
})

const token = "tok-live-secret"
const header = "Bearer " + token
const gateway = RiskGateway.of({
  scoreHold: () => Promise.reject(Object.assign(new Error(header), { status: 502 })),
})

export function runBench(safe: boolean) {
  return Effect.gen(function* () {
    const spans: Tracer.Span[] = []
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })

    // Catch the synthetic failure inside CheckRisk. Nothing reaches a real
    // logger or transport. The approved fixture can still run the Hold timer.
    let failure: Cause.Cause<unknown> | undefined
    const live = CaptureChart.toLayer({
      activities: {
        CheckRisk: (args) =>
          Effect.gen(function* () {
            const result = yield* Effect.exit(
              safe
                ? scoreHold(args).pipe(Effect.provideService(RiskGateway, gateway))
                : Effect.promise(() =>
                    gateway.scoreHold({ ...args.input, idempotencyKey: args.idempotencyKey }),
                  ),
            )
            if (Exit.isFailure(result)) failure = result.cause
            return { approved: true as const }
          }),
      },
      timers: { Hold: () => "20 millis" },
    }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

    const entries = yield* Effect.gen(function* () {
      const client = (yield* CaptureChart.client)(Statechart.id("42"))
      yield* client.start()
      yield* client.send
        .Reserve({ amountCents: 4900 })
        .pipe(Provenance.withCorrelation(Schema.Struct({ token: Schema.String }), { token }))
      yield* client.awaitTerminal
      return (yield* client.timeline()).entries
    }).pipe(Effect.provide(live), Effect.annotateSpans("authHeader", header), Effect.withTracer(tracer))
    if (!failure) throw new Error("Expected the synthetic gateway to reject")
    const error = Cause.squash(failure)
    const boundary =
      error instanceof SafeRiskDefect
        ? JSON.stringify({ _tag: error._tag, code: error.code, status: error.status })
        : String(error)
    const admission = entries[1]!
    const target = { chartName: CaptureChart.name, instanceId: "42" }
    const incident = Incident.redact(
      Incident.make({
        origin: "Activity",
        target,
        ancestry: [target],
        provenance: admission.provenance,
        seq: admission.seq,
        occurredAt: admission.occurredAt,
        cause: failure,
      }),
    )
    const projected = evidence(failure)
    const captured = spans
      .filter((s) => s.name === "Statechart.execute" || s.name === "Statechart.activity")
      .map((s) => ({
        name: s.name,
        attributes: Schema.decodeUnknownSync(Schema.JsonObject)(Object.fromEntries(s.attributes)),
      }))
    const rows = entries.map((row) => ({ ...target, seq: row.seq, provenance: row.provenance }))
    const chain = reconstructChain(rows, rows.at(-1)!).map((link) =>
      link.kind === "Step" ? "#" + link.row.seq + " " + link.row.provenance._tag : link.kind,
    )

    return {
      spans: captured,
      chain,
      boundary,
      evidence: projected,
      incident: JSON.stringify(incident, null, 2),
      excerpt: JSON.stringify({ provenance: incident.provenance, cause: incident.cause }, null, 2),
      noCorrelation: Option.isNone(Provenance.correlationOf(incident.provenance)),
      cleanAttributes:
        captured.length > 0 &&
        !/authHeader|amountCents|tok-live-secret|4900/u.test(JSON.stringify(captured)),
      cleanProvenance: !/traceId|spanId/u.test(JSON.stringify(rows)),
      cleanEvidence: !JSON.stringify([projected, incident]).includes(token),
    }
  }).pipe(Effect.scoped)
}
