import { Simulator, type Snapshot } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { action, readout, valueOf } from "../runtime.js"
import { branch, completion } from "./completion.js"
import * as ordinary from "./charts/reportAtomic.js"
import * as terminal from "./charts/reportTerminal.js"
import * as archive from "./charts/reportNested.js"
import * as keep from "./charts/reportAlternate.js"
import { sources } from "./sources.js"

const finish = ordinary.Finish.make({})
const presets = [
  action("archive", "Archive the report", "preset"),
  action("keep", "Stay in Publishing", "preset"),
]
function result(snapshot: Snapshot.Frame) {
  return readout("Report.value", snapshot._tag === "Done" ? String(snapshot.value) : "None")
}
const atomic = branch(Simulator.make(ordinary.ReportChart), finish, (s) => [result(s)])
const done = branch(Simulator.make(terminal.ReportChart), finish, (s) => [
  result(s),
  readout("Completed.value", Option.getOrUndefined(s.at(terminal.Completed))?.value ?? "None"),
])
const archived = branch(Simulator.make(archive.ReportChart), finish, (s) => [
  result(s),
  readout("Archived.summary", Option.getOrUndefined(s.at(archive.Archived))?.summary ?? "None"),
])
const inPlace = branch(Simulator.make(keep.ReportChart), finish, (s) => [
  result(s),
  readout("Completed.value", Option.getOrUndefined(s.at(keep.Completed))?.value ?? "None"),
])

export const doneLesson = defineLesson({
  id: "completion-and-history/done",
  title: "Done",
  examplePrefix: "done",
  deck: "End a chart or a nested compound state with State.Done and handle its typed output with State.done.",
  summary:
    "Send Finish to three report charts to compare an atomic state, a root terminal state, and a nested State.Done.",
  keywords: ["Report", "Publishing", "Completed", "Archived", "Finish", "terminal value"],
  symbols: ["State.Done", "State.done", "event.value", "snapshot.value"],
  diagnostics: ["StateCompletionNeedsHandler", "InstanceEnded"],
  beats: [
    {
      ...demonstration(ordinary.ReportChart, completion("Finish", atomic)),
      source: sources.reportAtomic,
      focus: ["State.Atomic<Completed>", "on(Finish, Completed)"],
      title: "An atomic state named Completed keeps running",
      body: "Send `Finish`. Even though the leaf is named `Completed`, it extends `State.Atomic`, so the chart’s status stays `Running`.",
    },
    {
      ...demonstration(terminal.ReportChart, completion("Finish", done)),
      source: sources.reportTerminal,
      focus: ["State.Done<Completed>", "Q4 summary"],
      title: "End the chart with State.Done",
      body: 'Change `Completed` to `State.Done` with a string schema. Sending `Finish` now ends `Report` with status `Done` and exposes `"Q4 summary"` on both `Completed.value` and `snapshot.value`.',
    },
    {
      ...demonstration(archive.ReportChart, completion("Finish", archived, { start: inPlace, presets })),
      presets,
      source: sources.reportNested,
      focus: ["on(State.done(this)", "summary: event.value"],
      title: "Handle completion of a nested state",
      body: "Send `Finish`: `Publishing` reaches its own `Done` child and triggers `on(State.done(this), Archived)` to copy `event.value` into `Archived`. Switch to `Stay in Publishing` to see a targetless handler keep `Publishing.Completed` active instead.",
      note: "Both versions receive Finish; toggle the preset to compare archiving vs. consuming completion in place.",
    },
  ],
  proseSections: [
    {
      id: "who-finished",
      heading: "Reading a terminal Done result",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `State.Done` leaf has no rules of its own, and its schema defines the output value. Once a root `Done` state is entered, read the result from `snapshot.at(Completed)` or directly from `snapshot.value`.",
        },
        {
          _tag: "Paragraph",
          text: "Sending another command to a finished client fails with `InstanceEnded`. The Simulator records `AlreadyTerminal` without advancing the sequence number.",
        },
      ],
    },
    {
      id: "consume-completion",
      heading: "Handling nested completion with State.done",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside `Publishing`, `State.done(this)` fires when `Publishing` completes while `Report` stays running. Its handler can transition to a sibling like `Archived` with `event.value`, or consume the completion in place. Omitting the handler fails chart checks with `StateCompletionNeedsHandler`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "publishing-in-place.ts",
          code: sources.reportAlternate,
          caption: "The targetless handler leaves Publishing.Completed active. Report stays Running.",
        },
        {
          _tag: "Paragraph",
          text: "If you also make `Archived` a root-level `State.Done` state returning `event.value`, one `Finish` command completes both `Publishing` and `Report` in the same macrostep.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Finish the report and find the same summary on the leaf and the root.",
      expected: "Both values read Q4 summary and the status is Done.",
      check: (s) =>
        valueOf(s, "Status") === "Done" &&
        valueOf(s, "Report.value") === "Q4 summary" &&
        valueOf(s, "Completed.value") === "Q4 summary",
    },
    {
      beatId: "beat-3",
      prompt: "Finish publishing and save the summary in the archive.",
      expected: "Archived holds Q4 summary while Report keeps running.",
      check: (s) =>
        s.activePaths.includes("Archived") &&
        valueOf(s, "Status") === "Running" &&
        valueOf(s, "Archived.summary") === "Q4 summary",
    },
    {
      beatId: "beat-3",
      prompt: "Consume the completion without leaving Publishing.",
      expected: "Publishing.Completed keeps Q4 summary. Report has no terminal value.",
      check: (s) =>
        s.activePaths.includes("Publishing.Completed") &&
        valueOf(s, "Completed.value") === "Q4 summary" &&
        valueOf(s, "Report.value") === "None",
    },
  ],
})
