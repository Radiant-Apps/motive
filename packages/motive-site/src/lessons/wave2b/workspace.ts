import type { Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, observed, readout, valueOf } from "../runtime.js"
import * as sibling from "./charts/internalDescendantTransitions01.js"
import * as parent from "./charts/internalDescendantTransitions02.js"
import * as retained from "./charts/reenter01.js"
import * as restarted from "./charts/reenter02.js"
import { sources } from "./sources.js"
import { paths, send, start, timer } from "./trials.js"

type Model = typeof sibling | typeof parent | typeof retained | typeof restarted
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

export const internalDescendantTransitions = defineLesson({
  id: "events-and-transitions/internal-descendant-transitions",
  title: "Internal Descendant Transitions",
  examplePrefix: "internal-descendant-transitions",
  deck: "Target a descendant from its compound parent to switch child states without exiting the parent or its timers.",
  summary:
    "Move SelectProfile from Overview onto Workspace and see the parent draft and DraftTimer stay intact.",
  keywords: ["Workspace", "Profile", "Overview", "sibling", "ancestor", "retained", "draft"],
  symbols: ["on", "States.make", "arm"],
  diagnostics: [],
  beats: [
    {
      ...workspace(
        sibling,
        sibling.EditorChart,
        sources.internalDescendantTransitions01,
        "on(SelectProfile, Profile)",
      ),
      title: "Navigate from a single child state",
      body: "Click `Save Q3 plan`, then `Select Profile`. Only `Overview` exits, so `Workspace` keeps its draft and timer. Clicking `Select Profile` again is refused because only `Overview` handled it.",
    },
    {
      ...workspace(
        parent,
        parent.EditorChart,
        sources.internalDescendantTransitions02,
        "on(SelectProfile, Profile)",
      ),
      title: "Attach the rule to Workspace",
      body: "Move `on(SelectProfile, Profile)` onto `Workspace` so it works from either tab. Check `Exited` and `DraftTimer`: `Workspace` stays active while only its child transitions.",
      note: "Active leaf rules take priority over ancestor rules; put shared navigation on the nearest common parent.",
    },
  ],
  proseSections: [
    {
      id: "internal-domain",
      heading: "Why compound-to-descendant transitions are internal by default",
      blocks: [
        {
          _tag: "Paragraph",
          text: "“Internal” refers to which states exit, not whether the event is public. When a `State.Compound` targets one of its own descendants, Motive keeps that compound state active and transitions only beneath it (a `State.Parallel` source computes its transition domain differently).",
        },
        {
          _tag: "Paragraph",
          text: "Because `Workspace` is not exited, its fields, `DraftTimer`, activities, child charts, and resources keep running uninterrupted.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Save the draft and select Profile twice.",
      expected: "Both selections succeed. Workspace keeps Q3 plan and its original timer.",
      check: (s) =>
        s.trace
          .slice(-3)
          .map((row) => row.trigger)
          .join(",") === "SaveDraft,SelectProfile,SelectProfile" &&
        s.trace.slice(-2).every((row) => row.outcome === "Handled") &&
        valueOf(s, "Workspace.draft") === '"Q3 plan"' &&
        valueOf(s, "Timer lifetime") === "Original",
    },
  ],
})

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
