import { bench, probe } from "../../demos/ParallelStatesExplorable.js"
import { independent, resetRows, together } from "../../demos/parallelStates/runtime.js"
import { defineLesson, demonstration, excerpt } from "../authoring.js"
import { switches } from "../runtime.js"
import { OrderChart as flat } from "./charts/orderFlat.js"
import { OrderChart as parallel } from "./charts/orderParallel.js"
import { OrderChart as reset } from "./charts/orderReset.js"
import { sources } from "./sources.js"

export const parallelStates = defineLesson({
  id: "state-modeling/parallel-states",
  title: "Parallel States",
  examplePrefix: "parallel-states",
  pageLayout: "explorer",
  bench,
  deck: "Say you’re modeling a pickup locker. The door can open before anyone pays, and a customer can pay before walking up to the kiosk. What happens if one event needs to reset both?",
  summary: "Give a locker door and a payment their own regions, then reset both in one step.",
  keywords: ["Order", "Door", "Payment", "orthogonal", "region", "Reset", "atomic commit"],
  symbols: [
    "State.Parallel",
    "States.make",
    "Query.substates",
    "Query.substate",
    "Query.parallel",
    "State.done",
    "Guard.active",
  ],
  diagnostics: [
    "ParallelNeedsRegions",
    "TargetsMustBeOrthogonal",
    "StateCannotComplete",
    "StrictReadRequiresActiveState",
    "UpdateTargetMustRemainActive",
  ],
  beats: [
    {
      ...demonstration(flat, switches(flat, "order", "OpenDoor")),
      source: sources.orderFlat,
      filename: "orderFlat.ts",
      focus: ["[ClosedUnpaid, OpenUnpaid", "on(OpenDoor, OpenUnpaid)", "on(OpenDoor, OpenPaid)"],
      title: "Watch the flat model multiply",
      body: "Look at `Order` in this first version. It’s a plain `State.Compound` with `ClosedUnpaid`, `OpenUnpaid`, `ClosedPaid` and `OpenPaid`.\n\nClick `OpenDoor`, then `Pay`, then `CloseDoor`. It behaves fine on screen, until you read the code. Each copy of `OpenDoor` has to carry the payment status across the transition. Open the door again and watch which copy runs this time.\n\nNow add a `Latch` that can be `Unlocked` or `Locked`. You’ve doubled the flat model to eight leaves and twenty-four rules. Every door and payment rule has to remember whether the latch is locked.",
    },
    {
      ...demonstration(parallel, independent),
      source: sources.orderParallel,
      filename: "orderParallel.ts",
      focus: ["State.Parallel", "Query.substates(Order)", "Query.substate(Door)"],
      title: "Give each dimension its own region",
      body: "Swap `Order` from `State.Compound` to `State.Parallel`. Motive enters both child compounds together. Each region enters its first child, so you start with `Door.Closed` and `Payment.Unpaid`.\n\nClick `Pay`, then `OpenDoor`, then `CloseDoor`. `Query.substate(Door)` goes from `Closed` to `Open` and back. `Query.substate(Payment)` stays `Paid` the whole time. Each event is written once. If you add a `Latch` region next week, `Door` and `Payment` stay untouched.",
    },
    {
      ...demonstration(reset, together),
      source: sources.orderReset,
      filename: "orderReset.ts",
      focus: ["on(Reset, Closed)", "on(Reset, Unpaid)"],
      title: "Reset both regions in one commit",
      body: "Click `OpenDoor`, then `Pay`, then `Reset` once. The sequence advances by one. Both `Door.Open` and `Payment.Paid` win in the same microstep. A subscriber never sees a half-reset frame with the door closed and the order still paid.\n\nThe regions move independently, but they belong to the same state machine. Motive checks every active leaf for the same event. Here we added `Reset` to `OrderEvent`, with `on(Reset, Closed)` on `Open` and `on(Reset, Unpaid)` on `Paid`.",
      note: "Use `Reset demo` to clear the trace and start again at sequence 1. Compare [all four starting positions](#test-the-topology).",
    },
  ],
  proseSections: [
    {
      id: "every-region",
      heading: "What stays active in every region?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "That last readout catches almost everyone the first time. `Query.substates(Order)` stays `{ Door, Payment }` even when you open the door. It returns the immediate region instances. Both stay active for the lifetime of `Order`. You’d see a change there if you updated fields on `Door` or `Payment` itself.",
        },
        {
          _tag: "Paragraph",
          text: "If you want the parent’s fields too, `Query.parallel(Order)` gives you `{ state, substates }`. To branch on the leaf inside a region, read `Query.substate(Door)` or `Query.substate(Payment)`. Each returns the active child union, `Closed | Open` or `Unpaid | Paid`.",
        },
        {
          _tag: "Paragraph",
          text: "A `State.Parallel` needs at least two executable regions. Each can be atomic, compound or parallel. Direct `State.Done` and `State.Error` children can’t serve as regions. `State.DeepHistory` and `State.ShallowHistory` can bookmark the regions without counting toward the minimum. Too few regions give you `ParallelNeedsRegions`.",
        },
        {
          _tag: "Subheading",
          text: "When can Door read Payment?",
        },
        {
          _tag: "Paragraph",
          text: "Once both regions are active, a query in `Door` can read `Order` and `Payment` strictly. Watch out inside `entry()`, though. Motive enters the regions in tuple order. On the way in, `Door` runs its entry actions before Motive installs `Payment`. A strict `yield* Payment` there fails with `StrictReadRequiresActiveState`. Use `Query.option(Payment)` during entry or wait until entry finishes.",
        },
        {
          _tag: "Paragraph",
          text: "If you’re wondering why the door can open before anyone pays, good catch. An attendant might open it to stock the locker. For customer pickup, you could put `.when(Guard.active(Paid))` on the `on(OpenDoor, Open)` rule in `Closed`. That keeps the door locked until payment clears.",
        },
        {
          _tag: "Subheading",
          text: "What if the payment is declined?",
        },
        {
          _tag: "Paragraph",
          text: "You wouldn’t want a kiosk reset to erase a real payment. The locker above uses two resettable switches so you can see how they move. Now let each region finish. Try `Decline` first. Does `Fulfilling` finish before you click `Collect`?",
        },
        probe,
        {
          _tag: "Paragraph",
          text: "A compound region settles when it enters a direct `State.Done` or `State.Error` child. The parallel state waits for every region to settle. Even when `Payment` ends in `Declined`, the parent gets `State.done(Fulfilling)` once `Door` finishes. Parallel states have only a `State.done` channel. There’s no `State.error` channel on the parallel state.",
        },
        {
          _tag: "Paragraph",
          text: "The event carries both results in `event.value`, a frozen record keyed by region tag. Each entry is an Effect `Exit`. The enclosing `Order` uses `match.when` to pin each outcome to its region and keeps the results on the destination state.",
        },
        {
          _tag: "Code",
          filename: "fulfilling.ts",
          language: "ts",
          code: sources.fulfilling,
          excerpt: excerpt(sources.fulfilling, "    on(State.done(Fulfilling)", "\n  ])").replace(
            /^    /gmu,
            "",
          ),
          foldLabel: "Full program",
        },
        {
          _tag: "Paragraph",
          text: "If even one region can never settle, neither can the parallel state. In the resettable locker, neither region has a terminal leaf. Referencing `State.done(Order)` there gives you `StateCannotComplete`.",
        },
        {
          _tag: "Subheading",
          text: "Can you enter both regions halfway through?",
        },
        {
          _tag: "Paragraph",
          text: "An outer rule like `on(QuickOpen, [Open, Paid])` can enter both leaves directly. Motive checks each pair of targets. Neither may contain the other, neither may be a history state, and their nearest common ancestor must be a `State.Parallel`. Otherwise you’ll see `TargetsMustBeOrthogonal`. Any region you leave out follows its initial path.",
        },
      ],
    },
    {
      id: "test-the-topology",
      heading: "Which regions handle Reset?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "One `Reset` can move both regions, just one, or neither.",
        },
        {
          _tag: "Table",
          headers: ["Before Reset", "Winning sources", "Exited together", "Outcome"],
          rows: resetRows,
        },
        {
          _tag: "Subheading",
          text: "What runs first?",
        },
        {
          _tag: "Paragraph",
          text: "When both regions handle `Reset`, `States.make(() => [Door, Payment])` determines the order inside the microstep.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Exit",
              detail: "inside out, in reverse tuple order. `Payment.Paid` leaves first, then `Door.Open`.",
            },
            {
              lead: "Run the winning rules’ actions",
              detail: "in tuple order, `Door.Open` first, then `Payment.Paid`.",
            },
            {
              lead: "Enter",
              detail: "outside in, in tuple order. `Door.Closed` enters first, then `Payment.Unpaid`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The two rules exit different leaves, so both run. All of it commits together in a single sequence increment.",
        },
        {
          _tag: "Subheading",
          text: "What if both rules try to leave Order?",
        },
        {
          _tag: "Paragraph",
          text: "Suppose `Door` and `Payment` both handle `Cancel` by targeting `Cancelled` outside `Order`. Either rule would exit both regions. When exit sets overlap, Motive resolves the conflict before running any actions. Here the two regions are peers, so tuple order breaks the tie. `Door` comes first and wins.",
        },
        {
          _tag: "Paragraph",
          text: "Now suppose `Order` handles `Pause` by leaving the locker while `Door.Open` handles it locally. Leaving `Order` would also exit `Door.Open`. The descendant wins, even if `Payment` walked up to the shared ancestor rule.",
        },
        {
          _tag: "Paragraph",
          text: "A targetless rule like `on(Audit).emit(Logged)` exits nothing. It can run beside a peer that leaves `Order`. If it tries to `.update(...)` a state that peer is exiting, Motive rejects the step with `UpdateTargetMustRemainActive` and keeps the previous snapshot intact.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Open the door, pay and send `Reset` once.",
      expected: "The sequence advances by one. Both leaves exit in the same step.",
      check: ({ trace }) =>
        trace.some(
          (row, i) =>
            row.trigger === "Reset" &&
            row.outcome === "Handled" &&
            row.seq === trace[i - 1]!.seq + 1 &&
            row.transitions?.length === 2 &&
            row.activePaths.includes("Door.Closed") &&
            row.activePaths.includes("Payment.Unpaid"),
        ),
    },
    {
      beatId: "beat-3",
      prompt: "Send `Reset` while `Door` is already `Closed` and `Payment` is `Paid`.",
      expected: "Only `Payment.Paid` transitions, returning to `Unpaid` in one step.",
      check: ({ trace }) =>
        trace.some(
          (row, i) =>
            row.trigger === "Reset" &&
            row.outcome === "Handled" &&
            row.transitions?.length === 1 &&
            trace[i - 1]?.activePaths.includes("Payment.Paid") === true,
        ),
    },
  ],
})
