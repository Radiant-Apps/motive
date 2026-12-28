import { Simulator, type StateRef, type Statechart } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { defineLesson } from "./authoring.js"
import * as open from "./charts/keypad01.js"
import * as inline from "./charts/keypad02.js"
import * as named from "./charts/keypad03.js"
import { action, evidence, experiment, observed, readout } from "./runtime.js"
import { sources } from "./sources/guards.js"

const presets = ["0000", "1234"].map((id) => action(id, `EnterCode("${id}")`, "preset"))

function keypad(
  model: {
    readonly KeypadChart: Statechart.AnyStatechart
    readonly EnterCode: typeof open.EnterCode
    readonly Unlocked: StateRef
  },
  source: string,
  ...focus: string[]
) {
  const chart = model.KeypadChart
  const createRuntime = experiment(
    () => Effect.runSync(Simulator.make(chart)),
    (run) => {
      const event = run.trace.at(-1)?.event
      const unlocked = run.snapshot.at(model.Unlocked)
      return evidence(run, presets, [
        readout("snapshot.at(Unlocked)", unlocked._tag, Option.isSome(unlocked) ? "ok" : "neutral"),
        readout("Last code", Schema.is(model.EnterCode)(event) ? event.code : "None"),
        ...(chart === named.KeypadChart
          ? [readout("Keypad.accessCode", Option.getOrThrow(run.snapshot.at(named.Keypad)).accessCode)]
          : []),
      ])
    },
    (run, code) => Result.getOrThrow(run.send(model.EnterCode.make({ code }))),
  )
  return { chart, source, focus, createRuntime, presets }
}

export const guards = defineLesson({
  id: "events-and-transitions/guards",
  title: "Guards",
  examplePrefix: "keypad",
  deck: "Schema validation checks an event’s shape; guards decide whether a transition is allowed right now.",
  summary: "Send the same wrong code to three keypads to separate schema decoding from transition guards.",
  keywords: ["guard", "Keypad", "EnterCode", "permission", "Refused", "predicate"],
  symbols: ["Query.event", "Query.gen", ".when", "Rules.of", "Schema.TaggedStruct"],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [
    {
      ...keypad(open, sources.keypad01, "code: Schema.String", "on(EnterCode"),
      title: "An unguarded rule accepts any string",
      body: "The schema checks only that `code` is a string, and the rule has no `.when(...)` check. Send `0000` and see that the door still unlocks.",
    },
    {
      ...keypad(inline, sources.keypad02, ".when("),
      guardLabels: { "Locked#0": 'event.code === "1234"' },
      title: "Add an inline guard",
      body: 'Add `.when` to require `event.code === "1234"`. When the guard returns false and no other rule matches, the chart refuses the event.',
    },
    {
      ...keypad(named, sources.keypad03, "Query.event(EnterCode)", "yield* Keypad", ".when(codeMatches)"),
      guardLabels: { "Locked#0": "codeMatches" },
      title: "Compare against state data in a named query",
      body: "Move the check into a named `Query.gen`. Because `Locked` sits inside `Keypad`, the guard can read both `Keypad.accessCode` and the incoming `EnterCode` payload.",
      note: "Reset before trying a new pair of codes. Never store real credentials in durable state; this inline code is only for the example.",
    },
  ],
  proseSections: [
    {
      id: "when-a-guard-fails",
      heading: "How fallback rules work when a guard fails",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If one guard returns false, Motive checks later rules on the same state and then walks up to ancestor states. An event is refused only when no rule anywhere in the active hierarchy is enabled.",
        },
      ],
    },
    {
      id: "put-the-guard-first",
      heading: "Put the guard before the actions it protects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A guard such as `.when(Guard.active(Assigned))` lets the actions after it read `Assigned`. The compiler checks a rule from left to right, so write `.when(...)` first. An action placed before it fails with `StrictReadMustBeProvablyActive`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Try a wrong code before the correct one.",
      expected: "One refusal leaves the sequence untouched, then a handled attempt unlocks the door.",
      check: (s) =>
        observed(s, "EnterCode", "Refused") &&
        s.trace.at(-1)?.outcome === "Handled" &&
        s.activePaths.includes("Unlocked"),
    },
  ],
})
