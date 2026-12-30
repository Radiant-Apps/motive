import type { DocBlock } from "../../contracts.js"
import { captureBench, captureTrace } from "../../demos/ProvenanceExplorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { CaptureChart } from "./charts/capture.js"
import { paragraph } from "./page.js"
import { sources } from "./sources.js"

function listing(filename: string, code: string, expand = true): DocBlock {
  return { _tag: "Code", language: "ts", filename, code, expand }
}

const prefix = "provenance-causation-and-tracing"
const { lesson } = defineLesson({
  id: "observability/" + prefix,
  examplePrefix: prefix,
  pageLayout: "reference",
  beats: [],
  exercises: [],
  title: "Provenance, Causation & Tracing",
  deck: "Trace any timer firing, Activity outcome, or child commit back to the external admission that triggered it, even when wall clocks drift, spans are sampled out, or process-local correlation disappears across a restart.",
  summary:
    "Follow one card authorization hold from ExternalAdmission through an Activity outcome and a timer firing using CommittedIntent coordinates, separate WeakMap-backed ambient correlation from durable provenance, inspect allowlisted OpenTelemetry spans, and verify Engine.Evidence redaction and Activity boundary sanitization.",
  keywords: [
    "provenance",
    "causation",
    "ExternalAdmission",
    "CommittedIntent",
    "correlation",
    "WeakMap",
    "StepMeta",
    "OpenTelemetry",
    "Statechart.execute",
    "Statechart.activity",
    "Engine.Evidence",
    "redaction",
    "clock skew",
  ],
  symbols: [
    "StatechartEngine.Provenance",
    "Engine.Provenance",
    "StepMeta",
    "Provenance.CurrentCorrelation",
    "Provenance.withCorrelation",
    "Provenance.annotateCorrelation",
    "Provenance.correlationOf",
    "StatechartEngine.Evidence",
    "Engine.Evidence",
    "Incident.redact",
  ],
  diagnostics: ["SchemaError", "StepDefect", "InstanceParked"],
  proseSections: [
    {
      id: "channels",
      heading: "",
      blocks: [
        paragraph(
          "If you have debugged an asynchronous workflow in production, you know the usual routine. A card authorization expires ten seconds after checkout, three different services have slightly drifted NTP clocks, OpenTelemetry sampled out the trace, and the request ID you logged at the HTTP edge never made it to the worker that fired the timeout.",
        ),
        paragraph(
          "Motive splits that problem into three separate channels so you never ask a wall clock or a sampled span to prove causation.",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Durable provenance",
              detail:
                "(`StatechartEngine.Provenance`) is saved with each retained step. It records either an `ExternalAdmission` or a `CommittedIntent` pointing back to `(owner, seq, actionIndex)`.",
            },
            {
              lead: "Process-local ambient correlation",
              detail:
                "(`Provenance.withCorrelation` and `Provenance.annotateCorrelation`) is a frozen JSON envelope stored in an in-memory `WeakMap` keyed by the exact provenance object. Convenient for in-process logging, intentionally dropped on serialization or restart.",
            },
            {
              lead: "OpenTelemetry spans and redacted evidence",
              detail:
                "(`Statechart.execute`, `Statechart.activity`, and `Engine.Evidence`) expose structural coordinates and payload-free failure reason shapes, keeping secrets and business payloads out of traces and incident headers.",
            },
          ],
        },
        paragraph("Let's walk one realistic state machine through all three."),
      ],
    },
    {
      id: "cause",
      heading: "Durable causation vs. process-local correlation",
      blocks: [
        paragraph(
          'Take a payment authorization hold (`Capture`, instance `"42"`). An external `Reserve` command moves `Capture` from `Open` into `Authorizing`, which invokes a `CheckRisk` Activity. When `CheckRisk` finishes, `Capture` moves into `Reserved` and arms a `Hold` timer. If nobody captures the funds before `Hold` expires, `Hold.Done` moves `Capture` into `Expired`.',
        ),
        paragraph(
          "Read the retained steps in `client.timeline()`. Each `StatechartEngine.Row` carries `provenance`. On Cluster SQL or browser IndexedDB, the durable `steps` records carry it too. The driver calls the same union `Engine.Provenance`.",
        ),
        listing(
          "step-provenance.ts",
          `import type { StatechartEngine } from "@radiantops/motive"
import type { Engine } from "@radiantops/motive/driver"

export function explain(p: StatechartEngine.Provenance): Engine.Provenance {
  if (p._tag === "ExternalAdmission") {
    return { _tag: p._tag, admissionId: p.admissionId }
  }
  const { owner, seq, actionIndex } = p
  return { _tag: p._tag, owner, seq, actionIndex }
}`,
        ),
        { _tag: "Subheading", id: "beat-1", text: "`ExternalAdmission` does not depend on wall clocks" },
        paragraph(
          "When an external caller runs `client.start()`, `client.send.Reserve(...)`, or `client.interrupt`, Motive stamps the resulting step with `ExternalAdmission`.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                'In `StatechartEngine.layerMemory`, `admissionId` is derived directly from the committed step coordinates (`JSON.stringify([chartName, instanceId, seq])`, so step `#2` on `Capture/42` records `\'["Capture","42",2]\'`).',
            },
            {
              lead: "",
              detail:
                "On durable engines (Cluster SQL and Browser IndexedDB), `admissionId` is the opaque durable request or message ID recorded at admission (and `decision.meta.messageId` on migrations).",
            },
          ],
        },
        paragraph(
          "Treat `admissionId` as opaque across engines. When you need the step's numeric sequence, message ID, or receipt timestamp inside a rule, timer, retry, or Activity callback, read `meta` (`StepMeta` from `@radiantops/motive/driver`).",
        ),
        listing(
          "step-meta.ts",
          `import type { StepMeta } from "@radiantops/motive/driver"

export function received(meta: StepMeta) {
  const { instanceId, seq, receivedAt, messageId } = meta
  return { instanceId, seq, receivedAt, messageId }
}`,
        ),
        paragraph(
          "Even if two workers disagree on wall-clock time by 15 seconds, the causal link never looks at `occurredAt` or `meta.receivedAt`. Ordering and identity come from `(chartName, instanceId, seq)` and `admissionId`.",
        ),
        {
          _tag: "Subheading",
          id: "beat-2",
          text: "`CommittedIntent` points back to `(owner, seq, actionIndex)`",
        },
        paragraph(
          "When a step arms a timer or invokes an Activity, the resulting step can point back to the exact entry in the committed `plan`. Its `actionIndex` is zero-based. The same coordinates identify work such as spawning a child, sending it a message, emitting a notification, or settling a Resource.",
        ),
        paragraph("Trace `Capture/42` step by step."),
        {
          _tag: "Table",
          headers: [
            "Step",
            "Trigger",
            "State after commit",
            "Durable `provenance`",
            "What `plan` scheduled",
          ],
          rows: [
            ["`#1`", "`Start`", "`Open`", "`ExternalAdmission`", "None"],
            [
              "`#2`",
              "`Reserve({ amountCents: 4900 })`",
              "`Authorizing`",
              "`ExternalAdmission`",
              "`actionIndex 0`: `Start(CheckRisk)`",
            ],
            [
              "`#3`",
              "`CheckRisk.Done` (`Outcome`)",
              "`Reserved`",
              "`CommittedIntent` → `Capture/42 #2 · actionIndex 0`",
              "`actionIndex 0`: `Stop(CheckRisk)`, `actionIndex 1`: `Start(Hold)`",
            ],
            [
              "`#4`",
              "`Hold.Done` (`Timer`)",
              "`Expired`",
              "`CommittedIntent` → `Capture/42 #3 · actionIndex 1`",
              "`actionIndex 0`: `Stop(Hold)`",
            ],
          ],
        },
        paragraph(
          "Look closely at step `#3`. When `Authorizing` exits and `Reserved` enters in the same commit, Motive records `Stop` intents for departing work before `Start` intents for newly armed work. That puts `Stop(CheckRisk)` at `actionIndex: 0` and `Start(Hold)` at `actionIndex: 1`. Never hardcode `actionIndex: 0` in tooling. Read the `actionIndex` straight from the step's `CommittedIntent`.",
        ),
        paragraph("The exact same `CommittedIntent` structure crosses parent-child boundaries."),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                'When a parent commits a `spawn(ChildSite)` at `(Parent, p-1, seq: 2, actionIndex: 0)`, the child\'s `#1` birth row carries `CommittedIntent` with `owner: { chartName: "Parent", instanceId: "p-1" }`, `seq: 2`, `actionIndex: 0`.',
            },
            {
              lead: "",
              detail:
                'When that child emits a subscribed event or reaches a terminal state at `seq: 2`, the resulting `ChildEmit` or `ChildOutcome` step on the parent carries `CommittedIntent` with `owner: { chartName: "Child", instanceId: "child-..." }`, `seq: 2`, and the child\'s `actionIndex`. In memory, the terminal `ChildOutcome` takes the next index after the child\'s plan (`plan.length`).',
            },
          ],
        },
        {
          _tag: "Subheading",
          text: "Process-local ambient correlation (`withCorrelation` and `annotateCorrelation`)",
        },
        paragraph(
          "Sometimes you want your HTTP request ID or support desk tag inside Activity logs without threading that metadata through every state schema. That is what `Provenance.withCorrelation` and `Provenance.annotateCorrelation` are for.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                "`Provenance.withCorrelation(schema, value)` encodes `value` with `schema` (preserving any `EncodingServices` in `R`) and **replaces** `Provenance.CurrentCorrelation` for the wrapped `Effect`.",
            },
            {
              lead: "",
              detail:
                "`Provenance.annotateCorrelation(schema, value)` encodes `value` and **shallowly merges** top-level keys into the current envelope. New keys overwrite old ones, and nested objects are replaced whole rather than deep-merged.",
            },
            {
              lead: "",
              detail:
                "Both validate that the encoded result is a plain JSON record (`Schema.Record(Schema.String, Schema.Json)`). Passing a primitive, array, `Date`, `Map`, `undefined` field, `Infinity`, `BigInt`, symbol key, or cycle fails with `Schema.SchemaError` **before** the wrapped `Effect` runs.",
            },
            {
              lead: "",
              detail:
                "Both `structuredClone` and recursively `Object.freeze` the envelope, so mutating the caller's object after sending a command cannot corrupt what an Activity later reads.",
            },
          ],
        },
        listing(
          "correlate-reserve.ts",
          `import { Provenance } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export function correlate<A, E, R>(send: Effect.Effect<A, E, R>) {
  return send.pipe(
    Provenance.annotateCorrelation(Schema.Unknown, {
      desk: "refunds", route: { lane: 2 },
    }),
    Provenance.withCorrelation(Schema.Unknown, {
      caseId: "C7", desk: "sales", route: { region: "west" },
    }),
  )
}`,
        ),
        paragraph(
          "The outer `withCorrelation` sets the base context. The inner `annotateCorrelation` changes the desk to `refunds` and replaces `route` with `{ lane: 2 }`. Both `CheckRisk` and `Hold` see that same envelope.",
        ),
        paragraph("Three isolation rules matter in practice."),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Guards, transition actions, updates, and `Query` evaluations cannot read ambient correlation.",
              detail:
                "During step folding, `CurrentCorrelation` is explicitly bound to `Option.none()`. Domain decisions stay deterministic functions of state and events.",
            },
            {
              lead: "Activities, timers, retries, and emits inherit the admission's correlation, not registration's.",
              detail:
                "In `layerMemory`, Motive captures `CurrentCorrelation` at admission (`start`, `send`, `interrupt`) and binds it to the step's provenance object in a module-private `WeakMap`. Follow-up `CommittedIntent` objects inherit that entry, and `ActivityHost` overwrites any registration-time `CurrentCorrelation` with `Provenance.correlationOf(provenance)` (even clearing it to `Option.none()` when an admission had no correlation). Later unrelated commands sent to the same instance do not overwrite the earlier admission's correlation.",
            },
            {
              lead: "Ambient correlation never crosses serialization.",
              detail:
                "Because it lives in a process-local `WeakMap` keyed by object identity, cloning `{ ...row.provenance }`, round-tripping through JSON, or persisting a duty to Cluster SQL or browser IndexedDB drops it cleanly (`Provenance.correlationOf` returns `Option.none()`). If an ID must survive a restart or be readable in a guard or `Query`, put it in a typed event or state field.",
            },
          ],
        },
        paragraph(
          "Here is the complete `Capture` example running on `StatechartEngine.layerMemory`. It shortens the hold to 20 milliseconds. The [Playground](/playground?example=provenance-causation-and-tracing-01) uses a virtual clock so you can advance the full ten seconds yourself.",
        ),
        listing("capture-provenance-chain.ts", sources.capture, false),
        listing(
          "capture-correlation.ts",
          `import { Provenance } from "@radiantops/motive"
import { Effect } from "effect"
import { runCaptureTrace } from "./capture-provenance-chain.js"

export const inspectCapture = Effect.gen(function* () {
  const { rows, observed } = yield* runCaptureTrace
  const { provenance } = rows[3]!
  return {
    observed, // Each handler read yield* Provenance.CurrentCorrelation
    live: Provenance.correlationOf(provenance),
    copied: Provenance.correlationOf({ ...provenance }),
  }
})`,
        ),
      ],
    },
    {
      id: "reconstruct",
      heading: "Reconstructing the chain when spans drop or clocks skew",
      blocks: [
        paragraph(
          "Now drop everything volatile. Offset the worker log clock by +15 seconds, turn off OpenTelemetry sampling, and push the timeline rows through `JSON.parse(JSON.stringify(...))` to simulate a restart or a cold read from `StatechartInspect`.",
        ),
        paragraph(
          "`Provenance.correlationOf` now returns `Option.none()` on every row. The spans are gone. The timestamps disagree with the caller's access logs.",
        ),
        paragraph(
          "None of that breaks causation. Index your retained rows (from `client.timeline()` or `StatechartInspect.steps(...)`, across one instance or across parent and child instances) by the tuple `(chartName, instanceId, seq)`, start at the leaf row (`Capture/42 #4`, `Hold.Done`), and follow `CommittedIntent` backwards until you reach `ExternalAdmission`.",
        ),
        captureTrace,
        paragraph(
          "The lab keeps a JSON copy of the rows to simulate a restart. The memory engine itself loses its timeline when the process exits. Copy `seq: row.seq` explicitly when you serialize memory timeline rows. The property is non-enumerable, so a spread or a bare `JSON.stringify(row)` will leave it out.",
        ),
        listing("reconstruct-causation-chain.ts", sources.reconstruct),
        listing(
          "read-capture.ts",
          `import { Effect } from "effect"
import { runCaptureTrace } from "./capture-provenance-chain.js"
import { reconstructChain } from "./reconstruct-causation-chain.js"

export const readCapture = Effect.gen(function* () {
  const { rows } = yield* runCaptureTrace
  const saved: typeof rows = JSON.parse(JSON.stringify(rows))
  return reconstructChain(saved, saved[3]!)
})`,
        ),
        paragraph(
          "Starting at `Capture/42 #4` after a JSON round-trip, `reconstructChain` returns three links.",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "",
              detail:
                "`Capture/42 #4` (`CommittedIntent` → `Capture/42 #3 · actionIndex 1`, `hasCorrelation: false`)",
            },
            {
              lead: "",
              detail:
                "`Capture/42 #3` (`CommittedIntent` → `Capture/42 #2 · actionIndex 0`, `hasCorrelation: false`)",
            },
            {
              lead: "",
              detail: "`Capture/42 #2` (`ExternalAdmission`, `admissionId`, `hasCorrelation: false`)",
            },
          ],
        },
        paragraph(
          "If step retention pruned `#2` on a long-lived state machine, the walk stops cleanly with `PrunedAncestor` naming the exact `(owner, seq, actionIndex)` rather than guessing by timestamp.",
        ),
      ],
    },
    {
      id: "telemetry",
      heading: "OpenTelemetry spans, Engine.Evidence, and sanitizing boundaries",
      blocks: [
        paragraph(
          "Motive treats traces and error evidence as low-trust observability surfaces. Neither is allowed to copy event payloads, state fields, secrets, or ambient correlation automatically.",
        ),
        { _tag: "Subheading", text: "OpenTelemetry spans" },
        paragraph(
          "When an Effect `Tracer` is installed, Motive emits two spans with a strict allowlist of structural attributes.",
        ),
        {
          _tag: "Table",
          headers: ["Span name", "Where it runs", "Exact attributes"],
          rows: [
            [
              "`Statechart.execute`",
              "`StatechartEngine.layerMemory` only",
              "`motive.chart.name`, `motive.instance.id`, `motive.stimulus`, `motive.causation.type`, and (once committed) `motive.step.seq`",
            ],
            [
              "`Statechart.activity`",
              "Every engine (Memory, Cluster, Browser)",
              "`motive.chart.name`, `motive.instance.id`, `motive.activity.tag`, `motive.activity.occurrence`, `motive.activity.state`, `motive.activity.attempt`",
            ],
          ],
        },
        paragraph(
          "On Cluster, `Statechart.execute` is not emitted. Effect Cluster's own entity spans trace command and timer execution (`Statechart/<chart>/Apply` for commands and `Statechart/<chart>/Due` for scheduled timers and retries), while `Statechart.activity` still wraps every Activity attempt.",
        ),
        paragraph("Three guarantees hold on both spans."),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "No ambient leakage.",
              detail:
                "Motive clears `References.TracerSpanAnnotations` and `References.CurrentStackFrame` (with `captureStackTrace: false`) around `Statechart.execute` and `Statechart.activity`, so upstream `Effect.annotateSpans(...)` calls, event payloads, and `CurrentCorrelation` fields do not automatically attach to Motive's spans.",
            },
            {
              lead: "Live fiber tracer.",
              detail:
                "`ActivityHost` strips registration-time `Tracer` and `ParentSpan` from the captured registration context so Activity spans attach to the live runtime's tracer.",
            },
            {
              lead: "No span IDs in durable provenance.",
              detail:
                "`traceId` and `spanId` never enter `ExternalAdmission` or `CommittedIntent`. Dropping tracing or changing exporters never changes durable step rows.",
            },
          ],
        },
        { _tag: "Subheading", id: "beat-3", text: "`Engine.Evidence` and `Incident.redact`" },
        paragraph(
          "When Motive builds a structured fault (`StepDefect`, `ChildArmingDefect`, `Engine.Incident.cause`, or `Engine.Duty.failure`), it projects the Effect `Cause` through `evidence(cause)` (exported from `@radiantops/motive/driver`) into `StatechartEngine.Evidence`.",
        ),
        listing(
          "project-evidence.ts",
          `import type { StatechartEngine } from "@radiantops/motive"
import { type Engine, evidence } from "@radiantops/motive/driver"
import { Cause } from "effect"

const reasons: Engine.Evidence = evidence(Cause.die(new Error("Synthetic failure")))
export const projected: StatechartEngine.Evidence = reasons
// [{ kind: "Die", index: 0 }]`,
        ),
        paragraph(
          "`Engine.Incident.cause` and `Engine.Duty.failure` allow one extra optional `operation` field for engine size refusals, never application text.",
        ),
        paragraph(
          "Exception messages, stack traces, vendor SDK payloads, and tracing IDs are stripped completely while preserving the ordered reason kinds and indices. `Incident.redact(record)` goes one step further on an `Incident.Record`: it hashes `admissionId` and `messageId`, strips any extra or WeakMap-attached correlation from `provenance`, and replaces the native `cause` with `evidence(cause)`.",
        ),
        captureBench,
        paragraph(
          "Here is how to verify span attributes, `Engine.Evidence`, and `Incident.redact` directly in a test.",
        ),
        listing(
          "otel-spans-and-evidence.ts",
          `import { Incident, Provenance } from "@radiantops/motive"
import { evidence } from "@radiantops/motive/driver"
import { Cause, Effect, Tracer } from "effect"
import { runCaptureTrace } from "./capture-provenance-chain.js"

export const verifySpansAndRedaction = Effect.gen(function* () {
  const spans: Tracer.Span[] = []
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  const { rows } = yield* runCaptureTrace.pipe(
    Effect.annotateSpans("authHeader", "Bearer tok-live-secret"),
    Effect.withTracer(tracer),
  )
  const { chartName, instanceId, seq, occurredAt, provenance } = rows[1]!
  const target = { chartName, instanceId }
  const cause = Cause.die(new Error("Bearer tok-live-secret"))
  const incident = Incident.make({
    origin: "Activity", target, ancestry: [target],
    seq, occurredAt, provenance, cause,
  })
  const redacted = Incident.redact(incident)
  return {
    attributes: spans.map((span) => Object.fromEntries(span.attributes)),
    reasons: evidence(cause),
    redacted,
    correlation: Provenance.correlationOf(redacted.provenance),
  }
})`,
        ),
        { _tag: "Subheading", text: "Sanitize raw exceptions at the Activity boundary" },
        paragraph(
          "Payload-free `Engine.Evidence` protects structured faults (`StepDefect`, `ChildArmingDefect`, `Engine.Incident.cause`, `Engine.Duty.failure`), and in `v0.1.3` Cluster parking logs emit only coordinates by default (`logParkedCauses` defaults to `false`).",
        ),
        paragraph(
          "Do not treat that as a blanket license to throw raw vendor SDK errors containing bearer tokens or request bodies.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                "`StatechartEngine.layerMemory` logs original exceptions through its diagnostic logger.",
            },
            {
              lead: "",
              detail:
                "Opting into `logParkedCauses: true` on Cluster includes original exceptions and stacks in parking logs.",
            },
            {
              lead: "",
              detail:
                "Native `on(Activity.Defect)` and `on(Child.Defect)` rules receive the unredacted `event.incident.cause` inside your own process.",
            },
            {
              lead: "",
              detail:
                "Cluster transport messages (`<clusterPrefix>_messages`) and held `ChildOutcome` duty payloads can carry raw Activity defects, and retained `steps` / `timeline` rows store whatever fields you put in events and states.",
            },
          ],
        },
        paragraph(
          "Sanitize at the Activity boundary before failing or calling `Effect.die`, just like in [Incidents & Parking](/docs/operations/incidents-and-parking#sanitizing-boundaries). Map expected declines to a modeled `Schema.TaggedError`, replace unexpected vendor exceptions with a safe tagged defect carrying only a code and status, and never attach the raw vendor error as a nested `cause`.",
        ),
        listing("sanitized-risk-activity.ts", sources.risk),
      ],
    },
    {
      id: "diagnostics",
      heading: "Diagnostic and runtime rules",
      blocks: [
        {
          _tag: "Table",
          headers: ["Condition or call", "What happens in Motive 0.1.3"],
          rows: [
            [
              "Non-record or non-JSON value passed to `Provenance.withCorrelation` or `annotateCorrelation` (including `Date`, `Map`, `undefined` field, `Infinity`, `BigInt`, array, symbol key, cycle)",
              "Fails with `Schema.SchemaError` before the wrapped `Effect` runs.",
            ],
            [
              "Reading `Provenance.CurrentCorrelation` inside a guard, transition action, update, or `Query`",
              "Always `Option.none()`. Motive strips ambient correlation during step folding.",
            ],
            [
              "Sending an uncorrelated command after registering a state machine inside `withCorrelation`",
              "Activity, timer, retry, and emit handlers see `Option.none()`. Admission correlation overwrites registration correlation even when absent.",
            ],
            [
              "Calling `Provenance.correlationOf` after `{ ...provenance }`, `JSON.parse(JSON.stringify(...))`, or reading from Cluster SQL / IndexedDB",
              "Returns `Option.none()`. Durable `ExternalAdmission` / `CommittedIntent` fields survive intact.",
            ],
            [
              "Calling `Effect.annotateSpans(...)` around `client.send.*`",
              "Stripped from `Statechart.execute` and `Statechart.activity`. Only allowlisted `motive.*` coordinate attributes are recorded.",
            ],
            [
              "Projecting a defect with `evidence(cause)` or `Incident.redact(record)`",
              "Strips exception messages, stack traces, and trace/span IDs into ordered `{ kind, index }` entries (`Incident.redact` also hashes `admissionId` and `messageId`).",
            ],
          ],
        },
      ],
    },
  ],
})

// The former beats now share the complete chart and its simulator bindings.
export const provenance: PublishedLesson = {
  lesson,
  examples: [
    "ExternalAdmission survives clock skew",
    "Trace Hold.Done back to its arming action",
    "Drop ambient correlation and check evidence redaction",
  ].map((title, index) => {
    const id = prefix + "-0" + (index + 1)
    return {
      id,
      lessonId: lesson.id,
      title: lesson.title + " · " + title,
      filename: id + ".ts",
      mode: "browser",
      summary:
        "Send Reserve with amountCents 4900, resolve CheckRisk with approved true and advance ten seconds to fire Hold.",
      sourceCode: sources.capture,
      chart: CaptureChart,
    }
  }),
}
