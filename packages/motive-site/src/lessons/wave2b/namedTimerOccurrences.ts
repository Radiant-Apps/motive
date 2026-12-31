import { DateTime, Option, Result, Schema } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as single from "./charts/namedTimerOccurrences01.js"
import * as pair from "./charts/namedTimerOccurrences02.js"
import { advance, advances, clock, deadline, ms } from "./clock.js"
import { sources } from "./sources.js"
import { refEnd, send, start, type Run } from "./trials.js"

function duration({ input }: { input: unknown }) {
  return Schema.decodeUnknownSync(pair.Deadline.spec.input)(input).milliseconds
}

const one = experiment(
  () => start(single.SessionChart, { Deadline: duration }),
  (run) =>
    evidence(
      run,
      [
        action("BeginWaiting", "Begin waiting", "send", run.snapshot.configuration.includes("Idle")),
        ...advances(run, 1400),
      ],
      [
        ...clock(run),
        deadline(run),
        readout("Deadline ref", run.snapshot.timers[0] ? refEnd(run.snapshot.timers[0].ref) : "None"),
      ],
    ),
  (run, id) => (id === "BeginWaiting" ? send(run, single.BeginWaiting.make({})) : advance(run, id)),
)

const begin = () => start(pair.SessionChart, { Deadline: duration })

function occurrence(run: Run, name: string, fired: boolean) {
  const original = run.trace.find((row) => row.step?.snapshot.timers.length)?.step?.snapshot
  const member = original?.timers.find((timer) => original.program.mounts[timer.mount]!.name === name)
  const live = run.snapshot.timers.some((timer) => timer.ref === member?.ref)
  return [
    readout(name, !member ? "Idle" : live ? "Armed" : fired ? "Fired" : "Canceled"),
    readout(name + " deadline", ms(member?.deadline)),
    readout(name + " ref", member ? refEnd(member.ref) : "None"),
  ]
}

const two = experiment(
  begin,
  (run) => {
    // After exit, read the last committed Waiting snapshot. A canceled
    // Reminder never got to set its flag, even if both timers are gone.
    const last = run.trace.findLast((row) => row.step?.snapshot.configuration.includes("Waiting"))
    const waiting = last?.step && Option.getOrUndefined(last.step.snapshot.at(pair.Waiting))
    const expired = run.snapshot.configuration.includes("Expired")
    return evidence(
      run,
      [
        action("BeginWaiting", "Start 800 / 1900 ms", "preset"),
        action("swap", "Swap deadlines", "preset"),
        action("800", "Advance to 800 ms", "advance", !!waiting && DateTime.toEpochMillis(run.now) < 800),
        action(
          "1900",
          "Advance to 1900 ms",
          "advance",
          !!waiting && DateTime.toEpochMillis(run.now) < 1900,
        ),
      ],
      [
        ...clock(run),
        readout("Last Waiting.reminded", waiting ? String(waiting.reminded) : "Absent"),
        ...occurrence(run, "Reminder", waiting?.reminded === true),
        ...occurrence(run, "Expiration", expired),
      ],
    )
  },
  (run, id) => {
    if (id === "BeginWaiting" || id === "swap")
      return send(
        begin(),
        pair.BeginWaiting.make({
          reminderMs: id === "swap" ? 1900 : 800,
          expirationMs: id === "swap" ? 800 : 1900,
        }),
      )
    return Result.getOrThrow(run.advanceTo(DateTime.makeUnsafe(Number(id))))
  },
)

export const namedTimerOccurrences = defineLesson({
  id: "time/named-timer-occurrences",
  title: "Named Timer occurrences",
  examplePrefix: "named-timer-occurrences",
  deck: "Reuse one Timer definition across multiple concurrent deadlines using .as(name).",
  summary:
    "Arm Reminder and Expiration from one Deadline definition, then swap their delays to see the earlier expiration cancel the reminder.",
  keywords: ["Reminder", "Expiration", "Deadline", "reminded", "occurrence", "binding"],
  symbols: ["Timer.relative", ".as", "arm", "run.advanceTo"],
  diagnostics: [],
  beats: [
    {
      chart: single.SessionChart,
      createRuntime: one,
      source: sources.namedTimerOccurrences01,
      focus: ["arm(Deadline"],
      title: "Single unaliased timer",
      body: "Click `Begin waiting`, then advance `1400 ms`. Arming `Deadline` directly gives the state one timer occurrence with a single `Deadline.Done` handler.",
    },
    {
      chart: pair.SessionChart,
      createRuntime: two,
      source: sources.namedTimerOccurrences02,
      focus: ["arm(Reminder", "arm(Expiration", "on(Reminder.Done)"],
      title: "Two named deadlines on one state",
      body: "Click `Start 800 / 1900 ms` and advance to `800 ms` (`Reminder` fires and sets `reminded: true`), then `1900 ms` (`Expiration` fires). Now click `Swap deadlines` and advance to `800 ms`: `Expiration` fires first and leaving `Waiting` cancels `Reminder`.",
      note: "Each preset starts a fresh session. `Last Waiting.reminded` records whether `Reminder` fired before `Waiting` exited.",
    },
  ],
  proseSections: [
    {
      id: "names",
      heading: "How .as() aliases share a binding",
      blocks: [
        {
          _tag: "Paragraph",
          text: '`Deadline.as("Reminder")` and `Deadline.as("Expiration")` share one input schema and one `Deadline` timer binding. Each `arm(...)` call supplies its own delay and gets its own runtime ref and `.Done` handler. Aliases must be non-empty, distinct from the base tag, and contain no dots.',
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Swap the deadlines so Expiration fires before Reminder.",
      expected:
        "`Expiration` is `Fired`, `Reminder` is `Canceled`, and `Last Waiting.reminded` is `false`.",
      check: (s) =>
        valueOf(s, "Expiration") === "Fired" &&
        valueOf(s, "Reminder") === "Canceled" &&
        valueOf(s, "Last Waiting.reminded") === "false",
    },
  ],
})
