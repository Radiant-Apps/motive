import { Simulator } from "@radiantops/motive"
import { readout, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import { OrderChart, Rush, ConfirmOrder } from "./charts/order03.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

const createRuntime = simulation(
  Simulator.make(OrderChart),
  commands("Rush", "ConfirmOrder"),
  (run, id) => run.send(id === "Rush" ? Rush.make({}) : ConfirmOrder.make({ orderId: "A17" })),
  ({ snapshot }) => [readout("Head", snapshot.configuration.join(" · ") || "root")],
)

export const laws = defineLesson({
  id: "understand/laws",
  title: "Diagnostics",
  examplePrefix: "laws",
  deck: "Find out when TypeScript, machine construction, and a running instance can detect an error.",
  summary: "See how two rules that pass construction can conflict when they run together.",
  keywords: ["laws", "issues", "check", "lint", "Park"],
  symbols: ["Statechart.make", "Violation", "motive-lint", "listParked"],
  diagnostics: [
    "ListenerMustHaveSource",
    "ListenerAlwaysPreempted",
    "WorkOutcomeNeedsHandler",
    "StateCompletionNeedsHandler",
    "UpdateTargetMustRemainActive",
    "InstanceParked",
  ],
  beats: [
    {
      source: sources.order03,
      focus: ["on(Rush).update"],
      title: "Two rules can conflict at runtime",
      body: "`Statechart.make` validates `OrderChart` automatically. Click `Rush` to run both rules at once. `Reviewing` exits `Checks` in the same step that `Stock` updates itself, so Motive rejects the step with `UpdateTargetMustRemainActive`.",
      chart: OrderChart,
      createRuntime,
    },
  ],
  proseSections: [
    {
      id: "matrix",
      heading: "Diagnostic layers and where to look",
      blocks: [
        {
          _tag: "Table",
          headers: ["Layer", "Example diagnostics", "Action"],
          rows: [
            ["TypeScript", "`AcceptedEventMustBelongToChart`", "Give every accepted event a listener."],
            [
              "Optional diagnostics",
              "`ListenerMustHaveSource`",
              "Enable `--unsourced-listeners` in `@radiantops/motive-lint` to look for missing event sources.",
            ],
            [
              "Graph analysis",
              "`ListenerAlwaysPreempted`, `ListenerCannotBeActive`",
              "Inspect the reported state path: a descendant always wins or the listener sits on an exclusive sibling.",
            ],
            [
              "Outcome coverage",
              "`WorkOutcomeNeedsHandler`, `StateCompletionNeedsHandler`",
              "Add an unguarded fallback (`.orElse()` or targetless rule) for every reachable outcome.",
            ],
            [
              "Kernel `Violation`",
              "`UpdateTargetMustRemainActive`, `MicrostepLimitExceeded`",
              "Inspect the winning transition set or eventless loop against the last committed frame.",
            ],
            [
              "Engine & storage",
              "`MalformedEvent`, `MalformedInput`, `Conflict`, `ReceiptExpired`, `MigrationParkedInstance`",
              "Check wire payload schemas, reused `PrimaryKey` values, expired receipts, or migration state.",
            ],
            [
              "Operational parking",
              "`InstanceParked` + incident record",
              "Call `listParked` for incident ID, sanitized cause, and failed duties before redrive or interrupt.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "`Statechart.make` checks the graph before returning a chart. The resulting `Violation` carries the findings in `context`.",
        },
      ],
    },
    {
      id: "graph",
      heading: "Example: catching an unreachable parent listener",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Below, both `Left` and `Right` unconditionally handle `Tick.Done`, so the parent `Clock` listener can never fire. `Statechart.make` reports `ListenerAlwaysPreempted`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "preemption.ts",
          code: `import { Rules, State, Statechart, States, Timer, Violation } from "@radiantops/motive"

const Tick = Timer.relative("Tick")
const rules = Rules.of<typeof Clock>()
class Clock extends State.Compound<Clock>()("Clock") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ arm, on }) => [arm(Tick), on(Tick.Done)])
}
class Left extends State.Atomic<Left>()("Left") {
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}
class Right extends State.Atomic<Right>()("Right") {
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}
export const findings: Violation[] = []
try {
  Statechart.make(Clock)
} catch (error) {
  if (!(error instanceof Violation)) throw error
  findings.push(error)
}`,
        },
      ],
    },
    {
      id: "style",
      heading: "Chart style rules checked by motive-lint",
      blocks: [
        {
          _tag: "Table",
          headers: ["Rule", "Convention"],
          rows: [
            ["CS1", "Order declarations as events/schemas, work/resources, states, then chart assembly"],
            ["CS2", "Declare states in root-first preorder"],
            ["CS3", "Return a locally declared namesake root from `Component.make`"],
            ["CS4", "Match each state class name to its literal string tag"],
            ["CS5", "Avoid redundant `Root` or `Region` suffixes"],
            ["CS6", "Omit redundant `readonly` modifiers on declaration statics"],
          ],
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Rush` and watch the sequence number.",
      expected: "`Rejected fold` is `UpdateTargetMustRemainActive` and the sequence stays at `#1`.",
      check: (s) => valueOf(s, "Rejected fold") === "UpdateTargetMustRemainActive" && s.seq === 1,
    },
  ],
})
