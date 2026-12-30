import { comparison, recovery } from "../../demos/simulation/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { DoorChart } from "./charts/door.js"
import { sources } from "./sources.js"
import { door, start, branch, inspect, fork } from "./simulationSources.js"

const { lesson } = defineLesson({
  id: "run-and-observe/simulation-and-trace",
  title: "Simulation & Trace",
  pageLayout: "reference",
  examplePrefix: "simulation-and-trace",
  beats: [],
  exercises: [],
  deck: "If you want to exercise a state machine without wiring an engine, a database, or fake timers, `Simulator.make` runs the same synchronous kernel as the live engines with a virtual clock and no I/O.",
  summary:
    "Save a simulator, close a door by hand or let AutoLock fire, then compare the winning rules, planned work and deadlines after a fork or crash.",
  keywords: ["virtual clock", "Door", "immutable", "Workbench", "fork", "crash", "timer", "trace"],
  symbols: [
    "Simulator.make",
    "Simulator.TraceEntry",
    "Simulator.fromSnapshot",
    "Result",
    "Kernel.Decision",
    "sim.crash",
    "Selection.option",
  ],
  diagnostics: [
    "Unhandled",
    "Refused",
    "AlreadyTerminal",
    "Noop",
    "Stale",
    "CannotReverseClock",
    "SimulatorDefect",
    "SnapshotMustBelongToChart",
    "InvalidConfiguration",
  ],
  proseSections: [
    {
      id: "inspect-and-branch",
      headingAlias: "beat-1",
      heading: "Starting a simulator and inspecting snapshot, clock, and trace",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You don’t pass a `toLayer` or bind Activity or emit handlers. Pass the compiled state machine plus whatever startup `input` and `timers` bindings it declares. Here the door starts closed. Unlocking it arms `AutoLock` for ten seconds.",
        },
        {
          _tag: "Code",
          filename: "simulation-door.ts",
          language: "ts",
          foldLabel: "Door states, rules and timer",
          code: door,
        },
        { _tag: "Code", filename: "start-door.ts", language: "ts", code: start },
        {
          _tag: "Paragraph",
          text: "`Simulator.make` returns an `Effect`. Here we run it synchronously to get a frozen simulator value. If you omit `startAt`, the clock starts at epoch `0`. The instance `name` defaults to `chart.name`. Invalid input, an open Resource requirement or a missing binding for a timer armed at startup can fail the Effect.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`sim.snapshot`",
              detail:
                "is the same immutable `Snapshot.Frame` you get from a live client. Inspect `_tag`, `seq`, `configuration`, `timers` and `activities`. Read the open door’s fields with `sim.snapshot.at(Open)` or pass the frame straight into `Selection.option(selection, sim.snapshot)`.",
            },
            {
              lead: "`sim.now`",
              detail:
                "is the virtual clock as a `DateTime.Utc`. It never moves on its own. Only `advance` and `advanceTo` move it.",
            },
            {
              lead: "`sim.trace`",
              detail:
                'is the ordered log for this branch. It already holds the boot entry (`op: "make"`, `outcome: "Step"`, `step.snapshot.seq: 1`), plus any automatic settlement rows if boot woke or published local work.',
            },
            {
              lead: "`sim.pendingPublications`",
              detail:
                'stays empty unless you opt into `publication: "manual"` to hold Resource outputs before confirming them with `confirmPublication`.',
            },
          ],
        },
      ],
    },
    {
      id: "branch-outcomes",
      headingAlias: "beat-2",
      heading: "Branching two outcomes from one saved simulator",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every operation on a simulator is synchronous and immutable. It returns a `Result`. Save the simulator after `Unlock` puts the door in `Open #2`, then drive competing paths directly from `opened`.",
        },
        { _tag: "Code", filename: "branch-door.ts", language: "ts", code: branch },
        {
          _tag: "Paragraph",
          text: "`opened` is still `Open #2` at `09:00:00Z` with `trace.length === 2`. Neither branch touches it. Expand the last entry on each side to see which rule won and what it planned.",
        },
        comparison,
        {
          _tag: "Paragraph",
          text: "Both branches land in `Closed #3`. If a test only checked `snapshot.configuration` and `snapshot.seq`, the outcomes would look identical. The trace separates them immediately.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`manualClose`",
              detail:
                "records `send` at `09:00:00Z`. The winning rule is `Open#0`, `on(Close, Closed)`. Its plan stops `AutoLock` without emitting anything.",
            },
            {
              lead: "`timedClose`",
              detail:
                'records `advance` from `09:00:00Z` to `09:00:10Z`. The winning rule is `Open#1`, `on(AutoLock.Done, Closed)`. Its plan includes `Emit(AutoLocked)` with `badge: "B-12"` and `Stop(AutoLock)`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Now send `Close` again. The call succeeds even though the door is already closed. Compare that with trying to rewind the clock. A successful call hands you a new simulator. A failed call gives you an error and leaves no trace entry.",
        },
        {
          _tag: "Table",
          headers: ["Result", "What you can assert"],
          rows: [
            [
              "`Success · Step`",
              "The kernel committed. Read the new sequence number from `step.snapshot.seq`.",
            ],
            [
              "`Success · Unhandled`",
              "The event was accepted by the schema, but no active state had an enabled rule. `entry.event` records the command. The kernel returned `Refused` with `committed: false` and `microsteps: 0`.",
            ],
            [
              "`Success · AlreadyTerminal`",
              "You called `send` or `interrupt` after `Done`, `Error`, `Escalated`, `Interrupted` or `Cancelled`. The kernel returned `AlreadyTerminal` with `committed: false`.",
            ],
            [
              "`Success · Noop`",
              "No timer came due during `advance` or `advanceTo`. The clock moves to `to` without a kernel decision. `crash()` also records `Noop`, keeping the clock where it was.",
            ],
            [
              "`Success · Stale`",
              "Fire the saved timer ref after closing the door (`NotArmed`), then unlock it and try that ref again (`Superseded`). Activity and child replies or publication confirmations can also arrive too late.",
            ],
            [
              "`Failure`",
              "`advanceTo` before `sim.now` fails with `CannotReverseClock`. Sending a raw `Unlock` with an empty badge fails with `SimulatorDefect` here. Its detail reports that schema validation failed.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For a successful call that commits nothing, the snapshot is the very same reference and `seq` stays put. For `Result.Failure`, inspect the `Violation` or `Schema.SchemaError` directly. Use `Result.getOrThrow` only where a failure should stop your test.",
        },
        {
          _tag: "Paragraph",
          text: "A tag outside `chart.accepts` fails with `EventTagMustBelongToChartAlphabet`. If a bare event matches several namespaced addresses, use `Namespace.prepare` to disambiguate it after `AmbiguousEventAddress`. Missing timer bindings and thrown guards can surface as `SimulatorDefect`. A single advance allows up to 256 timer firings (`CascadeLimitExceeded`), and a macrostep allows up to 256 microsteps (`MicrostepLimitExceeded`).",
        },
      ],
    },
    {
      id: "entries",
      heading: "Reading Simulator.TraceEntry",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start with `entry.outcome`. If the kernel evaluated the call, open `entry.step` to see its decision. One advance can add several entries as timers come due.",
        },
        {
          _tag: "Table",
          headers: ["Field", "What it records"],
          rows: [
            ["`op`", "The operation, for example `make`, `send`, `advance` or `crash`."],
            [
              "`from`, `to`",
              "Virtual instants in epoch milliseconds. Several operations can happen at the same instant.",
            ],
            ["`outcome`", "`Step`, `Unhandled`, `AlreadyTerminal`, `Noop` or `Stale`."],
            ["`reason`", "For a stale injection, `NotArmed` or `Superseded`."],
            ["`event`", "The event passed to the kernel, when present."],
            ["`publication`", "The pending Resource publication being confirmed, when present."],
            ["`cause`", "An optional Effect `Cause`. A rejected call doesn’t add a row here."],
            [
              "`step`",
              "The optional `Kernel.Decision`, including `outcome`, `committed`, `meta`, `snapshot`, `microsteps`, `plan`, `family` and `trace`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "On a `Refused` or `AlreadyTerminal` decision, `step.meta.seq` shows the candidate sequence, `before.seq + 1`. The actual frame at `step.snapshot` stays at `before.seq`. Try the second `Close` above and you’ll see `4` proposed while the door stays at `#3`.",
        },
        {
          _tag: "Paragraph",
          text: "`step.plan` lists the work the decision calls for. `step.family` records membership changes. For the rule that won, look inside `step.trace`. Each microstep’s `exits`, `entries` and `winners[i].source` are numeric node indices. Look up the path in `snapshot.program.nodes` and pair it with the rule’s `position` and, for a `match`, its `branch`.",
        },
        { _tag: "Code", filename: "trace-rules.ts", language: "ts", code: inspect },
      ],
    },
    {
      id: "fork-vs-crash",
      headingAlias: "beat-3",
      heading: "Forking a retained snapshot vs. crash recovery",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose the door has been open for six seconds. `AutoLock` is due at `09:00:10Z`, four seconds from now. You can recover the simulator at that checkpoint or start a fresh simulation from its snapshot. Advance both clocks by four seconds, then send `Close` to both.",
        },
        recovery,
        { _tag: "Code", filename: "fork-door.ts", language: "ts", code: fork },
        {
          _tag: "Paragraph",
          text: "`mid.crash()` keeps the exact snapshot reference, the clock at `09:00:06Z` and the committed `09:00:10Z` deadline. It keeps the trace and appends `crash · Noop`. It also bumps `ownerEpoch`. Delivering an in-flight Activity result after the crash runs a synthetic `Begin` step under the new epoch before settling.",
        },
        {
          _tag: "Paragraph",
          text: "`Simulator.fromSnapshot` validates the frame against the compiled state machine. A mismatch can fail with `SnapshotMustBelongToChart` or `InvalidConfiguration`. The fork keeps the state data and `seq`, clears `trace` to `[]` and resolves running timers again from `startAt`.",
        },
        {
          _tag: "Paragraph",
          text: "Because `AutoLock` is a `Timer.relative`, its full ten seconds start over at `09:00:06Z`. At `09:00:10Z` the recovered door is closed, while the fork has six seconds left and still accepts `Close`. Reset and advance by four seconds, then six more, to see the fork close at `09:00:16Z`.",
        },
        {
          _tag: "Paragraph",
          text: "Omit `startAt` and the fork starts at epoch `0` with `AutoLock` due at `00:00:10Z`. An absolute timer re-evaluates its binding to the UTC instant it returns. Workbench’s `Fork Here` uses `Simulator.fromSnapshot` to explore a retained snapshot without carrying over old history or touching the running instance.",
        },
        {
          _tag: "Paragraph",
          text: "Use `Simulator` for rules, guards, typestate reads, virtual timers, manual Resource publication and simulated owner loss. You can inject outcomes with `resolve`, `reject`, `resolveChild` and `rejectChild`. `reject` injects the final `Cause` directly. The simulator doesn’t run Activity or emit handlers, async codecs or live `Retry` schedules. Move to a real engine Layer with `TestClock` for handler execution, retry backoff, storage transactions or transport framing. See [Testing, Simulation, and Conformance](/docs/understand/testing-simulation-and-conformance).",
        },
      ],
    },
  ],
  applicationsHeading: "Go further",
  applications: [
    {
      title: "Virtual Time",
      body: "Fire a timer early or follow the order in which tied deadlines fire.",
      href: "/docs/run-and-observe/virtual-time",
    },
    {
      title: "Activity & Child Outcomes",
      body: "Decide how an Activity or a child state machine ends without running a handler.",
      href: "/docs/run-and-observe/activity-and-child-outcomes",
    },
    {
      title: "Model Checking",
      body: "Explore reachable states within your bounds and get a trace when a rule fails.",
      href: "/docs/run-and-observe/model-checking",
    },
  ],
})

// These bookmarked programs use the original door. Their return links target the heading aliases.
export const simulationAndTrace: PublishedLesson = {
  lesson,
  examples: [
    "Inspect snapshot, clock, and trace",
    "Branch two outcomes from one saved simulator",
    "Fork from a retained snapshot",
  ].map((title, i) => {
    const id = "simulation-and-trace-0" + (i + 1)
    return {
      id,
      lessonId: lesson.id,
      lessonAnchor: "beat-" + (i + 1),
      title: lesson.title + " · " + title,
      filename: id + ".ts",
      mode: "browser",
      chart: DoorChart,
      sourceCode: sources.door,
      summary: "Send OpenDoor and use Diff to see what changed in Door.",
    }
  }),
}
