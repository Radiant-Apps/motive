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
  deck: "A card hold expired and the trace is missing. Follow the timer back to the original command in memory, then see where the trail ends on Cluster SQL.",
  summary:
    "Trace a payment hold in memory, identify the Activity packet boundary on Cluster SQL, and compare committed provenance with process-local correlation, OpenTelemetry spans, and redacted evidence.",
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
        paragraph("Here are the four commits for `Capture/42` on `StatechartEngine.layerMemory`."),
        {
          _tag: "Table",
          headers: ["Seq", "Trigger", "State", "Provenance", "Plan"],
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
                "Both require the **encoded result** to be a plain JSON record. A field with `Schema.BigIntFromString` encodes a bigint as a string. With `Schema.Unknown`, the same field stays a bigint and fails validation before the wrapped `Effect` runs.",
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
          "The outer `withCorrelation` sets the base context. The inner `annotateCorrelation` changes the desk to `refunds` and replaces `route` with `{ lane: 2 }`. In memory, `CheckRisk` and `Hold` both see that envelope.",
        ),
        paragraph("Three isolation rules matter in practice."),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "The memory engine clears correlation while folding a step.",
              detail:
                "In `layerMemory`, guards, actions, updates, and Queries evaluated during the step see `CurrentCorrelation` bound to `Option.none()`. A selection Query in `client.read(selection)` runs on the caller's fiber and keeps its ambient context.",
            },
            {
              lead: "In `layerMemory`, handlers inherit the admission’s correlation.",
              detail:
                "Activities, timers, retries, and emits see the envelope attached to that admission, even after another command arrives. An uncorrelated admission clears registration correlation. Cluster timer and emit handlers can retain it from their activation context.",
            },
            {
              lead: "Ambient correlation never crosses serialization.",
              detail:
                "Because it lives in a process-local `WeakMap` keyed by object identity, cloning `{ ...row.provenance }`, round-tripping through JSON, or persisting a duty to Cluster SQL or browser IndexedDB drops it cleanly (`Provenance.correlationOf` returns `Option.none()`). If an ID must survive a restart or inform a guard or step Query, put it in a typed event or state field.",
            },
          ],
        },
        paragraph(
          "One more field disappears in a JSON copy. The memory timeline makes `row.seq` non-enumerable, so a spread or `JSON.stringify(row)` omits it. Copy `seq: row.seq` explicitly before serializing, as the example does below.",
        ),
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
          "Index the rows from `client.timeline()` by `(chartName, instanceId, seq)`. Follow each `CommittedIntent` back to its owner. On `StatechartEngine.layerMemory`, that takes you from `Hold.Done` (#4) through `CheckRisk.Done` (#3) to `Reserve` (#2).",
        ),
        paragraph(
          "On Cluster SQL, the timer still points to #3. Cluster validates the Activity’s `Packet` claim and records the outcome as an `ExternalAdmission`. The walk stops at #3 even if the inspection service returns every step. There is no `CommittedIntent` linking #3 to #2.",
        ),
        listing(
          "inspect-capture.ts",
          `import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect } from "effect"

export const storedSteps = Effect.gen(function* () {
  const inspect = yield* StatechartInspect
  const target = { chartName: "Capture", instanceId: "42" }
  return yield* inspect.steps(target)
})`,
        ),
        captureTrace,
        paragraph(
          "Dropping context reads a JSON copy. A real restart clears the memory engine’s timeline.",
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
          false,
        ),
        paragraph(
          "A missing row is different. If the memory timeline no longer contains #2, the link from #3 still names it. `PrunedAncestor` reports the missing `(owner, seq, actionIndex)`.",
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
              "Every engine (Memory, Cluster, and Browser)",
              "`motive.chart.name`, `motive.instance.id`, `motive.activity.tag`, `motive.activity.occurrence`, `motive.activity.state`, and `motive.activity.attempt`",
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
          "Exception messages, stack traces, vendor SDK payloads, and tracing IDs are stripped completely while preserving the ordered reason kinds and indices. `Incident.redact(record)` goes one step further on an `Incident.Record`. It hashes `admissionId` and `messageId`, strips any extra or WeakMap-attached correlation from `provenance`, and replaces the native `cause` with `evidence(cause)`.",
        ),
        captureBench,
        paragraph(
          "The lab pairs the Reserve admission with the caught error. Compare live and copied provenance in the [redaction example](/playground?example=provenance-causation-and-tracing-03).",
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
          false,
        ),
        { _tag: "Subheading", text: "Sanitize raw exceptions at the Activity boundary" },
        paragraph(
          "`Engine.Evidence` keeps payloads out of structured faults. By default, Cluster logs only the coordinates of a parked instance (`logParkedCauses: false`).",
        ),
        paragraph("Raw vendor errors can still expose bearer tokens or request bodies in several places."),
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
        listing("sanitize.ts", sources.sanitize),
        listing("sanitized-risk-activity.ts", sources.risk, false),
      ],
    },
    {
      id: "diagnostics",
      heading: "Diagnostic and runtime rules",
      blocks: [
        {
          _tag: "Table",
          headers: ["Condition or call", "Runtime behavior"],
          rows: [
            [
              "The result encoded by `Provenance.withCorrelation` or `annotateCorrelation` is not a plain JSON record (for example, an array or a record that still contains a bigint)",
              "Fails with `Schema.SchemaError` before the wrapped `Effect` runs.",
            ],
            [
              "Reading `Provenance.CurrentCorrelation` in a guard, action, update, or Query while `layerMemory` folds a step",
              "`Option.none()` during the fold. Client selection Queries keep the caller’s context.",
            ],
            [
              "Sending an uncorrelated command in `layerMemory` after registering inside `withCorrelation`",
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

const redaction = `
import { Incident } from "@radiantops/motive"
import { Cause } from "effect"

export function redact(record: Incident.Record) {
  const { provenance } = record
  const incident = Incident.redact(record)
  return {
    live: Provenance.correlationOf(provenance),
    copied: Provenance.correlationOf({ ...provenance }),
    incident,
    safe: !JSON.stringify(incident).includes("tok-live-secret"),
  }
}

export const compareRedaction = Effect.gen(function* () {
  const { rows } = yield* runCaptureTrace
  const { chartName, instanceId, seq, occurredAt, provenance } = rows[1]!
  const target = { chartName, instanceId }
  return redact(Incident.make({
    origin: "Activity", target, ancestry: [target],
    seq, occurredAt, provenance,
    cause: Cause.die(new Error("Bearer tok-live-secret")),
  }))
})`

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
        index === 2
          ? "Run compareRedaction with Effect.runPromise to inspect the live envelope, its copy, and the redacted incident."
          : "Send Reserve with amountCents 4900, resolve CheckRisk with approved true, and advance ten seconds to fire Hold.",
      sourceCode: index === 2 ? sources.capture + redaction : sources.capture,
      chart: CaptureChart,
    }
  }),
}
