import { ModelCheck, type Simulator, type Statechart } from "@radiantops/motive"
import { Effect, Exit } from "effect"
import type { DocBlock, LessonBeatSnapshot, LessonBeatTraceEntry } from "../contracts.js"
import { defineLesson, demonstration } from "./authoring.js"
import * as Broken from "./charts/order01.js"
import * as Refunded from "./charts/order02.js"
import * as Cancellable from "./charts/order03.js"
import * as Retrying from "./charts/order04.js"
import * as Capped from "./charts/order05.js"
import { action, evidence, experiment, readout, valueOf } from "./runtime.js"
import { sources } from "./sources/modelChecking.js"

/** One thing that can happen to the order, as a button and as the step it adds to the trace. */
interface Move<Step> {
  readonly id: string
  readonly kind: "send" | "resolve" | "reject"
  readonly step: Step
}
interface Report<Step> extends Pick<
  ModelCheck.Report<Statechart.AnyStatechart>,
  "status" | "bounds" | "states" | "transitions" | "reachability"
> {
  readonly violations: readonly { readonly trace: readonly Step[]; readonly cycle?: readonly Step[] }[]
}
interface Question<Step> {
  readonly replay: (trace: readonly Step[]) => Effect.Effect<Simulator.Simulator, ModelCheck.Error>
  readonly moves: readonly Move<Step>[]
  readonly check: () => Report<Step>
  /** A second button, for the steps that ask two questions. */
  readonly also?: {
    readonly id: string
    readonly label: string
    readonly readout: string
    readonly run: () => { readonly trace?: readonly Step[]; readonly answer: string }
  }
}
interface State<Step> {
  /** The simulator is always the replay of these steps from boot. */
  readonly trace: readonly Step[]
  readonly report?: Report<Step>
  readonly answer: string
}

const tones = { Passed: "ok", Violated: "error", Partial: "warn" } as const
const size = (states: number, transitions: number) => states + " states · " + transitions + " transitions"
const list = (steps: readonly ModelCheck.Step[]) => steps.map(ModelCheck.formatStep).join(", ")

/** Walk the order by hand, or let the checker walk every path and jump to what it found. */
function lab<Step extends ModelCheck.Step>({ replay, moves, check, also }: Question<Step>) {
  return experiment<State<Step>>(
    () => ({ trace: [], answer: "Not asked yet" }),
    ({ trace, report, answer }) => {
      const sim = Effect.runSync(replay(trace))
      const running = sim.snapshot._tag === "Running"
      const actions = moves.map(({ step, id, kind }) =>
        action(id, id, kind, Exit.isSuccess(Effect.runSyncExit(replay([...trace, step])))),
      )
      const next = actions.filter((item) => item.enabled).map((item) => item.id)
      const key = ModelCheck.canonicalStateKey(sim.snapshot)
      const visits = sim.trace.filter(
        ({ step }) => step && ModelCheck.canonicalStateKey(step.snapshot) === key,
      ).length
      const found = report?.violations[0]
      const view = evidence(
        sim,
        [
          action("Check", "Check every path", "preset"),
          ...(also ? [action(also.id, also.label, "preset")] : []),
          ...actions,
        ],
        [
          readout("Result", report?.status ?? "Not checked yet", report && tones[report.status]),
          readout("Searched", report ? size(report.states, report.transitions) : "Nothing yet"),
          readout(
            "Can happen next",
            next.join(", ") || (running ? "Nothing" : "The order has ended"),
            running && !next.length ? "error" : "neutral",
          ),
          readout("Times in this state", visits, visits > 1 ? "warn" : "neutral"),
          ...(also ? [readout(also.readout, answer)] : []),
          readout(
            "Witness",
            found ? list(found.trace) + (found.cycle ? ", then forever " + list(found.cycle) : "") : "None",
          ),
          readout("Never reached", report?.reachability.unreachable.join(", ") || "None"),
          readout("Status", sim.snapshot._tag),
        ],
      )
      return {
        ...view,
        trace: view.trace.map((row, i): LessonBeatTraceEntry => ({
          ...row,
          trigger: i ? ModelCheck.formatStep(trace[i - 1]!) : row.trigger,
        })),
      }
    },
    (state, id) => {
      if (id === "Check") {
        const report = check()
        return { ...state, report, trace: report.violations[0]?.trace ?? state.trace }
      }
      if (also && id === also.id) return { ...state, ...also.run() }
      return { ...state, trace: [...state.trace, moves.find((move) => move.id === id)!.step] }
    },
  )
}

const done = (site: string, mount: number) =>
  ({
    id: site + ".Done",
    kind: "resolve",
    step: { op: "activity", mount, site, exit: Exit.void },
  }) as const
const error = (site: string, mount: number, reason: string) =>
  ({
    id: site + ".Error",
    kind: "reject",
    step: { op: "activity", mount, site, exit: Exit.fail(reason) },
  }) as const
const work = [
  done("Charge", 0),
  error("Charge", 0, "Declined"),
  done("Reserve", 1),
  error("Reserve", 1, "SoldOut"),
]
const cancel = {
  id: "Cancel",
  kind: "send",
  step: { op: "send", event: Cancellable.Cancel.make({}) },
} as const

const stuck = lab<ModelCheck.Step<typeof Broken.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Broken.OrderChart, trace),
  moves: work,
  check: () => Effect.runSync(Broken.check),
})
const kept = lab<ModelCheck.Step<typeof Refunded.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Refunded.OrderChart, trace),
  moves: [...work, done("Refund", 2)],
  check: () => Effect.runSync(Refunded.check),
  also: {
    id: "Replay",
    label: "Replay the witness",
    readout: "Replay ends in",
    run: () => ({
      trace: Refunded.stranded,
      answer: Effect.runSync(Refunded.endsIn)!,
    }),
  },
})
const never = lab<ModelCheck.Step<typeof Cancellable.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Cancellable.OrderChart, trace),
  moves: [...work, done("Refund", 2), cancel],
  check: () => Effect.runSync(Cancellable.check),
})
const retried = [...work, done("Refund", 2), error("Refund", 2, "Unavailable"), cancel]
const forever = lab<ModelCheck.Step<typeof Retrying.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Retrying.OrderChart, trace),
  moves: retried,
  check: () => Effect.runSync(Retrying.check),
})
const proved = lab<ModelCheck.Step<typeof Capped.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Capped.OrderChart, trace),
  moves: retried,
  check: () => Effect.runSync(Capped.check),
  also: {
    id: "Glance",
    label: "Stop after 2 steps",
    readout: "Two steps deep",
    run: () => {
      const { status, bounds, states, transitions } = Effect.runSync(Capped.glance)
      return { answer: status + ", stopped at " + bounds.join(", ") + " · " + size(states, transitions) }
    },
  },
})

const checked = (s: LessonBeatSnapshot, status: string) => valueOf(s, "Result") === status
type Beat = Parameters<typeof defineLesson>[0]["beats"][number]
interface Step extends Pick<Beat, "title" | "body" | "note" | "source" | "focus"> {
  readonly live: ReturnType<typeof demonstration>
  readonly prompt: string
  readonly expected: string
  readonly check: (snapshot: LessonBeatSnapshot) => boolean
}
const steps: readonly Step[] = [
  {
    title: "Can it get stuck?",
    body: "An order ships once the card is charged and the stock is reserved. The two run in parallel, and every `Done` and `Error` has a rule. Press `Check every path` to try them in every order.",
    note: (s) =>
      checked(s, "Violated")
        ? "The card was charged, then the item sold out. `Paid` is waiting for `Reserved`, and `SoldOut` has no rules. Each rule is fine alone, which is why the compiler accepts this chart."
        : "Or try to strand the order yourself first. It takes two buttons.",
    source: sources.order01,
    focus: ["class SoldOut", "deadlocks: true", "ModelCheck.explore"],
    live: demonstration(Broken.OrderChart, stuck),
    prompt: "Find the path that strands a paying customer.",
    expected: "`Result` is `Violated` two steps in, and `Can happen next` says `Nothing`.",
    check: (s) => s.seq === 3 && checked(s, "Violated") && valueOf(s, "Can happen next") === "Nothing",
  },
  {
    title: "Keep the witness",
    body: "`SoldOut` now moves to `Refunding` once the card is charged. The two-step counterexample we just found is saved as `stranded`, and `ModelCheck.replay` runs those exact transitions so the bug becomes a regression test.",
    source: sources.order02,
    focus: ["always(Refunding)", "stranded:", "ModelCheck.replay"],
    live: demonstration(Refunded.OrderChart, kept),
    prompt: "Replay the saved witness on the repaired chart, then check every path again.",
    expected: "The replay ends in `Refunding`, and the full check is `Passed` with 11 transitions.",
    check: (s) => checked(s, "Passed") && valueOf(s, "Replay ends in") === "Refunding",
  },
  {
    title: "What must never happen?",
    body: "Customers can now `Cancel`. The order still ends every time, so there is no dead end to find. The mistake is in how it ends. A `transitionInvariants` check sees the state before and after every step.",
    note: (s) =>
      checked(s, "Violated")
        ? "The order went from `Paid` straight to `Cancelled` and kept the money. The next step sends `Cancel` through `Refunding` when the card has been charged."
        : "`Cancel` can arrive before the charge, after it, or while the stock is still being reserved.",
    source: sources.order03,
    focus: ["on(Cancel, Cancelled)", "transitionInvariants"],
    live: demonstration(Cancellable.OrderChart, never),
    prompt: "Find a cancellation that keeps the customer's money.",
    expected: "`Result` is `Violated`, and `Cancelled` is active right after `Paid`.",
    check: (s) => checked(s, "Violated") && s.activePaths.includes("Cancelled"),
  },
  {
    title: "Does it always finish?",
    body: "A refund can fail too, so `Refunding` tries again. Something can always happen next, so this is not a dead end. `eventually` asks a different question: does every path reach the end?",
    note: (s) =>
      checked(s, "Violated")
        ? Number(valueOf(s, "Times in this state")) > 1
          ? "The step number went up, but the state is the same one. The refund can fail this way forever."
          : "Now press `Refund.Error`. The witness ends with that one step, repeated forever."
        : "Nothing limits how often the refund is tried.",
    source: sources.order04,
    focus: ["on(Refund.Error", "eventually"],
    live: demonstration(Retrying.OrderChart, forever),
    prompt: "Find the loop, then go round it once.",
    expected: "`Result` is `Violated`, and `Times in this state` is `2`.",
    check: (s) => checked(s, "Violated") && valueOf(s, "Times in this state") === "2",
  },
  {
    title: "What did it prove?",
    body: "After three failed refunds a person takes over. The check now passes, and `verify` only passes when the search has finished. Stop the same search after two steps with `explore` and it finds no mistake either, but it says `Partial` instead of `Passed`.",
    source: sources.order05,
    focus: ["state.attempt < 3", "ModelCheck.verify", "maxDepth: 2"],
    live: demonstration(Capped.OrderChart, proved),
    prompt: "Run the full check and the two-step check, and compare the answers.",
    expected: "The full check is `Passed` with 10 states. The short one is `Partial, stopped at maxDepth`.",
    check: (s) =>
      checked(s, "Passed") && valueOf(s, "Two steps deep")!.startsWith("Partial, stopped at maxDepth"),
  },
]

const paragraph = (text: string): DocBlock => ({ _tag: "Paragraph", text })

export const modelChecking = defineLesson({
  id: "run-and-observe/model-checking",
  title: "Model Checking",
  examplePrefix: "model-checking",
  deck: "A test follows the path you thought of. `ModelCheck` explores reachable states within your inputs and search limits, and returns a replayable counterexample when a check fails.",
  summary:
    "Find an order that takes the money and never ships, keep that path as a test, then check what must never happen and what must always finish.",
  keywords: ["model checker", "deadlock", "livelock", "invariant", "liveness", "counterexample", "Order"],
  symbols: [
    "ModelCheck.explore",
    "ModelCheck.verify",
    "ModelCheck.replay",
    "ModelCheck.formatCounterexample",
    "transitionInvariants",
    "eventually",
  ],
  diagnostics: ["ModelCheckFailure", "ModelCheckNeedsStateKey"],
  beats: steps.map(({ title, body, note, source, focus, live }) => ({
    ...live,
    title,
    body,
    source,
    focus,
    ...(note && { note }),
  })),
  exercises: steps.map(({ prompt, expected, check }, i) => ({
    beatId: "beat-" + (i + 1),
    prompt,
    expected,
    check,
  })),
  proseSections: [
    {
      id: "the-three-answers",
      heading: "The three answers",
      blocks: [
        {
          _tag: "Table",
          headers: ["Status", "What it means"],
          rows: [
            [
              "`Passed`",
              "Every state that your listed inputs can reach was searched, and every check held.",
            ],
            [
              "`Violated`",
              'A check failed. `violations` holds the replayable trace that gets there (BFS guarantees a shortest counterexample for a single invariant check; mixed checks or `strategy: "dfs"` can report another witness first, and unreachable-state violations carry an empty trace). A violation takes precedence over `Partial` even if bounds or `untried` events were also encountered.',
            ],
            [
              "`Partial`",
              "Nothing failed, but the search left something out. It stopped at `maxStates` or `maxDepth`, listed in `bounds`, or there was something it had no way to do, listed in `untried`.",
            ],
          ],
        },
        paragraph(
          "`explore` returns the report whatever the answer. `verify` fails the Effect with `ModelCheckFailure` when a check fails, and its message is the readable witness. It also fails when the search is `Partial`, because part of the answer is unknown. Raise the limit if it stopped at one, or set `requireExhaustive: false` to accept a partial search.",
        ),
        {
          _tag: "Code",
          language: "ts",
          filename: "check-door.ts",
          code: `import { ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Toggle = Schema.TaggedStruct("Toggle", {})
const rules = Rules.of<typeof Door>()
class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(Toggle, Open)])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(Toggle, Closed)])
}
const DoorChart = Statechart.make(Door, { accepts: [Toggle] })

export const report = Effect.runSync(
  ModelCheck.verify(DoorChart, {
    events: [Toggle.make({})],
    deadlocks: true,
    forbidUnreachable: true,
  }),
)`,
        },
      ],
    },
    {
      id: "choose-a-check",
      heading: "Choose a check",
      blocks: [
        {
          _tag: "Table",
          headers: ["Option", "The question it asks"],
          rows: [
            [
              "`deadlocks`",
              "Can the machine still be running with nothing left for the checker to try? An interrupt does not count.",
            ],
            ["`invariants`", "Is this true in every state?"],
            ["`transitionInvariants`", "Is this true of every step, comparing before and after?"],
            ["`eventually`", "Does every path get here, or is there a loop that never does?"],
            ["`forbidUnreachable`", "Did your inputs reach every state in the chart?"],
          ],
        },
        paragraph(
          "`eventually` counts every loop, even one with a way out. A call that can be muted and unmuted forever never has to hang up. Use it where a loop would be a bug, such as a retry.",
        ),
        paragraph(
          "Both `deadlocks` and `eventually` know only what you list. An Activity with no listed outcome never finishes, so a machine that waits for it can be reported as stuck.",
        ),
      ],
    },
    {
      id: "what-it-covers",
      heading: "What it covers",
      blocks: [
        paragraph(
          "The checker tries the events and outcomes you list, in every order. No handler runs, so a payment provider can still surprise you in a way you did not list. `forbidUnreachable` helps you spot an outcome you forgot.",
        ),
        paragraph(
          "The checker cannot send an event for running work. That means the events that an Activity `sends` and the events that a child emits. When the checker tries the steps from a state with a running sender and an active listener, it lists any missing event in `untried`. If no check failed, the result is `Partial`. That state is never reported as stuck, because the event could be the way on. The rest of the search still counts.",
        ),
        paragraph(
          "A rule that listens is enough, even if its guard would always refuse the event. The checker cannot know what the event would carry.",
        ),
        paragraph(
          "If callers may send an Activity's event too, list it in `events`, and the checker tries it. It tries only the values you list. A child's events cannot be listed in 0.1.0. Test what follows them by running both machines.",
        ),
        paragraph(
          'By default, the checker fires running timers in any order, however long each one is, and the clock stands still. It lets each `Resource` key expire in the same way. Every key that is waiting to expire can double the number of states, so list only a few keys. Use `timers: "advance"` to follow the virtual clock instead, where only the next thing due can happen. The checker only considers expiries while the chart is running. A `Resource` can still expire after the chart finishes. If your data keeps growing, such as a counter, every value is a new state. Give `stateKey` only the parts that matter, or the search will end as `Partial` and `verify` will fail.',
        ),
        paragraph(
          'Suppose two keys start together and last one and two seconds. The default search can expire the second key while the first is still usable. With `timers: "advance"`, the first key expires first. A running engine can also refuse a read after a deadline while the key still awaits cleanup. Neither mode explores arbitrary delays before cleanup. `exhaustive` applies to the choices in the model.',
        ),
        paragraph(
          "On the virtual clock, timers that are due together fire in one fixed order, the same one the Simulator uses. The other orders are not tried. The default tries every order. Events are sent only at the start and when something is due, so a rule that reads the time is not tried at the moments between.",
        ),
      ],
    },
    {
      id: "when-two-states-are-the-same",
      heading: "When two states are the same",
      blocks: [
        paragraph(
          "The checker searches each state once. Two states are the same when their data and running work are equal. By default, it can compare these types, each exactly as named:",
        ),
        {
          _tag: "List",
          items: [
            { lead: "Plain values", detail: "Objects, arrays, strings, numbers and other simple values." },
            {
              lead: "Built-in types",
              detail: "`Date`, `URL`, `Map`, `Set`, and JavaScript's own errors, such as `TypeError`.",
            },
            {
              lead: "Classes",
              detail:
                "States, and classes made with `Schema.Class`, `Data.Class` and their tagged and error forms.",
            },
            {
              lead: "Effect types",
              detail:
                "`Option`, `Result`, `Exit`, `Cause`, `DateTime`, `Duration`, `BigDecimal`, `Chunk`, `HashMap`, `HashSet` and `Redacted`.",
            },
          ],
        },
        paragraph(
          "For any other type, the check fails with `ModelCheckNeedsStateKey`. That includes your own subclass of `Error` or `Array`. Supply `stateKey`, a function that returns a string for each state. Two states may share a key only if every check gives the same answer for both and the same things can happen next.",
        ),
        paragraph(
          "The checker compares what a value stores. It cannot see everything that your code might read. If a rule or a check depends on something else, supply `stateKey` for it, even when no error asks you to. Here are some examples:",
        ),
        {
          _tag: "List",
          items: [
            {
              lead: "The time",
              detail:
                '`stateKey` gets the virtual time in milliseconds as its second argument. Use `(state, now) => ModelCheck.canonicalStateKey(state, now) + "@" + now`. A loop that keeps advancing the clock to new instants will eventually reach a search limit.',
            },
            {
              lead: "`meta.seq`",
              detail:
                "The sequence number grows with every step. Add only what your rule asks, such as `Math.min(state.seq, 3)`.",
            },
            {
              lead: "The ref of a member",
              detail:
                "A restarted member gets a new one. If a rule compares a saved ref with the current one, add the answer to that comparison.",
            },
            {
              lead: "Details of a value",
              detail:
                "A private field read through a method or a getter, the order of an object's fields, an error's stack, and whether two equal values are the same object.",
            },
          ],
        },
        paragraph(
          'With `timers: "advance"`, a family of timers can need many more states, because the order in which its members were started decides who wins a tie. If that order cannot matter to your machine, a small `stateKey` that leaves it out keeps the search short.',
        ),
        paragraph(
          "`ModelCheck.canonicalStateKey` returns the key used by default. Give it the virtual time as a second argument, or it leaves out how long each timer has left and which one goes first. It contains the state's data, and a `Redacted` value only as a digest that can be guessed. Do not log it.",
        ),
      ],
    },
    {
      id: "open-resource-slots",
      heading: "Charts with open Resource slots",
      blocks: [
        paragraph(
          "A chart that calls `invoke(...).using(slot)` cannot start directly in `Simulator.make` or `ModelCheck.explore` (`ResourceRequirementsNotClosed`), even when a matching local provider exists; an explicit slot always requires an explicit binding.",
        ),
        paragraph(
          "Wrap the open chart in a small test harness parent that calls `provide(...)` and binds the slot with `spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool)`. That closes the requirement structurally so `ModelCheck` can check the parent's response to modeled child outcomes; because `ModelCheck` injects child outcomes without executing child Activities, test actual Resource admission, contention, and authorization on a real engine with both charts registered. See the Recipes guide for a `ModelCheck` example with declared `input` and virtual timers.",
        ),
        {
          _tag: "Code",
          language: "ts",
          filename: "modelcheck-open-slot.ts",
          code: `import { Activity, ModelCheck, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

const Cache = Resource.make("Cache", {
  key: Schema.String,
  resource: Schema.Int,
})
const Pool = Cache.slot("Pool")
const Read = Activity.make("Read", {
  input: Schema.Struct({ entry: Cache.Input.pipe(Resource.wait) }),
  success: Schema.Int,
})

const readerRules = Rules.of<typeof CacheReader>()
class CacheReader extends State.Compound<CacheReader>()("CacheReader") {
  static states = States.make(() => [Reading, Finished, Failed])
}
class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = readerRules(this, ({ invoke, on }) => [
    invoke(Read, () => ({ entry: Cache.acquire("item-1") })).using(Pool),
    on(Read.Done, Finished, ({ event }) => event.value),
    on(Read.Error, Failed),
  ])
}
class Finished extends State.Done<Finished>()("Finished", Schema.Int) {}
class Failed extends State.Atomic<Failed>()("Failed") {}
const CacheReaderChart = Statechart.make(CacheReader)

const LocalPool = Cache.as("LocalPool")
const harnessRules = Rules.of<typeof Harness>()
class Harness extends State.Compound<Harness>()("Harness") {
  static states = States.make(() => [Running, Complete])
  static rules = harnessRules(this, ({ provide }) => [provide(LocalPool, { capacity: 1 })])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = harnessRules(this, ({ spawn, on }) => [
    spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool),
    on(CacheReaderChart.Done, Complete),
  ])
}
class Complete extends State.Done<Complete>()("Complete") {}
export const HarnessChart = Statechart.make(Harness)

export const verifyOpenSlot = ModelCheck.verify(HarnessChart, {
  children: { CacheReader: [Exit.succeed(42)] },
  deadlocks: true,
})`,
        },
      ],
    },
  ],
})
