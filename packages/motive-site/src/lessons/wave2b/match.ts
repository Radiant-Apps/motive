import type { Statechart } from "@radiantops/motive"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, restoredFrame, valueOf } from "../runtime.js"
import * as guarded from "./charts/match01.js"
import * as ordered from "./charts/match02.js"
import { accessFirst } from "./comparisons.js"
import { sources } from "./sources.js"
import { send, start } from "./trials.js"

const swapped = accessFirst()
function keypad(chart: Statechart.AnyStatechart, total: boolean) {
  const presets = (total ? ["0000", "1234", "9999"] : ["0000", "1234"]).map((code) =>
    action(code, "Enter " + code, "preset"),
  )
  const createRuntime = experiment(
    () => ({ run: start(chart), reversed: false, code: "" }),
    ({ run, reversed, code }) => {
      const locked = run.snapshot.configuration.includes("Locked")
      const view = evidence(
        run,
        [
          ...presets.map((item) => ({ ...item, enabled: locked })),
          ...(total
            ? [
                action("NewAttempt", "New attempt", "send", !locked),
                action("swap", "Swap order and retry", "preset", !!code),
              ]
            : []),
        ],
        [
          readout("Code", code || "None"),
          readout("First branch", total && !reversed ? "Maintenance" : "Access"),
          readout("Result", run.snapshot.configuration.at(-1)!),
        ],
      )
      if (reversed) restoredFrame(swapped, view.trace.at(-1)!)
      return view
    },
    ({ run, reversed, code }, id) => {
      if (id === "NewAttempt") return { run: send(run, ordered.NewAttempt.make({})), reversed, code: "" }
      if (id === "swap") {
        const fresh = start(reversed ? chart : swapped)
        return { run: send(fresh, ordered.EnterCode.make({ code })), reversed: !reversed, code }
      }
      const event = total ? ordered.EnterCode : guarded.EnterCode
      return { run: send(run, event.make({ code: id })), reversed, code: id }
    },
  )
  return { chart, presets, createRuntime }
}

export const match = defineLesson({
  id: "events-and-transitions/match",
  title: "match",
  examplePrefix: "match",
  deck: "Branch exhaustively on a single event with match, ordered guards, and an .orElse or .exhaustive() close.",
  summary:
    "Compare an unanswered guard failure against an explicit Denied fallback, then reverse two overlapping guards.",
  keywords: ["Keypad", "EnterCode", "fallback", "priority", "guard", "totality"],
  symbols: ["match.when", "match.tag", ".orElse", ".exhaustive"],
  diagnostics: ["MatchMustBeExhaustive", "BranchesMustBeTotal"],
  beats: [
    {
      ...keypad(guarded.KeypadChart, false),
      source: sources.match01,
      focus: [".when("],
      guardLabels: { "Locked#0": 'event.code === "1234"' },
      title: "A single guard refuses non-matching codes",
      body: "Send `0000`. The guard returns false, so the event is refused and the keypad stays `Locked` instead of moving to `Denied`. Send `1234` to unlock.",
    },
    {
      ...keypad(ordered.KeypadChart, true),
      source: sources.match02,
      focus: ["on(EnterCode, ({ match })", ".orElse("],
      title: "Cover every code with match and .orElse",
      body: "`0000` now transitions to `Denied` via `.orElse`. Click `New attempt` and send `9999`, which passes both guards: only the first matching branch runs. Click `Swap order and retry` to see the opposite branch win.",
      note: "`1234` passes only the access guard, so swapping branch order does not change its outcome.",
    },
  ],
  proseSections: [
    {
      id: "total-coverage",
      heading: "Closing a match with .orElse or .exhaustive()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A single `on(Event, ({ match }) => ...)` builder handles every branch in order. Each branch receives `then` to transition, stay put, or run actions, and `.orElse(...)` handles all remaining inputs so even a denial returns `Handled`.",
        },
        {
          _tag: "Paragraph",
          text: "For discriminated unions, `match.tag` narrows out handled cases until `.exhaustive()` verifies full coverage. Omitting a union case triggers `MatchMustBeExhaustive`, and leaving a match unclosed triggers `BranchesMustBeTotal`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Try 9999, then swap the branch order.",
      expected: "The access branch goes first and the same code now opens the lock.",
      check: (s) =>
        valueOf(s, "Code") === "9999" &&
        valueOf(s, "First branch") === "Access" &&
        s.activePaths.includes("Unlocked"),
    },
  ],
})
