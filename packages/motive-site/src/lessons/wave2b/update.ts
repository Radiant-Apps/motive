import type { Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as bare from "./charts/update01.js"
import * as patch from "./charts/update02.js"
import * as fold from "./charts/update03.js"
import { foldFirst } from "./comparisons.js"
import { sources } from "./sources.js"
import { send, start } from "./trials.js"

function sign(
  model: typeof bare | typeof patch | typeof fold,
  chart: Statechart.AnyStatechart,
  source: string,
  focus: string,
) {
  const presets = [action("platform", "Platform 4", "preset"), action("boarding", "Now boarding", "preset")]
  const createRuntime = experiment(
    () => ({ run: start(chart), comparison: "" }),
    ({ run, comparison }) => {
      const state = Option.getOrThrow(run.snapshot.at(model.Sign))
      return evidence(
        run,
        [...presets, ...(model === fold ? [action("reverse", "Compare reversed updates", "preset")] : [])],
        [
          readout("Sign.message", state.message),
          readout("Sign.revision", state.revision),
          readout("Sign.foldedMessage", JSON.stringify(state.foldedMessage)),
          ...(comparison ? [readout("Reversed foldedMessage", JSON.stringify(comparison))] : []),
        ],
      )
    },
    ({ run }, id) => {
      const message = id === "boarding" ? "Now boarding" : "Platform 4"
      const compare = id === "reverse"
      return {
        run: send(compare ? start(chart) : run, model.ChangeMessage.make({ message })),
        comparison: compare ? foldFirst(message) : "",
      }
    },
  )
  return { chart, source, focus: [focus], createRuntime, presets }
}

export const update = defineLesson({
  id: "actions/update",
  title: ".update",
  examplePrefix: "update",
  deck: "Patch fields on an active state with .update(State, ...) and chain sequential updates in authored order.",
  summary:
    "Update Sign.message from ChangeMessage, then see how a second .update() in the same chain reads the newly patched value.",
  keywords: ["Sign", "ChangeMessage", "patch", "fold", "revision", "order"],
  symbols: [".update", "target", "Query.gen"],
  diagnostics: [
    "UpdateTargetMustBeActive",
    "UpdateTargetMustRemainActive",
    "ExactConstructorInputRequired",
  ],
  beats: [
    {
      ...sign(bare, bare.SignChart, sources.update01, "on(ChangeMessage)"),
      title: "Handling an event does not auto-copy fields",
      body: "Click `Platform 4`. Even though `ChangeMessage` and `Sign` both have a `message` field, bare `on(ChangeMessage)` commits `Handled` without changing `Sign.message`.",
    },
    {
      ...sign(patch, patch.SignChart, sources.update02, "message: event.message"),
      title: "Patch a single field with .update()",
      body: "Send both announcements. `.update(Sign, ({ event }) => ({ message: event.message }))` patches only `message`, leaving `revision` and `foldedMessage` unchanged.",
    },
    {
      ...sign(fold, fold.SignChart, sources.update03, "foldedMessage: target.message"),
      title: "Sequential .update() calls see earlier patches",
      body: "Click `Platform 4`. The second `.update` reads `target.message` after the first write and increments `revision`. Click `Compare reversed updates` to compare against copying `target.message` before patching it.",
      note: 'The main sign always runs patch-then-copy (`"Platform 4"`); `Reversed foldedMessage` shows copy-then-patch (`"Welcome"`).',
    },
  ],
  proseSections: [
    {
      id: "patch-owner",
      heading: "Which states can .update() patch",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The first argument to `.update()` must be a state that is active and stays active across the transition, and TypeScript checks the returned fields against its schema. Store shared mutable data on an ancestor that survives child transitions.",
        },
        {
          _tag: "Paragraph",
          text: "`.update()` works on targetless handlers, targeted transitions, `entry()`, and `exit()`. Pass a `Query.gen` when the new field values depend on multiple states.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Compare both orders on fresh signs.",
      expected: "The displayed order records Platform 4 at revision 1. The reversed order records Welcome.",
      check: (s) =>
        valueOf(s, "Sign.revision") === "1" &&
        valueOf(s, "Sign.foldedMessage") === '"Platform 4"' &&
        valueOf(s, "Reversed foldedMessage") === '"Welcome"',
    },
  ],
})
