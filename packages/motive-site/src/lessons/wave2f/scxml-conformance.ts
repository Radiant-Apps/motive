import { Simulator } from "@radiantops/motive"
import { readout, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import { DeskChart, Advance, Leave } from "./charts/scxml.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

const createRuntime = simulation(
  Simulator.make(DeskChart),
  commands("Advance", "Leave"),
  (run, id) => run.send(id === "Leave" ? Leave.make({}) : Advance.make({})),
  ({ snapshot, trace }) => {
    const row = trace.at(-1)?.step?.trace?.[0]
    const labels = (indices: readonly number[] = []) =>
      indices.map((i) => snapshot.program.nodes[i]!.tag).join(" → ") || "none"
    return [
      readout("Winners", labels(row?.winners.map((w) => w.source))),
      readout("Exits", labels(row?.exits)),
      readout("Entries", labels(row?.entries)),
    ]
  },
)

export const scxml = defineLesson({
  id: "understand/scxml-conformance",
  title: "SCXML Conformance",
  examplePrefix: "scxml-conformance",
  deck: "Inspect how Motive's kernel follows W3C SCXML Appendix D for document-order selection, conflict preemption, exit/entry ordering, and microsteps.",
  summary:
    "Compare disjoint parallel transitions (Advance) against conflicting exits (Leave) and map each kernel step to SCXML Appendix D.",
  keywords: ["SCXML", "document order", "exit sets", "conflict"],
  symbols: ["State.Parallel", "always", ".raise", "State.DeepHistory"],
  diagnostics: [],
  beats: [
    {
      source: sources.scxml,
      focus: ["on(Leave, Sent)"],
      title: "Disjoint parallel transitions vs. conflicting exits",
      body: "Click `Advance`: `Draft` and `Cold` transition independently (`Cold` exits before `Draft`; `Ready` enters before `Warm`). Reset and click `Leave`: both regions exit `Pair`, so document order picks `Left` (`Sent`).",
      chart: DeskChart,
      createRuntime,
    },
  ],
  proseSections: [
    {
      id: "crosswalk",
      heading: "Mapping Motive execution to W3C SCXML Appendix D",
      blocks: [
        {
          _tag: "Table",
          headers: ["W3C SCXML Appendix D", "Motive 0.1.2 behavior"],
          rows: [
            [
              "`selectTransitions`",
              "Scans active leaves in document order and walks upward to the first enabled rule; targetless descendants preempt ancestors.",
            ],
            [
              "`removeConflictingTransitions`",
              "Intersects exit sets; descendants preempt ancestors, otherwise earlier document order wins (`Left` beats `Right` on `Leave`).",
            ],
            [
              "`exitStates` / `enterStates`",
              "`Advance` exits `Cold` then `Draft` (reverse document order) and enters `Ready` then `Warm` (document order).",
            ],
            [
              "`microstep`",
              "Executes exit actions, transition actions in selection order, and entry actions atomically.",
            ],
            [
              "`selectEventlessTransitions`",
              "Evaluates `always` rules before dequeuing raised internal events.",
            ],
            [
              "Internal queue",
              "`.raise()` queues internal events inside the current macrostep before external commands run.",
            ],
            [
              "History and default entry",
              "`ShallowHistory` restores direct children; `DeepHistory` restores active descendants.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Reference: W3C Recommendation, State Chart XML (SCXML), Appendix D. The kernel selection and drain loops live in `packages/motive/src/Kernel.ts`, with parallel history coverage in `packages/motive/test/history.test.ts`.",
        },
      ],
    },
    {
      id: "extensions",
      heading: "Where Motive diverges from SCXML",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive replaces SCXML's XML syntax and untyped datamodel with TypeScript `Schema` events, state-scoped data, typestate queries, keyed `.batch`/`.each` work families, typed `Exit` joins, a 256-microstep limit, and durable engine duties. Handling `MemberAdded` or `MemberRemoved` counts toward the limit only if the handler itself adds or removes members. This crosswalk covers execution semantics only, not XML parsing or formal W3C certification.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Advance`.",
      expected: "`Exits` is `Cold → Draft` and `Entries` is `Ready → Warm`.",
      check: (s) => valueOf(s, "Exits") === "Cold → Draft" && valueOf(s, "Entries") === "Ready → Warm",
    },
    {
      beatId: "beat-1",
      prompt: "Click `Leave`.",
      expected: "`Winners` is `Left` and `Sent` is active.",
      check: (s) => valueOf(s, "Winners") === "Left" && s.activePaths.includes("Sent"),
    },
  ],
})
