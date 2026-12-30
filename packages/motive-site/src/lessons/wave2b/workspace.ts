import type { Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, observed, readout, valueOf } from "../runtime.js"
import * as retained from "./charts/reenter01.js"
import * as restarted from "./charts/reenter02.js"
import { sources } from "./sources.js"
import { paths, send, start, timer } from "./trials.js"

type Model = typeof retained | typeof restarted
function workspace(model: Model, chart: Statechart.AnyStatechart, source: string, focus: string) {
  const createRuntime = experiment(
    () => start(chart, { DraftTimer: "5 minutes" }),
    (run) => {
      const draft = Option.getOrThrow(run.snapshot.at(model.Workspace)).draft
      const entries = Option.getOrThrow(run.snapshot.at(model.Editor)).entries
      return evidence(
        run,
        [action("SaveDraft", "Save Q3 plan"), action("SelectProfile", "Select Profile")],
        [
          readout("Workspace.draft", JSON.stringify(draft)),
          readout("Workspace entries", entries),
          readout("Exited", paths(run, "exits")),
          ...timer(run, "DraftTimer"),
          readout("Entered", paths(run, "entries")),
        ],
      )
    },
    (run, id) =>
      send(
        run,
        id === "SaveDraft" ? model.SaveDraft.make({ draft: "Q3 plan" }) : model.SelectProfile.make({}),
      ),
  )
  return { chart, source, focus: [focus], createRuntime }
}

export const reenter = defineLesson({
  id: "events-and-transitions/reenter",
  title: ".reenter",
  examplePrefix: "reenter",
  deck: "Add .reenter() to a self or descendant transition when you want to reset the parent’s fields and timers.",
  summary:
    "Compare an ordinary internal transition with .reenter() by checking Workspace.draft, entry count, and DraftTimer.",
  keywords: ["Workspace", "DraftTimer", "restart", "lifetime", "reentry"],
  symbols: [".reenter", "entry", "arm", "Schema.withConstructorDefault"],
  diagnostics: [
    "ReentryNeedsTarget",
    "ReentryMustTargetSourceOrDescendant",
    "ReentryNeedsProducer",
    "ReenterOnce",
    "UpdateTargetMustRemainActive",
  ],
  beats: [
    {
      ...workspace(retained, retained.EditorChart, sources.reenter01, "on(SelectProfile, Profile)"),
      title: "Default transition keeps Workspace active",
      body: 'Click `Save Q3 plan`, then `Select Profile`. `Workspace` does not exit or re-enter, so `Workspace.draft` stays `"Q3 plan"` and `Workspace entries` stays `1`.',
    },
    {
      ...workspace(restarted, restarted.EditorChart, sources.reenter02, ".reenter()"),
      title: "Exit and re-enter Workspace with .reenter()",
      body: 'Repeat with `.reenter()`. Now `Workspace` exits and re-enters, resetting `draft` to `""`, replacing `DraftTimer`, and incrementing `Workspace entries` to `2`.',
      note: "The entry counter lives on `Editor` so it persists across `Workspace` restarts.",
    },
  ],
  proseSections: [
    {
      id: "restart-scope",
      heading: "When to use .reenter() vs. .update()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.reenter()` applies only to transitions targeting the source state or a descendant (targetless rules cannot re-enter). Supply a producer if the re-entered state has required fields without defaults, and do not `.update()` a state that the same transition exits.",
        },
        {
          _tag: "Paragraph",
          text: "For a self-target, pass the producer directly to `on`. For a descendant target, pair the source with its producer. For example, if `Workspace` requires a fresh draft, use `on(Reset, Profile, [[Workspace, makeWorkspace]] as const).reenter()`.",
        },
        {
          _tag: "Paragraph",
          text: "Use `.reenter()` when you want to cancel and restart timers, activities, children, and resource bindings on that state. If you only want to clear a text field, use `.update()` instead.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Save Q3 plan before restarting the workspace.",
      expected: "Profile opens with an empty draft, two entries and a replacement timer.",
      check: (s) =>
        observed(s, "SaveDraft", "Handled") &&
        s.activePaths.includes("Workspace.Profile") &&
        valueOf(s, "Workspace.draft") === '""' &&
        valueOf(s, "Workspace entries") === "2" &&
        valueOf(s, "Timer lifetime") === "Replaced",
    },
  ],
})
