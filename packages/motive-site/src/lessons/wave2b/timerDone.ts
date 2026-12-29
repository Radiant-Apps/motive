import { timerDoneExplorable } from "../../demos/TimerDoneExplorable.js"
import { defineLesson } from "../authoring.js"

export const timerDone = defineLesson({
  id: "time/timer-done",
  title: "Timer.Done",
  pageLayout: "reference",
  examplePrefix: "timer-done",
  deck: "When a singular timer fires, `Timer.Done` delivers `{ value: undefined }` and requires unconditional coverage on the state, an ancestor, or a guaranteed parallel peer. Spend it in place, transition out, or chain `.restart(T)` for a durable heartbeat while ref fencing drops late wakes.",
  summary:
    "Inspect the { value: undefined } event shape on singular Timer.Done, satisfy total coverage (including parallel peers), run durable heartbeats with .restart(T) without re-entry, and verify Stale · NotArmed vs. Stale · Superseded with zero sequence increment.",
  keywords: [
    "Timer.Done",
    "WorkOutcome",
    "WorkOutcomeNeedsHandler",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "ActionRequiresAncestorMount",
    "restart",
    "heartbeat",
    "Stale",
    "NotArmed",
    "Superseded",
    "ref",
  ],
  symbols: ["Timer.relative", "Timer.absolute", "WorkOutcome", "on", ".restart", "run.fireTimer"],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "ActionRequiresAncestorMount",
    "CascadeLimitExceeded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "event-contract",
      heading: "What arrives on Timer.Done",
      blocks: [
        {
          _tag: "Paragraph",
          text: '`on(Timeout.Done)` delivers `{ value: undefined }` (`Timeout.Done` is typed as `WorkOutcome<"Timeout", "Done", void>`), matching the `{ value }` shape of `Activity.Done`, `Child.Done`, and `State.done(...)`. The channel reference identifies which timer fired, while any domain fields come from `state`, `meta`, or a `Query`. Singular timer outcomes never fail or die, so they expose no `Error` or `Defect` channels.',
        },
        {
          _tag: "Explorable",
          ...timerDoneExplorable,
          outcome:
            "Transition moves Waiting to Expired and captures { value: undefined } from the real event object. Silent spend clears Timeout in place with bare on(Timeout.Done). Heartbeat keeps Waiting entered once (waitingEntries stays 1) while advancing beats and arming a new generation. Replaying a retired ref returns Stale · NotArmed after transition or silent spend, and Stale · Superseded against the restarted heartbeat, with zero sequence increment.",
        },
        {
          _tag: "Paragraph",
          text: "Dynamic `.each` timer families use `MemberDone` instead, delivering `{ key, value: undefined }` with optional handling.",
        },
      ],
    },
    {
      id: "total-coverage",
      heading: "Why Done requires total coverage",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An external command can be `Refused` when no listener is active and retried later. A singular timer firing cannot. The moment the kernel accepts the firing, it deletes the active timer row and spends the timer. Once spent, that deadline can never offer its firing again. Because silently dropping a spent deadline is almost always a bug, `Statechart.make` enforces total, unguarded coverage of `Timeout.Done` on a scope guaranteed to be active whenever the arming state is active.",
        },
        {
          _tag: "Paragraph",
          text: "If you genuinely want the timer to spend silently and leave the current state active, write a bare targetless `on(Timeout.Done)`. That makes the choice explicit. The step still commits (`seq` increments by 1), the timer row clears, and nothing exits or enters. A guarded listener alone (even `on(Timeout.Done).when(() => true)`) does not prove coverage and fails both TypeScript and chart assembly with `WorkOutcomeNeedsHandler`. Add an unguarded fallback such as `on(Timeout.Done)` or close a `match` with `.orElse()`.",
        },
        {
          _tag: "Paragraph",
          text: "Coverage is satisfied by any unguarded `on(Timeout.Done)` on the arming state itself, an ancestor of the arming state, or a guaranteed parallel peer (even across nested `State.Parallel` regions). Placing `on(Timeout.Done)` in an exclusive sibling that can never be active at the same time as the arming state fails assembly with `ListenerCannotBeActive`, alongside `WorkOutcomeNeedsHandler` if no guaranteed scope covers the timer. Placing an unguarded handler on an ancestor when every live leaf beneath it already has a nearer total handler fails assembly with `ListenerAlwaysPreempted`.",
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "parallel-peer-coverage.ts",
          code: `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Timeout = Timer.relative("Timeout")
const rules = Rules.of<typeof Session>()

class Session extends State.Parallel<Session>()("Session") {
  static states = States.make(() => [Request, Monitor])
}
class Request extends State.Atomic<Request>()("Request") {
  static rules = rules(this, ({ arm }) => [arm(Timeout)])
}
class Monitor extends State.Atomic<Monitor>()("Monitor", {
  timedOut: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
}) {
  static rules = rules(this, ({ on }) => [
    on(Timeout.Done).update(Monitor, () => ({ timedOut: true })),
  ])
}

export const SessionChart = Statechart.make(Session)`,
          caption:
            "`Request` arms `Timeout` while its mandatory parallel peer `Monitor` handles `Timeout.Done` unconditionally.",
        },
      ],
    },
    {
      id: "durable-heartbeat",
      heading: "Durable heartbeats with on(T.Done).restart(T)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "To build a recurring heartbeat without exiting or re-entering the state, chain `.restart(Heartbeat)` onto a targetless `on(Heartbeat.Done)` rule. When the timer fires, the kernel clears the spent timer row and dispatches `Heartbeat.Done` to the targetless edge. Because the edge has no target, no states exit and no states enter. State-local fields stay intact, `entry()` and `exit()` actions do not run, and sibling work (activities, other timers, or spawned child charts) mounted on the same state is never interrupted.",
        },
        {
          _tag: "Paragraph",
          text: "During transition actions, `.restart(Heartbeat)` arms a fresh occurrence even though the firing just cleared the previous row. It re-evaluates any `arm` input producer against current state data (including earlier `.update(...)` patches on the same rule), assigns a new generation and `ref`, and stamps the next deadline from `meta.receivedAt` in the same atomic commit. On durable engines (`ClusterStatechartEngine` and `BrowserStatechartEngine`), a crash after beat 2 resumes with beat 3's committed deadline.",
        },
        {
          _tag: "Paragraph",
          text: "`.restart(T)` must live on the arming state or a descendant; calling it from a parallel peer fails with `ActionRequiresAncestorMount`, even though a peer can listen to `T.Done`. A heartbeat resolving to `0 ms` hits `CascadeLimitExceeded` after 256 firings in the simulator's `run.advance(0)`. See [.restart and .cancel](/docs/time/restart-and-cancel) for explicit mid-flight resets.",
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "durable-heartbeat.ts",
          code: `import { Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Heartbeat = Timer.relative("Heartbeat")
const rules = Rules.of<typeof Polling>()

class Polling extends State.Atomic<Polling>()("Polling", {
  beats: Schema.Int.pipe(
    Schema.withConstructorDefault(Effect.succeed(0)),
  ),
  lastBeatAt: Schema.Int.pipe(
    Schema.withConstructorDefault(Effect.succeed(0)),
  ),
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Heartbeat),
    on(Heartbeat.Done)
      .update(Polling, ({ meta, target }) => ({
        beats: target.beats + 1,
        lastBeatAt: meta.receivedAt,
      }))
      .restart(Heartbeat),
  ])
}

export const PollingChart = Statechart.make(Polling)`,
          caption:
            "Each firing advances `beats` and `lastBeatAt` in place while `.restart(Heartbeat)` arms the next generation without re-entering `Polling`.",
        },
      ],
    },
    {
      id: "stale-fencing",
      heading: "Fencing stale firings (NotArmed vs. Superseded)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Cancelling a scheduled wake in a distributed runtime is best-effort. A wake for generation 1 can already be in flight when `on(Beat.Done).restart(Beat)` commits generation 2. Every time a timer is armed or restarted, Motive mints a fresh occurrence ref tied to that mount and step revision. Before any rule runs, Motive checks that a live timer is still armed at that mount with the same ref.",
        },
        {
          _tag: "Paragraph",
          text: "If the ref does not match, the kernel rejects the delivery as `Stale` without running any handler, mutating any state, incrementing `seq`, or appending a timeline row. In the simulator, `run.fireTimer(Beat, { ref })` records a trace entry that distinguishes why it was rejected. You get `Stale · NotArmed` when no timer is currently armed at that mount (it already spent, exited, or was cancelled), and `Stale · Superseded` when a newer timer generation is armed at the same mount (for example after `on(Beat.Done).restart(Beat)`).",
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "stale-superseded.ts",
          code: `import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { Effect, Result } from "effect"

const Beat = Timer.relative("Beat")
const rules = Rules.of<typeof Running>()

class Running extends State.Atomic<Running>()("Running") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Beat),
    on(Beat.Done).restart(Beat),
  ])
}

const RunningChart = Statechart.make(Running)
const atBoot = Effect.runSync(
  Simulator.make(RunningChart, { timers: { Beat: 1000 } }),
)
const retiredRef = atBoot.snapshot.timers[0]!.ref
const run = Result.getOrThrow(atBoot.advance(1000))
const late = Result.getOrThrow(run.fireTimer(Beat, { ref: retiredRef }))
// late.snapshot.seq === run.snapshot.seq (2)
// late.trace.at(-1) -> { outcome: "Stale", reason: "Superseded" }`,
        },
      ],
    },
  ],
})
