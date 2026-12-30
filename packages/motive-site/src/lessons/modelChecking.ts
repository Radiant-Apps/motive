import { ModelCheck, type Simulator, type Statechart } from "@radiantops/motive"
import { Effect, Exit, Result } from "effect"
import type { DocBlock, LessonBeatSnapshot, LessonBeatTraceEntry } from "../contracts.js"
import { OpenSlotWitnessExplorable } from "../demos/OpenSlotWitnessExplorable.js"
import { defineLesson, demonstration, excerpt } from "./authoring.js"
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
  "status" | "exhaustive" | "bounds" | "states" | "transitions" | "reachability"
> {
  readonly verification?: string
  readonly violations: readonly { readonly trace: readonly Step[]; readonly cycle?: readonly Step[] }[]
}
interface Question<Step> {
  readonly replay: (trace: readonly Step[]) => Effect.Effect<Simulator.Simulator, ModelCheck.Error>
  readonly moves: readonly Move<Step>[]
  readonly check: () => Report<Step>
  readonly loop?: boolean
  readonly depth?: (limit: number) => Report<Step>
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
  readonly limit?: number
}

const tones = { Passed: "ok", Violated: "error", Partial: "warn" } as const
const size = (states: number, transitions: number) => states + " states · " + transitions + " transitions"
function summary<Step>({ status, bounds, states, transitions }: Report<Step>) {
  return (
    status + (bounds.length ? ", stopped at " + bounds.join(", ") : "") + " · " + size(states, transitions)
  )
}
const list = (steps: readonly ModelCheck.Step[]) => steps.map(ModelCheck.formatStep).join(", ")

// verify runs explore once. Keep the report on both branches so Evidence can
// show how the same search comes back to a test runner.
function testReport<C extends Statechart.AnyStatechart>(
  check: Effect.Effect<ModelCheck.Report<C>, ModelCheck.Error | ModelCheck.ModelCheckFailure<C>>,
) {
  const result = Effect.runSync(Effect.result(check))
  if (Result.isSuccess(result)) return { ...result.success, verification: "Succeeded" }
  if (result.failure instanceof ModelCheck.ModelCheckFailure)
    return { ...result.failure.report, verification: result.failure._tag }
  throw result.failure
}

const limits = [2, 4, 5, 64]
/** Walk the order by hand, or let the checker walk every path and jump to what it found. */
function lab<Step extends ModelCheck.Step>({ replay, moves, check, also, loop, depth }: Question<Step>) {
  return experiment<State<Step>>(
    () => ({ trace: [], answer: "Not asked yet" }),
    ({ trace, report: searched, answer, limit }) => {
      const sim = Effect.runSync(replay(trace))
      const running = sim.snapshot._tag === "Running"
      const actions = moves.map(({ step, id, kind }) =>
        action(id, id, kind, Exit.isSuccess(Effect.runSyncExit(replay([...trace, step])))),
      )
      const next = actions.filter((item) => item.enabled).map((item) => item.id)
      // A reader can find the dead end by hand. Confirm it with the same search.
      const report = searched ?? (running && !next.length ? check() : undefined)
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
          ...(depth
            ? limits.map((n) => ({
                ...action("Depth" + n, String(n), "preset"),
                group: "maxDepth",
                active: n === limit,
              }))
            : []),
          ...actions,
        ],
        [
          readout(
            "Result",
            report
              ? report.status + (report.bounds.length ? ", stopped at " + report.bounds.join(", ") : "")
              : "Not checked yet",
            report && tones[report.status],
          ),
          readout(
            "Can happen next",
            next.join(", ") || (running ? "Nothing" : "The order has ended"),
            running && !next.length ? "error" : "neutral",
          ),
          ...(loop ? [readout("Times in this state", visits, visits > 1 ? "warn" : "neutral")] : []),
          ...(also ? [readout(also.readout, answer)] : []),
          readout(
            "Witness",
            found ? list(found.trace) + (found.cycle ? ", then forever " + list(found.cycle) : "") : "None",
          ),
          readout("Searched", report ? size(report.states, report.transitions) : "Nothing yet"),
          readout("Exhaustive", report ? String(report.exhaustive) : "Not checked yet"),
          readout(
            "Never reached",
            report ? report.reachability.unreachable.join(", ") || "None" : "Not checked yet",
          ),
          readout("Status", sim.snapshot._tag),
          ...(report?.verification ? [readout("ModelCheck.verify", report.verification)] : []),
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
      const limit = limits.find((n) => id === "Depth" + n)
      if (depth && limit) {
        const report = depth(limit)
        return { ...state, report, limit, ...(limit === 2 && { answer: summary(report) }) }
      }
      if (id === "Check") {
        const report = check()
        return {
          ...state,
          ...(depth && { limit: 64 }),
          report,
          trace: report.violations[0]?.trace ?? state.trace,
        }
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
  check: () => testReport(ModelCheck.verify(Broken.OrderChart, Broken.model)),
})
const kept = lab<ModelCheck.Step<typeof Refunded.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Refunded.OrderChart, trace),
  moves: [...work, done("Refund", 2)],
  check: () => testReport(Refunded.check),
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
  check: () => testReport(ModelCheck.verify(Cancellable.OrderChart, Cancellable.model)),
})
const retried = [...work, done("Refund", 2), error("Refund", 2, "Unavailable"), cancel]
const forever = lab<ModelCheck.Step<typeof Retrying.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Retrying.OrderChart, trace),
  moves: retried,
  loop: true,
  check: () => testReport(ModelCheck.verify(Retrying.OrderChart, Retrying.model)),
})
const proved = lab<ModelCheck.Step<typeof Capped.OrderChart>>({
  replay: (trace) => ModelCheck.replay(Capped.OrderChart, trace),
  moves: retried,
  check: () => testReport(Capped.check),
  depth: (maxDepth) => Effect.runSync(ModelCheck.explore(Capped.OrderChart, { ...Capped.model, maxDepth })),
  also: {
    id: "Glance",
    label: "Stop after 2 steps",
    readout: "Two steps deep",
    run: () => ({ answer: summary(Effect.runSync(Capped.glance)) }),
  },
})

const checked = (s: LessonBeatSnapshot, status: string) => valueOf(s, "Result") === status
type Beat = Parameters<typeof defineLesson>[0]["beats"][number]
interface Step extends Pick<Beat, "title" | "body" | "note" | "source" | "focus" | "primaryReadouts"> {
  readonly live: ReturnType<typeof demonstration>
  readonly prompt: string
  readonly expected: string
  readonly check: (snapshot: LessonBeatSnapshot) => boolean
}
const steps: readonly Step[] = [
  {
    title: "Can it get stuck?",
    body: "An order ships once two things happen in parallel. `Charge` charges the card, and `Reserve` locks the stock. Every `Done` and `Error` on both activities has a rule, so TypeScript and assembly are completely happy with this state machine. Press `Check every path` to let `ModelCheck` try those outcomes in every order.",
    primaryReadouts: ["Result", "Can happen next", "Witness"],
    note: (s) =>
      checked(s, "Violated")
        ? "The card was charged and the item is sold out. `Paid` is waiting for `Reserved` so `Fulfilling` can finish, and `SoldOut` has no rules out of it. Every rule looked fine on its own, which is why the compiler accepted this state machine."
        : "Or try to strand the order by hand first. It only takes two buttons.",
    source: sources.order01,
    focus: ["class SoldOut", "deadlocks: true", "ModelCheck.explore"],
    live: demonstration(Broken.OrderChart, stuck),
    prompt: "Find the path that strands a paying customer.",
    expected: "`Result` is `Violated` two steps in, and `Can happen next` says `Nothing`.",
    check: (s) => s.seq === 3 && checked(s, "Violated") && valueOf(s, "Can happen next") === "Nothing",
  },
  {
    title: "Keep the witness",
    body: 'Now `SoldOut` moves straight to `Refunding` whenever `Paid` is active (`always(Refunding).when(Guard.active(Paid))`). Before you move on, save the two-step counterexample `ModelCheck` just found as `stranded`. Each step records the exact operation and outcome (`{ op: "activity", mount: 0, site: "Charge", exit: Exit.void }`), and `ModelCheck.replay` walks that exact sequence on the fixed state machine so the bug turns into a permanent regression test.',
    primaryReadouts: ["Result", "Replay ends in", "Searched"],
    note: (s) =>
      checked(s, "Passed") && valueOf(s, "Replay ends in") === "Refunding"
        ? "The saved witness now lands in `Refunding`, and `ModelCheck.verify` walks the whole graph without a single dead end."
        : "Hit `Replay the witness` to run those two saved steps against the fix, then run `Check every path` to verify the whole graph.",
    source: sources.order02,
    focus: ["always(Refunding)", "stranded:", "ModelCheck.replay"],
    live: demonstration(Refunded.OrderChart, kept),
    prompt: "Replay the saved witness on the repaired state machine, then check every path again.",
    expected: "The replay ends in `Refunding`, and the full check is `Passed` with 11 transitions.",
    check: (s) => checked(s, "Passed") && valueOf(s, "Replay ends in") === "Refunding",
  },
  {
    title: "What must never happen?",
    body: "Next we let customers send `Cancel` while an order is `Fulfilling`. Run a deadlock check alone and it passes, because every path still reaches `Shipped` or `Cancelled`. The state machine never gets stuck. It just finishes the wrong way. A `transitionInvariants` check gets `(before, after, step)` on every committed transition, so we can state the business rule directly. A step must never move from `Paid` straight into `Cancelled`.",
    primaryReadouts: ["Result", "Witness", "Status"],
    note: (s) =>
      checked(s, "Violated")
        ? "Two steps in, `resolve Charge` followed by `send Cancel` jumped straight from `Paid` to `Cancelled` and kept the customer's money. In the next step, `Cancel` routes through `Refunding` whenever `Paid` is active."
        : "`Cancel` can land before the charge finishes, right after it succeeds, or while stock is still reserving.",
    source: sources.order03,
    focus: ["on(Cancel, Cancelled)", "transitionInvariants"],
    live: demonstration(Cancellable.OrderChart, never),
    prompt: "Find a cancellation that keeps the customer's money.",
    expected: "`Result` is `Violated`, and `Cancelled` is active right after `Paid`.",
    check: (s) => checked(s, "Violated") && s.activePaths.includes("Cancelled"),
  },
  {
    title: "Does it always finish?",
    body: "We fixed `Cancel` so a paid order enters `Refunding`. Now suppose the refund gateway can fail with `Unavailable`, so `Refunding` retries by re-entering itself on `Refund.Error`. Neither `deadlocks` nor `transitionInvariants` complains here, because something can always happen next and no step skips a refund. `eventually` asks a different question. Does every execution actually reach `Done`, or is there a cycle that can keep avoiding it?",
    primaryReadouts: ["Result", "Times in this state", "Witness"],
    note: (s) =>
      checked(s, "Violated")
        ? !s.activePaths.includes("Refunding")
          ? "This refund went through. Run `Check every path` again to try the other outcome."
          : Number(valueOf(s, "Times in this state")) > 1
            ? "The sequence number climbed, but the state machine landed right back in the exact same state. Nothing stops `Refund` from failing like this forever."
            : "Now click `Refund.Error` once. The counterexample has two parts. The first steps reach the loop. The cycle can repeat forever."
        : "Notice there is no retry cap on `Refunding`.",
    source: sources.order04,
    focus: ["on(Refund.Error", "eventually"],
    live: demonstration(Retrying.OrderChart, forever),
    prompt: "Find the loop, then go round it once.",
    expected: "`Result` is `Violated`, and `Times in this state` is `2`.",
    check: (s) => checked(s, "Violated") && valueOf(s, "Times in this state") === "2",
  },
  {
    title: "What did it prove?",
    body: "Put a counter on `Refunding`. Retry while `state.attempt < 3`, then hand off to `NeedsReview`. Now `ModelCheck.verify` passes across the whole graph. Compare what happens when you run `ModelCheck.explore` on the exact same model with `maxDepth: 2`. It finds zero violations too, yet it refuses to say `Passed`. It reports `Partial`, naming `maxDepth` in `bounds`.",
    primaryReadouts: ["Result", "Two steps deep", "Searched"],
    note: (s) =>
      checked(s, "Passed") && valueOf(s, "Two steps deep")?.startsWith("Partial")
        ? "Same state machine, same rules, zero violations on both runs. Only the search that actually finished gets to say `Passed`."
        : "Compare the full check with the shallow search, or nudge the depth limit to see where `Partial` flips to `Passed` (depth 4 is still `Partial`, depth 5 finishes the graph).",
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
  deck: "A unit test walks the path you thought to write. `ModelCheck` tries the events, timers, and outcomes you hand it in every order it can reach within your limits. When a check breaks, you get a counterexample you can replay.",
  summary:
    "Find an order that takes a customer's money and never ships, pin that exact path as a regression test, catch a bad cancellation and an infinite refund loop, and see where bounded exploration stops and real engine tests take over.",
  keywords: ["model checker", "deadlock", "livelock", "invariant", "liveness", "counterexample", "Order"],
  symbols: [
    "ModelCheck.explore",
    "ModelCheck.verify",
    "ModelCheck.replay",
    "ModelCheck.formatCounterexample",
    "transitionInvariants",
    "eventually",
  ],
  diagnostics: ["ModelCheckFailure", "ModelCheckNeedsStateKey", "ResourceRequirementsNotClosed"],
  beats: steps.map(({ title, body, note, source, focus, live, primaryReadouts }) => ({
    ...(primaryReadouts && { primaryReadouts }),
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
        paragraph(
          "When the state machine starts and the model is valid, `ModelCheck.explore` hands back a `Report` whose `status` is one of three values.",
        ),
        {
          _tag: "Table",
          headers: ["Status", "What it means"],
          rows: [
            [
              "`Passed`",
              "Every state reachable from your listed inputs was explored, nothing was left untried, and every check held.",
            ],
            [
              "`Violated`",
              "A check failed. `report.violations` holds replayable counterexample traces (empty for `UnreachableState`, since there is no path into a state that was never reached). `Violated` takes precedence over `Partial`. If a bug shows up before a bound is hit, you get the bug right away.",
            ],
            [
              "`Partial`",
              "Nothing failed, yet the search could not finish. Either it hit `maxStates` or `maxDepth` (listed in `report.bounds`), or running work could send or emit an event the search didn't try (listed in `report.untried`).",
            ],
          ],
        },
        paragraph(
          "Use `ModelCheck.explore` when you want the report as plain data, whether it passed, failed, or stopped early. Use `ModelCheck.verify` in your test suite. `verify` fails the Effect with `ModelCheckFailure` if any check broke, formatting the first witness with `ModelCheck.formatCounterexample` right in `error.message`. It also fails when the result is `Partial`, because an unfinished search is not a clean bill of health. If a search stops at a limit, raise `maxStates` or `maxDepth` (or narrow your `stateKey`), or pass `requireExhaustive: false` when you deliberately want a bounded smoke check in CI.",
        ),
        paragraph(
          'By default, `ModelCheck` explores breadth-first (`strategy: "bfs"`) and stops as soon as it hits the first failure (`stopOnFirstViolation: true`), which gives you a shortest witness when you check for deadlocks alone. Pass `stopOnFirstViolation: false` when you want to collect more violations in one run, or `strategy: "dfs"` if you want to explore deep paths first (keep in mind depth-first can encounter a longer witness before finding a shorter one).',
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
        paragraph("You opt into only the questions that fit your state machine."),
        {
          _tag: "Table",
          headers: ["Option", "The question it asks"],
          rows: [
            [
              "`deadlocks`",
              "Can the state machine stay `Running` with no listed committing step left to take? Enabling `allowInterrupt` does not rescue a deadlocked state.",
            ],
            ["`invariants`", "Does this predicate hold on every reachable snapshot?"],
            [
              "`transitionInvariants`",
              "Does this predicate hold for every committed `(before, after, step)` transition?",
            ],
            [
              "`eventually`",
              "Does every maximal run from boot visit a state matching this predicate at least once, with no cycle that avoids it forever?",
            ],
            [
              "`forbidUnreachable`",
              "After an exhaustive search, did your inputs reach every non-history state in the state machine?",
            ],
          ],
        },
        paragraph("Two practical details keep these checks honest."),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`eventually` makes no fairness assumption. Even if a loop has a clean escape edge, `eventually` treats repeating the loop forever as a valid execution. A phone call that can mute and unmute forever does not have to hang up, so do not put `eventually` on normal user toggles. Save it for cycles that really are bugs, like unbounded retries or livelocks.",
            },
            {
              lead: "Checks only see what you put in the model",
              detail:
                "Both `deadlocks` and `eventually` explore only the events, timers, and outcomes you list. If a state invokes an Activity and you forget to list any `Exit` for it in `activities`, that Activity never finishes in the model. If nothing else can move the state machine along, `deadlocks: true` will flag the waiting state as stuck. When a state legitimately waits for an outside event you chose not to feed into this model, pass `allowDeadlock` to exempt that exact state instead of turning `deadlocks` off for the whole state machine.",
            },
          ],
        },
      ],
    },
    {
      id: "what-it-covers",
      heading: "What it covers",
      blocks: [
        paragraph(
          "`ModelCheck` runs your state machine directly on the synchronous `Simulator` kernel. No real Activity handlers, emit handlers, databases, or network sockets run. When a report says `exhaustive: true`, the checker finished the whole graph reachable from the inputs you gave it. Your `stateKey` decides when two paths meet at the same state.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Inputs, outcomes, and bounds",
              detail:
                "`events` accepts either a fixed array or a function `(snapshot) => events` when valid commands depend on current state data. `activities` and `children` accept either fixed `Exit` arrays or `(snapshot, member) => exits` keyed by occurrence name (including aliases and families). Search limits default to `maxStates: 10_000` (including the initial state) and `maxDepth: 64` steps from boot. The browser Playground caps searches at `2_000` states to limit the cost of a stray unbounded counter. After an exhaustive run, `forbidUnreachable` flags any non-history state your model never visited.",
            },
            {
              lead: "Running work and `untried`",
              detail:
                "Sometimes a running Activity declares `sends` (events the Activity can send back to its owner), or a running child declares `emits` that an active rule subscribes to via `on(Child.emits.X)`. If an active rule can hear an Activity's event and `events` did not try that event in that state, `ModelCheck` records it in `report.untried`. Add that event to `events` and the warning clears. For a running child's subscribed emission, `ModelCheck` has no way to inject child emissions (a child emission has a different address than an external send, even if `events` includes the same tag), so it always records that emission in `report.untried`. Any `untried` entry keeps an otherwise clean run `Partial` and stops `deadlocks: true` from falsely calling that state deadlocked, since the untried event might have moved it on.",
            },
            {
              lead: "Timers and Resource expiries",
              detail:
                'By default (`timers: "fire"`), running timers and expiring Resource keys fire in any order while the virtual clock stands still. That is great for catching order-dependent races without caring about exact durations. Pass `timers: "advance"` (along with `simulator.timers`) when durations actually matter. The checker advances the virtual clock to the next due deadline and follows `Simulator` tie-breaking order. Pass `timers: "none"` to skip timers and expiries altogether. Note that the search stops expanding once a state machine reaches a terminal state, even if a retained Resource key could still expire later.',
            },
            {
              lead: "Keeping the graph finite",
              detail:
                "Every distinct value stored in state data or retained Resource keys multiplies the state graph. If a state stores a growing counter, sequence number, or timestamp, either cap it in the model or project it with `stateKey` so equivalent states collapse instead of hitting `maxStates`.",
            },
          ],
        },
      ],
    },
    {
      id: "when-two-states-are-the-same",
      heading: "When two states are the same",
      blocks: [
        paragraph(
          "`ModelCheck` avoids re-exploring states it has already seen by turning each `(snapshot, now)` into a key. By default it compares the data in active states, history, running work, and Resource provider ledgers for these exact types.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Plain values",
              detail:
                "plain objects, arrays, strings, numbers (distinguishing `-0`), bigints, booleans, `null`, `undefined`.",
            },
            {
              lead: "Built-in types",
              detail:
                "`Date`, `URL`, `Map`, `Set`, and JavaScript's built-in error classes (`Error`, `TypeError`, `RangeError`, and friends).",
            },
            {
              lead: "Declared classes",
              detail:
                "Motive state classes, plus classes created with `Schema.Class`, `Data.Class`, and their tagged and error forms.",
            },
            {
              lead: "Effect data types",
              detail:
                "`Option`, `Result`, `Exit`, `Cause`, `DateTime`, `Duration`, `BigDecimal`, `Chunk`, `HashMap`, `HashSet`, and `Redacted`.",
            },
          ],
        },
        paragraph(
          "Anything else, including a custom subclass of `Error` or `Array`, a function, a cyclic object, or a getter on the object itself, fails fast with `ModelCheckNeedsStateKey`. The checker refuses to guess because an unfamiliar object might hide state behind private fields or getters.",
        ),
        paragraph(
          "When you write a custom `stateKey: (snapshot, now) => string`, follow one rule. **Two states may share a key only if every check gives the same answer for both and the exact same steps can happen next.**",
        ),
        paragraph(
          "Even when the default key works, supply a custom `stateKey` if any rule or predicate reads something the default key intentionally leaves out.",
        ),
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Virtual clock (`now`)",
              detail:
                '`stateKey` receives virtual time in milliseconds as its second argument. When rules or checks care about the clock, include it (for example `(snapshot, now) => ModelCheck.canonicalStateKey(snapshot, now) + "@" + now`). Be aware that a cycle that keeps advancing `now` to fresh instants will never repeat and will eventually stop at a search bound.',
            },
            {
              lead: "Sequence numbers (`meta.seq`)",
              detail:
                "The sequence number increments on every commit, so the default key omits it. If a rule branches on `seq`, include only the bucket your rule actually tests (such as `Math.min(snapshot.seq, 3)`).",
            },
            {
              lead: "Member refs",
              detail:
                "Restarting a member mints a fresh ref. If a rule compares a saved ref against the current member's ref, include the boolean answer to that comparison in your key.",
            },
            {
              lead: "Hidden object details",
              detail:
                "Private fields read through methods, object property insertion order, error `.stack` strings, or reference identity (`===`) between two structurally equal values.",
            },
          ],
        },
        paragraph(
          'With `timers: "advance"`, a timer family records the order in which its members were armed, because arming order breaks ties when two members expire at the same instant. If tie order cannot affect your state machine, a focused `stateKey` that leaves arming order out can shrink the state graph dramatically.',
        ),
        paragraph(
          "You can call `ModelCheck.canonicalStateKey(snapshot, now?)` directly when building a custom key. Pass `now` whenever you want remaining timer durations and tie order included. Omitting `now` strips them out. Because the canonical key embeds your state data (and hashes `Redacted` values into a digest that could still be guessed), treat it as internal and never log it.",
        ),
      ],
    },
    {
      id: "open-resource-slots",
      heading: "State machines with open Resource slots",
      blocks: [
        paragraph(
          "If a state machine attaches `.using(Pool)` to an Activity invocation, calling `ModelCheck.explore` or `Simulator.make` on it directly fails at boot with `ResourceRequirementsNotClosed`. That happens even if you also mounted a local `provide(...)` inside the same state machine. An explicit slot always requires an explicit `.bind(...)` from a spawning parent (or a cross-root slot binding at engine registration).",
        ),
        paragraph(
          "It is tempting to fix that by dropping the open-slot child into a small parent harness with `provide(LocalPool)` and `spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool)`, running `ModelCheck.verify` on the parent, and calling it a day. But `ModelCheck` does not step inside spawned child state machines. It injects the `Exit` values you list in `children` directly into the parent. If you only check the parent with `children: { CacheReader: [Exit.succeed(42)] }`, two real bugs can slip right past a `Passed` result.",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "A bug inside `CacheReader` itself (for instance, `Read.Error` entering an atomic `Failed` state with no way out, stranding the child). The parent harness never runs `CacheReader`'s rules, so it cannot see it.",
            },
            {
              detail:
                "A bug in the parent's failure handling (for instance, `CacheReaderChart.Error` moving the parent into an atomic `Degraded` state with no recovery rule). Because `children` only listed `Exit.succeed(42)`, the parent's error edge never ran.",
            },
          ],
        },
        paragraph("Check **both sides** with the same production rules."),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Share `CacheReader`'s production rules with a closed model. Put the shared states (`Reading`, `Finished`, `Failed`) and `Read.Done` / `Read.Error` rules in one factory (`defineCacheReader`), where the only difference between the open production state machine and the closed verification model is how `Read` binds to `Cache`. Production attaches `.using(Pool)`, while the closed model mounts `provide(LocalPool, { capacity: 1 })` on `CacheReader` and leaves `invoke(Read, ...)` unslotted so it closes locally. Run `ModelCheck.explore` on the buggy version, `StuckReaderChart`, with both `Exit.succeed(42)` and `Exit.fail(unavailable)` (using `Resource.Unavailable(Cache)`). The deadlock disappears when `ClosedCacheReaderChart` makes `Failed` a `State.Error` and returns the reason.",
            },
            {
              detail:
                'Check the bound parent harness with both outcomes. Now wrap the real open-slot `CacheReaderChart` in `HarnessChart` with `spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool)`, and list **both** `Exit.succeed(42)` and `Exit.fail("Busy")` under `children.CacheReader`. If `Harness` handles `CacheReaderChart.Error` by entering a dead-end `Degraded` state, `ModelCheck` surfaces the exact failing-child witness (`1. rejectChild CacheReader "Busy"` → `Running Degraded`), replayable with `ModelCheck.replay`. Once `Harness` settles or recovers cleanly, `ModelCheck.verify` passes exhaustively across both outcomes.',
            },
          ],
        },
        OpenSlotWitnessExplorable,
        {
          _tag: "Code",
          language: "ts",
          filename: "modelcheck-open-slot.ts",
          code: excerpt(sources.openSlot, "import", "// Compare those checks"),
          foldLabel: "Show the shared rules and both checks",
        },
        paragraph(
          "Where does `ModelCheck` stop? Neither the closed child model nor the parent harness executes live `Cache` `acquire` / `release` hooks, multi-child contention on `LocalPool`, attenuation checks, or cross-root authorization. Once your state machine rules pass `ModelCheck.verify`, verify live admission, contention, and authorization on a real engine (`StatechartEngine.layerMemory` or Cluster) with both state machines registered. See [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure) and [Testing, Simulation, and Conformance](/docs/understand/testing-simulation-and-conformance).",
        ),
      ],
    },
  ],
})
