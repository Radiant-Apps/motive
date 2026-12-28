import type { Statechart } from "@radiantops/motive"
import { defineLesson } from "../authoring.js"
import { observed, switches } from "../runtime.js"
import { DoorChart as inactive } from "./charts/on01.js"
import { DoorChart as active } from "./charts/on02.js"
import { sources } from "./sources.js"

function door(chart: Statechart.AnyStatechart, source: string, ...focus: string[]) {
  return { chart, source, focus, createRuntime: switches(chart) }
}

export const on = defineLesson({
  id: "events-and-transitions/on",
  title: "on",
  examplePrefix: "on",
  deck: "Attach event listeners with on(Event, Target) on the active state that should handle the event.",
  summary:
    "Move an UnlockDoor listener from Unlocked to Locked and see why inactive rules produce Refused.",
  keywords: ["Door", "Locked", "Unlocked", "source", "target", "Refused"],
  symbols: ["on", "Rules.of", "accepts", "client.send.UnlockDoor"],
  diagnostics: ["AcceptedEventMustBelongToChart", "ListenerMustHaveSource", "TargetMustBelongToChart"],
  beats: [
    {
      ...door(inactive, sources.on01, "class Locked", "on(UnlockDoor)", "accepts: UnlockDoor"),
      title: "A listener on an inactive state refuses the event",
      body: "`UnlockDoor` is in `accepts`, but its only listener sits on `Unlocked` while the door starts in `Locked`. Sending `UnlockDoor` returns `Refused` and leaves the sequence at `1`.",
    },
    {
      ...door(active, sources.on02, "on(UnlockDoor, Unlocked)"),
      title: "Move the rule to Locked",
      body: "Passing `this` binds the rule to `Locked`, and `on(UnlockDoor, Unlocked)` transitions to `Unlocked`. Sending `UnlockDoor` a second time is refused because `Locked` is no longer active.",
      note: "A client calls `client.send.UnlockDoor()` with no payload, and the instance checks rules on active states only.",
    },
  ],
  proseSections: [
    {
      id: "assembly-checks",
      heading: "Compile-time and chart-assembly checks for on",
      blocks: [
        {
          _tag: "Table",
          headers: ["Change to the chart", "Diagnostic", "Repair"],
          rows: [
            [
              "Delete the only listener",
              "AcceptedEventMustBelongToChart",
              "Give each public event a listener somewhere in the chart.",
            ],
            [
              "Check for unsourced listeners with `issues(chart, { unsourcedListeners: true })`",
              "ListenerMustHaveSource",
              "Keep private events out of `accepts`. Use `.raise` or an Activity send to deliver one internally.",
            ],
            [
              "Remove Unlocked from Door.states but keep the target",
              "TargetMustBelongToChart",
              "Choose a state in this chart’s topology.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Several states can respond to one event with different targets. To make this door reversible, add a separate `LockDoor` command on `Unlocked` that targets `Locked`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Unlock the door and repeat the command.",
      expected: "One handled send and one refusal leave Unlocked active at sequence 2.",
      check: (s) =>
        observed(s, "UnlockDoor", "Handled") &&
        s.trace.at(-1)?.outcome === "Refused" &&
        s.activePaths.includes("Unlocked") &&
        s.seq === 2,
    },
  ],
})
