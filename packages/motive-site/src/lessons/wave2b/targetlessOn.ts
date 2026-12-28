import type { Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, observed, readout, valueOf } from "../runtime.js"
import * as silent from "./charts/targetlessOn01.js"
import * as listening from "./charts/targetlessOn02.js"
import { selfTarget } from "./comparisons.js"
import { sources } from "./sources.js"
import { refEnd, send, start, timer, type Run } from "./trials.js"

type Model = typeof silent | typeof listening
function connect(model: Model) {
  return start(model.ConnectionChart, { Keepalive: "1 minute" })
}
function trial(model: Model) {
  const streaming = send(connect(model), model.StartStream.make({}))
  const run = send(streaming, model.Heartbeat.make({}))
  return { run, entries: Option.getOrThrow(run.snapshot.at(model.Connection)).entries }
}
function summary(label: string, { run, entries }: { run: Run; entries: number }) {
  const before = run.trace.at(-2)!.step!.snapshot
  const after = run.snapshot
  const fields = [
    run.trace.at(-1)!.step!.outcome,
    "seq " + before.seq + " → " + after.seq,
    after.configuration.at(-1),
    "entries " + entries,
    before.timers[0]!.ref === after.timers[0]!.ref
      ? "same ref " + refEnd(after.timers[0]!.ref)
      : "new ref " + refEnd(after.timers[0]!.ref),
  ]
  return readout(label, fields.join(" · "))
}

function connection(model: Model, chart: Statechart.AnyStatechart) {
  const compare = model === listening
  const createRuntime = experiment(
    () => ({ run: connect(model), comparisons: [] as ReturnType<typeof summary>[] }),
    ({ run, comparisons }) =>
      evidence(
        run,
        [
          action("Heartbeat"),
          action(
            "StartStream",
            "Start stream",
            "send",
            run.snapshot.configuration.includes("Connected.Idle"),
          ),
          ...(compare ? [action("compare", "Compare four heartbeats", "preset")] : []),
        ],
        [
          ...comparisons,
          readout("Child", run.snapshot.configuration.at(-1)!),
          readout("Connected entries", Option.getOrThrow(run.snapshot.at(model.Connection)).entries),
          ...timer(run, "Keepalive"),
        ],
      ),
    ({ run }, id) => {
      if (id === "compare") {
        const here = trial(listening)
        return {
          run: here.run,
          comparisons: [
            summary("No active listener", trial(silent)),
            summary("Targetless", here),
            summary("Self-target", selfTarget(false)),
            summary("Self-target with reentry", selfTarget(true)),
          ],
        }
      }
      return {
        run: send(run, id === "Heartbeat" ? model.Heartbeat.make({}) : model.StartStream.make({})),
        comparisons: [],
      }
    },
  )
  return { chart, createRuntime }
}

export const targetlessOn = defineLesson({
  id: "events-and-transitions/targetless-on",
  title: "Targetless on",
  examplePrefix: "targetless-on",
  deck: "Handle an event in place with targetless on(Event) so active child states and timers keep running untouched.",
  summary:
    "Compare refusal, targetless on(Heartbeat), self-targeting, and .reenter() on an active streaming connection.",
  keywords: ["Heartbeat", "Connection", "Keepalive", "self-target", "targetless", "timer"],
  symbols: ["on", ".reenter", "Timer.relative", "arm"],
  diagnostics: ["AcceptedEventMustBelongToChart"],
  beats: [
    {
      ...connection(silent, silent.ConnectionChart),
      source: sources.targetlessOn01,
      focus: ["class Connected", "arm(Keepalive)"],
      title: "No active listener refuses Heartbeat",
      body: "Send `Heartbeat`. Because only `Disconnected` listens for it while the connection is active, the event is refused and the sequence, child state, and timer do not change.",
    },
    {
      ...connection(listening, listening.ConnectionChart),
      source: sources.targetlessOn02,
      focus: ["on(Heartbeat)"],
      title: "Handle Heartbeat in place",
      body: "Click `Start stream`, then send `Heartbeat` twice. Bare `on(Heartbeat)` commits a `Handled` step without leaving `Streaming` or restarting the `Keepalive` timer.",
      note: "Click `Compare four heartbeats` to run the same event against all four transition styles side by side.",
    },
  ],
  proseSections: [
    {
      id: "self-target",
      heading: "Targetless vs. self-target vs. .reenter()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Targeting `Connected` (`on(Heartbeat, Connected)`) keeps `Connected` active but re-enters its initial child (`Idle`), interrupting `Streaming`. Adding `.reenter()` exits and re-enters `Connected` itself, incrementing `entries` and arming a fresh `Keepalive` timer.",
        },
        {
          _tag: "Paragraph",
          text: "A targetless `on(Event)` can still run `.update`, `.raise`, or `.emit` without changing the active state.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Handle two heartbeats while streaming.",
      expected:
        "`Connected.Streaming` stays active with `Connected entries` at `1` and the original `Keepalive` timer.",
      check: (s) =>
        s.activePaths.includes("Connected.Streaming") &&
        observed(s, "StartStream", "Handled") &&
        s.trace.slice(-2).every((row) => row.trigger === "Heartbeat" && row.outcome === "Handled") &&
        valueOf(s, "Connected entries") === "1" &&
        valueOf(s, "Timer lifetime") === "Original",
    },
  ],
})
