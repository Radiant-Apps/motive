import { activityBoundaryCutaway, codeScanPlate } from "../demos/activities-and-invoke/plates.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"

const codeScanSource = `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Start = Schema.TaggedStruct("Start", { sha: Schema.NonEmptyString })
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const FileChecked = Schema.TaggedStruct("FileChecked", { checked: Schema.Int })
export const ScanMetric = Schema.TaggedStruct("ScanMetric", {
  sha: Schema.NonEmptyString,
  files: Schema.Int,
})
export const RateLimited = Schema.TaggedStruct("RateLimited", { reason: Schema.NonEmptyString })

export const RunScan = Activity.make("RunScan", {
  input: Schema.Struct({ prId: Schema.NonEmptyString, sha: Schema.NonEmptyString }),
  success: Schema.Struct({ findings: Schema.Int }),
  error: RateLimited,
  sends: [FileChecked],
  emits: [ScanMetric],
})

const rules = Rules.of<typeof CodeScan>()

export class CodeScan extends State.Compound<CodeScan>()("CodeScan", {
  prId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Queued, Scanning, Failed, Reviewed])
}

class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ on }) => [
    on(Start, Scanning, ({ event }) => ({ sha: event.sha, checked: 0 })),
  ])
}

class Scanning extends State.Atomic<Scanning>()("Scanning", {
  sha: Schema.NonEmptyString,
  checked: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      RunScan,
      Query.gen(function* () {
        return { prId: (yield* CodeScan).prId, sha: (yield* Scanning).sha }
      }),
    ),
    on(FileChecked).update(Scanning, ({ event }) => ({ checked: event.checked })),
    on(RunScan.Done, Reviewed, ({ event }) => event.value),
    on(RunScan.Error, Failed, ({ event }) => ({ reason: event.error.reason })),
    on(Cancel, Queued),
  ])
}

class Failed extends State.Atomic<Failed>()("Failed", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Start, Scanning, ({ event }) => ({ sha: event.sha, checked: 0 })),
  ])
}

class Reviewed extends State.Done<Reviewed>()(
  "Reviewed",
  Schema.Struct({ findings: Schema.Int }),
) {}

export const CodeScanChart = Statechart.make(CodeScan, {
  input: Schema.Struct({ prId: Schema.NonEmptyString }),
  init: ({ input }) => [new CodeScan(input)],
  accepts: [Start, Cancel],
})`

const bindingLayerSource = `import { Runtime, StatechartEngine } from "@radiantops/motive"
import { Context, Effect, Layer } from "effect"
import { CodeScanChart, FileChecked, RateLimited, RunScan, ScanMetric } from "./code-scan.js"

export class Scanner extends Context.Service<
  Scanner,
  {
    readonly listFiles: (
      prId: string,
      sha: string,
    ) => Effect.Effect<readonly string[], typeof RateLimited.Type>
    readonly checkFile: (args: {
      readonly file: string
      readonly idempotencyKey: string
    }) => Effect.Effect<{ readonly findings: number }, typeof RateLimited.Type>
  }
>()("app/Scanner") {}

export const CodeScanLive = CodeScanChart.toLayer({
  activities: {
    RunScan: RunScan.of(({ input, idempotencyKey, send, emit }) =>
      Effect.gen(function* () {
        const scanner = yield* Scanner
        const attempt = yield* Runtime.CurrentAttempt
        const files = yield* scanner.listFiles(input.prId, input.sha)
        let findings = 0
        for (const [index, file] of files.entries()) {
          const result = yield* scanner.checkFile({ file, idempotencyKey })
          findings += result.findings
          yield* send(FileChecked, { checked: index + 1 })
        }
        yield* emit(ScanMetric, { sha: input.sha, files: files.length })
        yield* Effect.logDebug("scan complete", { attempt, findings })
        return { findings }
      }),
    ),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`

const perAttemptSource = `import { Runtime } from "@radiantops/motive"
import { Effect } from "effect"
import { FileChecked, RunScan } from "./code-scan.js"
import { Scanner } from "./code-scan-live.js"

export const perAttemptScan = RunScan.of({
  includeAttempt: true,
  handler: ({ input, idempotencyKey, send }) =>
    Effect.gen(function* () {
      const attempt = yield* Runtime.CurrentAttempt
      const scanner = yield* Scanner
      const files = yield* scanner.listFiles(input.prId, input.sha)

      // Discard returns void at admission without waiting for the owner step.
      yield* send(FileChecked, { checked: 0 }, { discard: true })

      let findings = 0
      for (const [index, file] of files.entries()) {
        const result = yield* scanner.checkFile({ file, idempotencyKey })
        findings += result.findings
        // Awaited send applies backpressure until the owner step commits.
        const step = yield* send(FileChecked, { checked: index + 1 })
        if (step.outcome === "Refused") break
      }
      yield* Effect.logDebug("attempt finished", { attempt, idempotencyKey })
      return { findings }
    }),
})`

const occurrencesAndObserversSource = `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { FileChecked, RunScan } from "./code-scan.js"

const HeadMoved = Schema.TaggedStruct("HeadMoved", { sha: Schema.NonEmptyString })

const WatchPullRequest = Activity.make("WatchPullRequest", {
  input: Schema.Struct({ prId: Schema.NonEmptyString }),
  success: Schema.Never,
  sends: [HeadMoved],
})

// Shares RunScan's Layer binding ("RunScan") while reporting on its own channels.
const SecondaryScan = RunScan.as("Secondary")

const rules = Rules.of<typeof PullRequestWatch>()

class PullRequestWatch extends State.Compound<PullRequestWatch>()("PullRequestWatch", {
  prId: Schema.NonEmptyString,
  latestSha: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Active, Closed])
}

class Active extends State.Compound<Active>()("Active") {
  static states = States.make(() => [Primary, FollowUp])
  static rules = rules(this, ({ invoke, on }) => [
    // Observer runs until Active exits; no WatchPullRequest.Done rule is required.
    invoke(
      WatchPullRequest,
      Query.gen(function* () {
        return { prId: (yield* PullRequestWatch).prId }
      }),
    ),
    on(HeadMoved).update(PullRequestWatch, ({ event }) => ({ latestSha: event.sha })),
    on(FileChecked),
  ])
}

class Primary extends State.Atomic<Primary>()("Primary") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      RunScan,
      Query.gen(function* () {
        const pr = yield* PullRequestWatch
        return { prId: pr.prId, sha: pr.latestSha }
      }),
    ),
    on(RunScan.Done, FollowUp),
    on(RunScan.Error, Closed),
  ])
}

class FollowUp extends State.Atomic<FollowUp>()("FollowUp") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      SecondaryScan,
      Query.gen(function* () {
        const pr = yield* PullRequestWatch
        return { prId: pr.prId, sha: pr.latestSha }
      }),
    ),
    on(SecondaryScan.Done, Closed),
    on(SecondaryScan.Error, Closed),
  ])
}

class Closed extends State.Done<Closed>()("Closed") {}

export const PullRequestWatchChart = Statechart.make(PullRequestWatch, {
  input: Schema.Struct({ prId: Schema.NonEmptyString, latestSha: Schema.NonEmptyString }),
  init: ({ input }) => [new PullRequestWatch(input)],
})`

const { lesson } = defineLesson({
  id: "side-effects/activities-and-invoke",
  title: "Activities & invoke",
  examplePrefix: "review",
  pageLayout: "reference",
  deck: "Declare async Effect work on the state that owns it, bind its handler through a Layer, and handle every modeled outcome exhaustively.",
  summary:
    "How Activity.make and invoke separate pure state machine decisions from post-commit Effect execution, enforce exhaustive outcome coverage with WorkOutcomeNeedsHandler, tie fiber interruption and stale-reply suppression to state exit, stream progress with sends and emits, and support named occurrences and long-running observers.",
  keywords: [
    "activity",
    "invoke",
    "side effects",
    "effect layer",
    "idempotencyKey",
    "includeAttempt",
    "CurrentAttempt",
    "WorkOutcomeNeedsHandler",
    "sends",
    "emits",
    "observer",
    "stale",
  ],
  symbols: [
    "Activity.make",
    "Activity.isActivity",
    "Rules.of",
    "invoke",
    "Statechart.make",
    "chart.toLayer",
    "Runtime.CurrentAttempt",
    "Statechart.CurrentInstance",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "ActivitySendNeedsListener",
    "MissingActivityBinding",
    "MountNeedsInput",
    "InputlessMountCannotTakeProducer",
    "InvalidActivityOption",
    "OccurrenceMountsAtMostOnce",
    "ConflictingDefinition",
    "ActivityInterruptedWithoutCancellation",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "where-work-runs",
      heading: "Declaration, execution, and outcome coverage",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A Motive state machine never performs I/O while deciding a transition. Instead, `Activity.make(tag, spec)` declares the pure contract for an Effect fiber (`input`, `success`, optional modeled `error`, optional `sends`, and optional `emits`), and `invoke(activity, producer)` mounts that contract inside a state's `static rules`.",
        },
        {
          _tag: "Paragraph",
          text: "Entering the mounting state installs its fields, runs its `entry()` actions, validates the Activity input, and records the arming intent in the committed `Snapshot`. The engine forks the Effect fiber only after commit. Leaving the state immediately interrupts that fiber, runs its `Scope` finalizers, and refuses any late reply from the retired run as `Stale` even if the state is re-entered right away.",
        },
        codeScanPlate,
        {
          _tag: "Code",
          language: "ts",
          filename: "code-scan.ts",
          expand: true,
          code: codeScanSource,
        },
        {
          _tag: "Paragraph",
          text: "`FileChecked` is omitted from `accepts` on purpose. Because `RunScan` declares `sends: [FileChecked]`, only the armed scan fiber can deliver progress ticks; external callers cannot forge them. Omitting a listener for any declared `sends` event fails at compile time and assembly with `ActivitySendNeedsListener`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Required Done and Error coverage:",
              detail:
                "Every mounted single Activity whose `success` is not `Schema.Never` requires a guaranteed listener for `A.Done`, and every Activity with a modeled `error` (or a Resource failure marker) requires a guaranteed listener for `A.Error`. Missing either fails at `Statechart.make` with `WorkOutcomeNeedsHandler`.",
            },
            {
              lead: "Where a handler counts as guaranteed:",
              detail:
                "Place an unconditional `on(A.Done, ...)` or `on(A.Error, ...)` on the mounting state, an ancestor, or a guaranteed parallel peer. A guarded rule alone (even `.when(() => true)`) is not total; use `match` ending in `.orElse(...)` or `.exhaustive()` when branching on payloads.",
            },
            {
              lead: "Targetless completion:",
              detail:
                "A targetless `on(RunScan.Done)` clears the single Activity without leaving the state or restarting it. Add `.reenter()` on a targeting edge when you want to start a fresh run.",
            },
            {
              lead: "Optional Defect supervision:",
              detail:
                "`A.Defect` is optional. Unhandled defects and unexpected self-interruption (`ActivityInterruptedWithoutCancellation`) never impersonate modeled errors and bypass retries; if unhandled, they escalate from a child machine or park a root machine with an incident record.",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "WorkOutcomeNeedsHandler checks the full state tree",
          text: "Motive checks outcome coverage at both TypeScript compile time and assembly. If `Scanning` can exit before a sibling branch handles `RunScan.Done`, or if every listener for `RunScan.Error` carries a guard with no unconditional fallback, `Statechart.make` rejects the definition with `WorkOutcomeNeedsHandler`.",
        },
      ],
    },
    {
      id: "binding-handlers",
      heading: "Binding Effect handlers with toLayer",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because `CodeScanChart` only declares schemas and rules, it carries zero SDK, HTTP, or database imports. Attach the real Effect implementation at registration time with `CodeScanChart.toLayer({ activities: { RunScan: ... } })`. Any Effect services yielded inside a handler (`Scanner`, `HttpClient`, `SqlClient`) flow automatically into the `R` requirement of the returned `Layer`.",
        },
        activityBoundaryCutaway,
        {
          _tag: "Code",
          language: "ts",
          filename: "code-scan-live.ts",
          expand: true,
          code: bindingLayerSource,
        },
        {
          _tag: "Paragraph",
          text: "Use `RunScan.of(...)` to contextually type a handler extracted into its own module. When handlers need per-instance setup, pass an infallible Effect to `toLayer` instead of a plain record; Motive runs it once per instance activation with `Scope` and `Statechart.CurrentInstance` in context. Missing a handler for any mounted Activity fails TypeScript at `toLayer` and fails registration with `MissingActivityBinding`.",
        },
        {
          _tag: "Table",
          headers: ["Argument or service", "What the handler receives"],
          rows: [
            [
              "`input`",
              "Decoded Activity input captured on state entry (`undefined` when `input` is omitted).",
            ],
            [
              "`idempotencyKey`",
              "Opaque string derived from the arming identity; stable across retries, crash recovery, and retained migrations unless `includeAttempt: true` is set.",
            ],
            [
              "`send`",
              "Present when `sends` is declared. Delivers progress events back to the owner state machine.",
            ],
            [
              "`emit`",
              "Present when `emits` is declared. Commits outward notifications in their own step with no microsteps.",
            ],
            [
              "`address`, `subject`, `meta`, `provenance`",
              "The `{ statePath, occurrence, key? }` address, active member record, arming `StepMeta`, and inherited `Provenance`.",
            ],
            [
              "`Runtime.CurrentAttempt` & `Scope`",
              "Effect context services giving the 1-based attempt number and a `Scope` closed when the attempt finishes or is interrupted on state exit.",
            ],
          ],
        },
      ],
    },
    {
      id: "progress-and-idempotency",
      heading: "Progress sends, emits, and idempotency keys",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An Activity talks back to its owner state machine with `send(...)` and notifies outside consumers with `emit(...)`. Both are checked against the event schemas listed in `Activity.make` and reject malformed payloads with `MalformedEvent` before advancing the delivery sequence.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Awaited send gives backpressure:",
              detail:
                '`yield* send(FileChecked, { checked })` waits until the owner macrostep commits and returns `{ outcome: "Handled" | "Refused" }`. If the owner leaves `Scanning` while the send is in flight, the fiber is interrupted before its next instruction.',
            },
            {
              lead: "Discarded send skips the wait:",
              detail:
                "Passing `{ discard: true }` as the final argument returns `void` on admission without waiting for the owner step. Motive still delivers queued sends in order before admitting the final `Done` or `Error` outcome, but the handler gives up backpressure.",
            },
            {
              lead: "Outward emit skips transitions:",
              detail:
                "`yield* emit(ScanMetric, { sha, files })` commits an outward notification directly to registered `emits` bindings or a subscribing parent machine without running transitions in the owner, even if a local rule listens for that tag.",
            },
            {
              lead: "Stable vs per-attempt idempotencyKey:",
              detail:
                "By default, `idempotencyKey` stays identical across retries, runner restarts, and retained migrations so downstream APIs can deduplicate safely. Pass `{ handler, includeAttempt: true }` when each retry attempt must present a distinct key externally.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "idempotent-attempt.ts",
          expand: true,
          code: perAttemptSource,
        },
      ],
    },
    {
      id: "occurrences-and-observers",
      heading: "Named occurrences and long-running observers",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Each Activity occurrence mounts at most once in a state machine (`OccurrenceMountsAtMostOnce`). To invoke the same Activity contract in a second state or alongside itself, derive a named occurrence with `const SecondaryScan = RunScan.as("Secondary")`. Both occurrences share the single `activities: { RunScan: ... }` entry in `toLayer`, while reporting on separate `RunScan.Done` and `SecondaryScan.Done` channels.',
        },
        {
          _tag: "Paragraph",
          text: 'For subscriptions, sockets, or streams that should run until a state exits and never complete on their own, set `success: Schema.Never`. Because the observer has no `Done` payload, `WorkOutcomeNeedsHandler` does not ask for a `Done` rule; leaving the mounting state interrupts the fiber and releases its `Scope`. For keyed groups of concurrent runs, derive a fixed cohort with `.batch("Name")` or a live roster with `.each("Name")`.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "occurrences-and-observers.ts",
          expand: true,
          code: occurrencesAndObserversSource,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Input producer rules",
          text: "Inputless Activities forbid a producer (`InputlessMountCannotTakeProducer`), and Activities with required input fields require one (`MountNeedsInput`). If every field in `input` has a constructor default, pass `() => ({})` explicitly so assembly can validate the boundary.",
        },
      ],
    },
    {
      id: "next",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            ["Handling successful Activity results", "[Activity.Done](/docs/side-effects/activity-done)"],
            [
              "Branching on modeled Activity failures",
              "[Activity.Error](/docs/side-effects/activity-error)",
            ],
            ["Outward notifications from transitions", "[.emit](/docs/side-effects/emit)"],
            [
              "Separating expected errors from unexpected defects",
              "[Modeled Error and Defect](/docs/supervision/modeled-error-and-defect)",
            ],
            [
              "Supervising crashes and self-interruption",
              "[Activity.Defect](/docs/supervision/activity-defect)",
            ],
            [
              "Durable retry schedules and exhaustion",
              "[Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion)",
            ],
            [
              "Mounting one definition more than once",
              "[Named Occurrences with .as](/docs/multiplicity/named-occurrences)",
            ],
            [
              "Fixed cohorts and dynamic Activity rosters",
              "[Fixed Families with .batch](/docs/multiplicity/fixed-families) and [Dynamic Families with .each](/docs/multiplicity/dynamic-families)",
            ],
            [
              "Passing handles and secrets across the durability boundary",
              "[Resource Boundaries](/docs/resource-boundaries/overview)",
            ],
            [
              "Injecting Activity outcomes in deterministic tests",
              "[Activity & Child Outcomes](/docs/run-and-observe/activity-and-child-outcomes)",
            ],
            ["Compile-time and assembly error catalog", "[Diagnostics](/docs/understand/laws)"],
          ],
        },
      ],
    },
  ],
})

export const activities: PublishedLesson = {
  lesson,
  examples: [],
}
