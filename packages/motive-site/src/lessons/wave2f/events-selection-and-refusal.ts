import { Simulator } from "@radiantops/motive"
import { action, readout, valueOf } from "../runtime.js"
import { simulation } from "./lab.js"
import { Probe, ReceiverChart, Refuse } from "./charts/probe.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

export const EventsSelectionAndRefusalLiveChart = simulation(
  Simulator.make(ReceiverChart),
  () => [
    action("both", "Probe · both guards"),
    action("parent", "Probe · ancestor only"),
    action("neither", "Probe · neither"),
    action("Refuse"),
  ],
  (run, id) =>
    run.send(
      id === "Refuse" ? Refuse.make({}) : Probe.make({ local: id === "both", fallback: id !== "neither" }),
    ),
  ({ snapshot, trace }) => {
    const last = trace.at(-1)!
    const source = last.step?.trace?.[0]?.winners[0]?.source
    return [
      readout("Winner", source === undefined ? "none" : snapshot.program.nodes[source]!.tag),
      readout("Decision", last.step?.outcome ?? "—"),
      readout("Simulator", last.outcome),
    ]
  },
)

export const events = defineLesson({
  id: "understand/events-selection-and-refusal",
  title: "Events, Selection, and Refusal",
  examplePrefix: "events-selection-and-refusal",
  deck: "Active leaf rules preempt ancestors even when targetless, and unhandled events return Refused without advancing sequence.",
  summary:
    "Test Probe with three guard combinations plus Refuse to see which rule wins, then look up each place where an event can be rejected.",
  keywords: ["guards", "descendant", "shielding", "refusal"],
  symbols: ["Rules.of", ".when", "run.send"],
  diagnostics: [
    "EventTagMustBelongToChartAlphabet",
    "MalformedEvent",
    "KeyTooLong",
    "Refused",
    "Unhandled",
    "NotStarted",
    "EventRefused",
    "InstanceNotStarted",
    "InstanceEnded",
    "AlreadyTerminal",
    "ListenerMustHaveSource",
  ],
  beats: [
    {
      source: sources.probe,
      focus: ["event.local"],
      title: "Leaf preemption and refused commands",
      body: "Click `Probe · both guards`: `Listening` handles `Probe` targetlessly and preempts `Receiver`. Click `Probe · ancestor only` to fall through to `Routed`, or `Refuse` to see an unhandled command leave sequence unchanged.",
      chart: ReceiverChart,
      createRuntime: EventsSelectionAndRefusalLiveChart,
      guardLabels: { "Listening#0": "local", "#0": "fallback" },
    },
  ],
  proseSections: [
    {
      id: "where",
      heading: "Where an event can be rejected",
      blocks: [
        {
          _tag: "Table",
          headers: ["Layer", "Error / outcome", "What to check"],
          rows: [
            [
              "Optional listener check",
              "`ListenerMustHaveSource`",
              "Run `motive-lint --unsourced-listeners` to find listeners with no command, raise or Activity send.",
            ],
            [
              "Simulator send",
              "`EventTagMustBelongToChartAlphabet`",
              "Verify the event tag and namespace match the chart's accepted events.",
            ],
            [
              "Any send",
              "`MalformedEvent`",
              "The event does not match its schema. The error names the event and, when possible, the field. It omits the refused value.",
            ],
            [
              "Engine ingress",
              "`KeyTooLong`",
              "The event's key, or a family or Resource key that its rule computes, exceeds 1,100 bytes. Use a shorter key, such as a hash.",
            ],
            [
              "Client send",
              "`NotStarted`",
              "The chart needs startup input, so call `start(input)` first. Without input, the first event starts the machine, even if the ID is mistyped or the event is refused.",
            ],
            ["Engine send", "`InstanceEnded`", "The instance has already ended."],
            [
              "Simulator send",
              "`AlreadyTerminal`",
              "The trace records the send without committing another step.",
            ],
            [
              "Rule selection",
              "`Refused` / `Unhandled`",
              "No enabled rule matched in the active states (clients report `Refused`; Simulator traces record `Unhandled`).",
            ],
            [
              "View send",
              "`EventRefused`",
              "No enabled rule matched. The error names the chart, the instance, and the event address.",
            ],
            [
              "View send",
              "`InstanceNotStarted`",
              "The chart needs startup input, so start the instance first. A `View` can't start it.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "A targetless rule still counts as handled and advances the sequence while keeping the same active paths. A refused command appends trace diagnostics without changing the snapshot.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Refuse` while `Listening` is active.",
      expected: "`Decision` is `Refused` and `Simulator` is `Unhandled` at `#1`.",
      check: (s) =>
        s.seq === 1 && valueOf(s, "Decision") === "Refused" && valueOf(s, "Simulator") === "Unhandled",
    },
    {
      beatId: "beat-1",
      prompt: "Click `Probe · both guards`.",
      expected: "`Winner` is `Listening` at `#2` while `Listening` stays active.",
      check: (s) =>
        s.seq === 2 && valueOf(s, "Winner") === "Listening" && s.activePaths.includes("Listening"),
    },
  ],
})
