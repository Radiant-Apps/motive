import { diagnosticsAtlas } from "../../demos/DiagnosticsAtlas.js"
import { diagnostics } from "../../demos/diagnosticsAtlas/catalog.js"
import { defineLesson } from "../authoring.js"

export const laws = defineLesson({
  examplePrefix: "laws",
  id: "understand/laws",
  title: "Diagnostics",
  pageLayout: "reference",
  deck: "Search Motive diagnostics across TypeScript types, assembly checks, runtime and storage faults, and opt-in lint advisories to see what failed, what stayed intact, and the smallest clean fix.",
  summary:
    "Reference and searchable atlas of Motive 0.1.3 diagnostics across TypeScript types, `Statechart.make` assembly checks, runtime engine and storage faults, and opt-in `motive-lint` advisories.",
  keywords: [
    "diagnostics",
    "errors",
    "laws",
    "Violation",
    "Fault",
    "StepDefect",
    "InstanceParked",
    "CheckpointIncompatible",
    "motive-lint",
  ],
  symbols: [
    "Statechart.make",
    "Statechart.contract",
    "Rules.of",
    "Violation",
    "Fault",
    "StepDefect",
    "InstanceParked",
    "CheckpointIncompatible",
    "StatechartOps",
    "analyzeChart",
    "motive-lint",
  ],
  diagnostics: [
    ...diagnostics.map(({ id }) => id),
    "InactiveGuardIsImpossible",
    "ActivitySendNeedsListener",
    "ContractErrorMustMatchClosure",
    "ParkIncidentConflict",
    "StorageError",
    "CS1",
    "CS2",
    "CS3",
    "CS4",
    "CS5",
    "CS6",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "atlas",
      heading: "Diagnostic atlas",
      blocks: [diagnosticsAtlas],
    },
    {
      id: "stages",
      heading: "Diagnostic stages",
      blocks: [
        {
          _tag: "List",
          items: [
            {
              lead: "TypeScript",
              detail:
                "Type checks catch bad queries, missing producers, and invalid contracts before build output exists. In typechecked builds, nothing compiles or runs; type-erased dynamic calls can still reach assembly.",
            },
            {
              lead: "Assembly",
              detail:
                "`Statechart.make` and contract closure walk live constructors and run graph validation automatically. Failures throw `Violation` before returning, so no state machine is created.",
            },
            {
              lead: "Runtime & Storage",
              detail:
                "Macrostep rollbacks return `StepDefect` or a dedicated typed fault (such as `ChildArmingDefect` or `ResourceProviderUnavailable`); unhandled engine-driven fold defects escalate or park the root with `InstanceParked`. Admission, receipt, and persistence issues return typed `Fault` errors.",
            },
            {
              lead: "Lint",
              detail:
                "Opt-in advisories in `motive-lint` flag unsourced listeners, shadowed rules, and potential infinite self-loops without blocking assembly unless enforced in CI.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "**Fault vs. Refused:** Do not confuse a typed `Fault` with a `Refused` reply (or `EventRefused` on a `View`): the command decoded cleanly and belonged to `accepts`, but no active rule matched. On an already-running instance the sequence stays unchanged; a first valid unhandled send to an unborn inputless root can implicitly commit birth at sequence 1 before returning `Refused`.",
        },
      ],
    },
    {
      id: "reading-errors",
      heading: "Reading Violation and Fault payloads in code",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Assembly failures throw `Violation` (a `TypeError` subclass exported from `@radiantops/motive`). When the graph validator collects multiple issues during `Statechart.make`, `error._tag` holds the first law name and `error.context` holds the frozen array of `{ _tag, path, detail }` findings so you can fix every reported site in one pass.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "inspect-violation.ts",
          expand: true,
          code: `import {
  Rules,
  State,
  Statechart,
  States,
  Timer,
  Violation,
} from "@radiantops/motive"

const Tick = Timer.relative("Tick")
const rules = Rules.of<typeof Clock>()

class Clock extends State.Compound<Clock>()("Clock") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ arm, on }) => [
    arm(Tick),
    on(Tick.Done),
  ])
}
class Left extends State.Atomic<Left>()("Left") {
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}
class Right extends State.Atomic<Right>()("Right") {
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}

try {
  Statechart.make(Clock)
} catch (error) {
  if (!(error instanceof Violation)) throw error
  // error._tag is the primary law, e.g. "ListenerAlwaysPreempted"
  // error.context holds { _tag, path, detail }[] findings
  console.error(error._tag, error.context)
}`,
        },
        {
          _tag: "Paragraph",
          text: "At runtime, engine and client operations return typed `Fault` members in the Effect error channel. Check the fault tag for the cause and `error.phase` for the outcome. For both `StorageError` and `CheckpointIncompatible`, `BeforeCommit` and `Read` mean this attempt committed no new step. Restore storage before retrying a failed store operation. For incompatible data, fix the decoder or migrate the saved data. A `CheckpointIncompatible` in phase `Reply` means the step committed. A `StorageError` in phase `AfterCommit` also means the change was saved, except when `operation` is `ReplyUnavailable`. In that case or in phase `Unknown`, inspect saved state to determine the outcome. Retry a keyed send only within the receipt window, with the original `PrimaryKey` and encoded content.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "handle-faults.ts",
          expand: true,
          code: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, PrimaryKey, Schema } from "effect"

class Assign extends Schema.TaggedClass<Assign>()("Assign", {
  requestId: Schema.NonEmptyString,
  assignee: Schema.NonEmptyString,
}) {
  [PrimaryKey.symbol]() {
    return this.requestId
  }
}

const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Atomic<Ticket>()("Ticket", {
  assignee: Schema.optionalKey(Schema.NonEmptyString),
}) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Ticket, ({ event }) => ({
      assignee: event.assignee,
    })),
  ])
}

const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })

export const assign = Effect.gen(function* () {
  const ticket = (yield* TicketChart.client)(Statechart.id("42"))
  const input = { requestId: "assign-1", assignee: "Sam" }
  return yield* ticket.send.Assign(input).pipe(
    Effect.catchTags({
      MalformedEvent: (error) =>
        Effect.logWarning(
          \`Rejected \${error.address ?? "event"} at \${error.field ?? "payload"}\`,
        ),
      Conflict: (error) =>
        Effect.logError(
          \`Key \${error.key} already committed different bytes\`,
        ),
      CheckpointIncompatible: (error) =>
        error.phase === "Reply"
          ? Effect.logWarning(
              \`Committed at seq \${error.seq}; recover receipt with key \${input.requestId}\`,
            )
          : Effect.logError(
              \`Incompatible at seq \${error.seq} (\${error.phase}); no new step committed\`,
            ),
      InstanceParked: (error) =>
        Effect.logError(
          \`Root parked under \${error.incidentId}; inspect via StatechartOps.listParked\`,
        ),
    }),
  )
})`,
        },
      ],
    },
    {
      id: "lint-rules",
      heading: "Opt-in advisories and chart style",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In Motive `0.1.3`, `Statechart.make` runs graph validation automatically, so calling `check(chart)` or `issues(chart)` directly from `@radiantops/motive` is deprecated. Three additional graph checks are opt-in through `analyzeChart` in `@radiantops/motive-lint/graph` (and the `motive-lint` CLI) because valid state machines sometimes leave a private listener for a future host or keep a defensive fallback rule: `ListenerMustHaveSource` (`--unsourced-listeners`), `ShadowedHandler` (`--shadowed-handlers`), and `UnconditionalSelfLoop` (`--unconditional-self-loops`).",
        },
        {
          _tag: "Paragraph",
          text: "`@radiantops/motive-lint` also ships Oxlint presets (`recommended`, `application`, `migration`) and a CLI autofixer for six authoring conventions. See [Chart Style & Linting](/docs/lint/overview) for preset setup and fix authority flags.",
        },
        {
          _tag: "Table",
          headers: ["Rule", "Convention"],
          rows: [
            [
              "CS1",
              "Order declarations as events and schemas, work and resources, states, then state machine assembly",
            ],
            ["CS2", "Declare states in root-first preorder"],
            ["CS3", "Return a locally declared namesake root from `Component.make`"],
            ["CS4", "Match each state class name to its literal string tag"],
            ["CS5", "Avoid redundant `Root` or `Region` suffixes on state names"],
            [
              "CS6",
              "Omit redundant `readonly` modifiers on static `states`, `rules`, and `default` fields",
            ],
          ],
        },
      ],
    },
  ],
})
