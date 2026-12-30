import { checkoutLab } from "../../demos/always/AlwaysExplorable.js"
import { checkoutSource, totalRoute } from "../../demos/always/source.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import * as manual from "./charts/always01.js"
import * as automatic from "./charts/always02.js"
import * as chain from "./charts/always03.js"
import { sources } from "./sources.js"

const deck = "An `always` rule has no trigger event."
const { lesson } = defineLesson({
  id: "events-and-transitions/always",
  title: "always",
  pageLayout: "reference",
  examplePrefix: "always",
  deck,
  summary: deck,
  keywords: [
    "Checkout",
    "eventless",
    "transient",
    "stabilization",
    "cycle",
    "microstep",
    "macrostep",
    "StampOrder",
  ],
  symbols: ["Rules.of", "always", ".when", ".update", ".raise", ".emit", "Query.gen", "Simulator.make"],
  diagnostics: [
    "AlwaysNeedsTargetOrGuard",
    "MicrostepLimitExceeded",
    "UnconditionalSelfLoop",
    "QueryEventMustMatchTrigger",
    "QueryEventReadRequiresStepContext",
    "TargetOfFieldedStateNeedsProducer",
    "GuardMustReturnBoolean",
    "GuardMayAppearOnce",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "checkout",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: "Sometimes a state finishes its setup the moment it enters and has no external event to wait for. Instead of making callers send a synthetic follow-up command, give that state an `always` rule.",
        },
        {
          _tag: "Paragraph",
          text: "In the checkout state machine below, sending `Begin` enters `Preparing`. From there, `always` rules carry the instance through `Validating` and into `Ready` inside the same [macrostep](/docs/understand/macrostep), so subscribers never see the transient steps in between.",
        },
        checkoutLab,
        {
          _tag: "Code",
          language: "ts",
          filename: "checkout-always.ts",
          foldLabel: "Full source",
          code: checkoutSource,
        },
      ],
    },
    {
      id: "guarded-routing",
      heading: "Guarded routing on entry and after .update(...)",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "`Idle` handles `Begin` and enters `Preparing`. Its entry action sets `prepared` on `Checkout`, then `always(Validating)` hands off to `Validating`. Now the state machine has a real decision to make.",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "If the address is verified and the order is at or below $500, route straight to `Ready`.",
            },
            {
              detail: "If the address is verified and the order is over $500, route to `ManualReview`.",
            },
            {
              detail:
                "If the address is not verified yet, neither guard passes, so **stay put in `Validating`**.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(checkoutSource, "export class Validating", "export class Ready"),
        },
        {
          _tag: "Paragraph",
          text: "In that third case both [guards](/docs/events-and-transitions/guards) return `false` and Motive commits `Validating` at sequence 2. Now the customer confirms their address and the app sends `VerifyAddress`. Look at `on(VerifyAddress)`. It has no target. It only runs [.update](/docs/actions/update) on `Checkout`.",
        },
        {
          _tag: "Paragraph",
          text: "Even though `Validating` never exited or re-entered, Motive checks `always` rules after every microstep. The data just changed, so `isStandardOrder` or `isHighValueOrder` now returns `true`. The order reaches `Ready` or `ManualReview` in that same `VerifyAddress` commit. If you add another event like `EditTotal`, the same rules run after its update.",
        },
        {
          _tag: "Paragraph",
          text: "This also happens at birth. When `start(...)` runs, Motive enters the initial configuration and drains enabled `always` rules before committing sequence 1. An initial routing state can read freshly seeded parent data before any caller sends an event.",
        },
        {
          _tag: "Paragraph",
          text: "If you already know the address is verified and one branch must win, use [match](/docs/events-and-transitions/match).",
        },
        { _tag: "Code", language: "ts", code: totalRoute },
        {
          _tag: "Paragraph",
          text: "Motive tries arms in written order. Structural guard proofs flow into the winning arm’s producer and actions. With no triggering event, `EventlessMatch` offers only `.when(...)` and `.orElse(...)`. There is no `.tag(...)`, and `.orElse(...)` requires a target state.",
        },
      ],
    },
    {
      id: "bare-always-and-eventless-reads",
      heading: "Why bare always() is illegal",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You might wonder why you can write a targetless `on(Ping)` to swallow an event in place, yet you cannot write a bare `always()`.",
        },
        {
          _tag: "Paragraph",
          text: "After `on(Ping)` runs, `Ping` is consumed, so the loop moves on. An eventless rule has nothing to consume. With no target to leave the state and no guard that could flip to `false`, the state would stay active and the rule would stay enabled on the very next pass.",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript has no zero-argument overload for `always`. Pass a target like `always(Ready)`, parallel targets like `always([Left, Right], pairs)`, or a `match` builder. Motive rejects an unguarded, targetless edge with `AlwaysNeedsTargetOrGuard` during rule construction or assembly, including a bare `.orElse()` in an eventless match.",
        },
        {
          _tag: "Paragraph",
          text: "A guarded `.when(guard, (then) => then.update(...))` arm can stay in place. Make sure the update actually flips the guard condition or you’ll hit the microstep cap.",
        },
        {
          _tag: "Subheading",
          text: "Why `event` is `never` in `always` callbacks",
        },
        {
          _tag: "Paragraph",
          text: "An `always` callback gets `state` and `meta`. No event triggered the transition, so there’s no payload to read. TypeScript reports `QueryEventMustMatchTrigger` if you use `Query.event(...)` in an eventless guard, producer, or action. Motive also rejects the read at runtime. Copy the fields you need into state on the `on(...)` transition first.",
        },
      ],
    },
    {
      id: "transient-states-and-priority",
      heading: "Transient states and drain priority",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-3",
          text: "Follow the verified $120 checkout. `Preparing` and `Validating` are real states during the fold, yet no subscriber sees either one. Motive publishes a single `Snapshot` at rest. A component subscribed through `observe(...)` or a server reader following `changes` jumps directly from `#1 Idle` to `#2 Ready`.",
        },
        {
          _tag: "Paragraph",
          text: "The macrostep’s `trace` keeps the intermediate hops. Transient states run their `entry()` and `exit()` actions. Updates to retained ancestors survive, as do `.emit(...)` notifications in the outbound plan. That’s why `Checkout.prepared` is still `true` in `Ready`.",
        },
        {
          _tag: "Paragraph",
          text: "If a transient state arms a timer, invokes an Activity, or spawns a child, it exits before the macrostep commits. The mounted work ends with it. Put long-lived work on a state that actually rests, or on a retained ancestor.",
        },
        {
          _tag: "Subheading",
          text: "Which state handles `StampOrder`?",
        },
        {
          _tag: "Paragraph",
          text: "`Preparing` queues `StampOrder` on entry. It even has its own `on(StampOrder)` handler. But Motive exhausts enabled `always` transitions and reconciles dynamic `.each` families before taking the next [raised event](/docs/actions/raise) or nested `State.done` or `State.error` completion off the internal queue.",
        },
        {
          _tag: "Paragraph",
          text: 'On the verified $120 order, `StampOrder` waits through both automatic hops. On microstep 4, `Ready` finally handles it and records `stampedIn: "Ready"`.',
        },
        {
          _tag: "Paragraph",
          text: 'Set Address to Missing and try again. Both guards decline after microstep 2, so `Validating` handles `StampOrder` itself. Send `VerifyAddress` and look at `stampedIn` in sequence 3. It still says `"Validating"`.',
        },
        {
          _tag: "Paragraph",
          text: "Whenever a queued event triggers a transition, Motive goes right back to checking `always` before taking the next item. If an exit action raises an event, its guards see the departed state as already gone. See the [drain order](/docs/understand/macrostep#drain-order).",
        },
      ],
    },
    {
      id: "settling",
      heading: "Cycles, settling, and the 256-microstep limit",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Set Cycle wire to Loop back to Preparing and send `Begin`. Now `Validating` points back to `Preparing` with `always(Preparing)`. Neither state can settle.",
        },
        {
          _tag: "Paragraph",
          text: "Each macrostep has a budget of **256 counted microsteps**. In this cycle, `Begin` and every `always` transition count. On the 257th counted decision the kernel aborts the fold with `MicrostepLimitExceeded`, carrying `{ chart, limit: 256, trigger }`. Nothing commits. Motive discards every in-flight update and emission, and the snapshot stays at `#1 Idle`.",
        },
        {
          _tag: "Paragraph",
          text: "A trace can show more than 256 microsteps. Handling a `MemberAdded` or `MemberRemoved` notification from a dynamic `.each` family only counts if the handler itself adds or removes members.",
        },
        {
          _tag: "Paragraph",
          text: "The opt-in `motive-lint --unconditional-self-loops` check flags an unguarded `always(Self)`. You can also pass `unconditionalSelfLoops: true` to `analyzeChart`. Use `ModelCheck.explore` to exercise cycles across multiple states.",
        },
        {
          _tag: "Paragraph",
          text: "A guarded self-loop can safely count down if each pass reduces the counter and it finishes within the budget. When progress depends on external input, wall-clock time, or I/O, wait for `on(...)`, a timer (`arm`), or an Activity (`invoke`).",
        },
        {
          _tag: "Paragraph",
          text: "Initial entry counts as the first microstep, so a loop at birth can fail before sequence 1 commits. See [Macrosteps and Microsteps](/docs/understand/macrostep#drain-order) for the full drain order.",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "What to check"],
          rows: [
            [
              "`AlwaysNeedsTargetOrGuard`",
              "Give the eventless rule a target. A targetless match arm needs a guard.",
            ],
            [
              "`MicrostepLimitExceeded`",
              "Follow the enabled edges. Which one can still run after 256 counted microsteps?",
            ],
            ["`UnconditionalSelfLoop`", "Check whether `always(Self)` can ever stop."],
            [
              "`QueryEventMustMatchTrigger`",
              "Move the event read to `on(...)` and store the result in state.",
            ],
            [
              "`TargetOfFieldedStateNeedsProducer`",
              "Supply the target’s required fields, like `reason` on `ManualReview`.",
            ],
          ],
        },
      ],
    },
  ],
})

export const always: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "always-01",
      lessonId: lesson.id,
      lessonAnchor: "beat-1",
      title: "always · Manual two-step transition",
      filename: "always.ts",
      mode: "browser",
      chart: manual.CheckoutChart,
      sourceCode: sources.always01,
      summary: "Send Begin, then Continue to reach Ready.",
    },
    {
      id: "always-02",
      lessonId: lesson.id,
      lessonAnchor: "beat-2",
      title: "always · Advance automatically with always(Ready)",
      filename: "always.ts",
      mode: "browser",
      chart: automatic.CheckoutChart,
      sourceCode: sources.always02,
      summary: "Send Begin to reach Ready without Continue.",
    },
    {
      id: "always-03",
      lessonId: lesson.id,
      lessonAnchor: "beat-3",
      title: "always · Chain multiple automatic hops in one step",
      filename: "always.ts",
      mode: "browser",
      chart: chain.CheckoutChart,
      sourceCode: sources.always03,
      summary: "Send Begin and follow Preparing and Validating in the trace.",
    },
  ],
}
