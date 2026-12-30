import { FourHeartbeatBench, AncestorSwallowProbe } from "../../demos/targetlessOn/Explorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as silent from "./charts/targetlessOn01.js"
import * as listening from "./charts/targetlessOn02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "events-and-transitions/targetless-on",
  title: "Targetless on",
  pageLayout: "reference",
  examplePrefix: "targetless-on",
  deck: "In Motive, you write `on(Heartbeat)` with no target state at all. That is a targetless rule.",
  summary:
    "Compare refusal, targetless on(Heartbeat), self-targeting, and .reenter() on an active streaming connection.",
  keywords: [
    "Heartbeat",
    "Connection",
    "Keepalive",
    "self-target",
    "targetless",
    "timer",
    "ancestor",
    "Streaming",
  ],
  symbols: ["on", ".reenter", "Timer.relative", "arm", ".restart", ".update", ".when"],
  diagnostics: [
    "AcceptedEventMustBelongToChart",
    "WorkOutcomeNeedsHandler",
    "UpdateTargetMustRemainActive",
    "ReentryNeedsTarget",
    "TransitionPropsTargetMustBeEntered",
    "AlwaysNeedsTargetOrGuard",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    { id: "beat-1", heading: "", blocks: [] },
    { id: "beat-2", heading: "", blocks: [] },
    {
      id: "self-target",
      heading: "",
      blocks: [
        FourHeartbeatBench,
        {
          _tag: "Paragraph",
          text: "Picture a streaming connection state machine. At the top you have `Connection`, with two children: `Connected` and `Disconnected`. Inside `Connected`, you have `Idle` and `Streaming`. When `Connected` enters, it increments an entry counter on `Connection` and arms a one-minute `Keepalive` timer.",
        },
        {
          _tag: "Paragraph",
          text: "Now suppose the user has clicked `StartStream`, so the active path is `Connection` -> `Connected` -> `Streaming`. Twenty seconds have ticked by on that sixty-second `Keepalive` timer, so forty seconds remain and its deadline sits at `01:00`. A `Heartbeat` arrives from the server.",
        },
        {
          _tag: "Paragraph",
          text: "All you want to do is accept that heartbeat while staying right where you are. You do not want to kick the user back to `Idle`. You do not want to tear down `Connected`, interrupt an active stream, or accidentally replace a timer you meant to leave alone.",
        },
      ],
    },
    {
      id: "no-target",
      heading: "What actually happens when you leave out the target",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you omit the target in `on(Heartbeat)`, the compiler gives that rule no exit domain (`domain = -2` in `Compile.ts`). At runtime, when `Heartbeat` arrives:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Motive marks the step `Handled` and commits it, so `seq` advances by one (`2 -> 3`).",
            },
            {
              detail:
                "The exit set is empty. No `exit()` actions run, no child states are left behind, and nothing mounted on the state is cancelled or interrupted.",
            },
            {
              detail:
                "Any actions chained onto the rule (`.update(...)`, `.emit(...)`, `.raise(...)`, `.send(...)`, `.restart(...)`, `.cancel(...)`, `.acknowledge(...)`) run in written order.",
            },
            {
              detail:
                "The entry set is empty. No `entry()` actions run, no state data is reconstructed, and `Connected`'s `Keepalive` timer keeps its exact occurrence ref and its original `01:00` deadline.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Even a completely bare `on(Heartbeat)` with zero actions chained onto it still commits a real `Handled` step. That surprises people coming from plain reducers where a no-op looks identical to ignoring an event. In Motive those two outcomes are completely different:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "If no active state listens for `Heartbeat` (for example, only `Disconnected` declares `on(Heartbeat)` while `Connected` is active), sending `Heartbeat` comes back `Refused`. Nothing commits, `seq` stays at `2`, and no row is added to the durable timeline. (Putting `on(Heartbeat)` on `Disconnected` is also why the state machine even compiles with `accepts: [Heartbeat, StartStream]`: `Statechart.make` rejects any event in `accepts` that has zero listeners anywhere in the tree with `AcceptedEventMustBelongToChart`.)",
            },
            {
              detail:
                "If `Connected` declares bare `on(Heartbeat)`, sending `Heartbeat` comes back `Handled`. `seq` advances from `2` to `3`, the timeline records the step, and `Streaming` plus `Keepalive` stay completely undisturbed.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "You already saw bare targetless `on(...)` doing real work in the `Connected` snippet itself: `on(Keepalive.Done)`. A singular timer firing requires an unconditional handler (`WorkOutcomeNeedsHandler`) because a spent timer cannot offer its firing a second time. Writing bare `on(Keepalive.Done)` is how you tell Motive explicitly: let the timer spend, stay in `Connected`, and do not change states.",
        },
      ],
    },
    {
      id: "four-rules",
      heading: "Targetless vs. bare targetless vs. self-target vs. .reenter()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "This is the place where one extra argument changes everything, so it helps to line all four heartbeat rules up on the exact same `Connected.Streaming` snapshot (at `t = 00:20`, with `Keepalive` due at `01:00` and `Connected` entries at `1`):",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**No active listener on `Connected`:** `Heartbeat` is `Refused`. `seq` stays `2 -> 2`. `Streaming` stays active, `Connected` entries stays `1`, and `Keepalive` keeps its original ref (`gen 1`) and `01:00` deadline.",
            },
            {
              detail:
                "**Bare targetless `on(Heartbeat)`:** `Heartbeat` is `Handled`. `seq` advances `2 -> 3`. Zero states exit and zero states enter. `Streaming` stays active, `Connected` entries stays `1`, and `Keepalive` keeps its original ref (`gen 1`) and `01:00` deadline.",
            },
            {
              detail:
                "**Targetless with actions (`on(Heartbeat).update(...)` or `on(Heartbeat).restart(Keepalive)`):** Still zero exits and zero entries, `Streaming` stays active, and `Connected` entries stays `1`. With `.update(...)`, only the patched fields change while `Keepalive` keeps its original ref and `01:00` deadline. If you genuinely want a heartbeat to push the keepalive timeout back out to sixty seconds without disturbing `Streaming`, chain `.restart(Keepalive)` on the targetless rule: `Connected` still never exits, `Streaming` stays active, `entries` stays `1`, and only `Keepalive` mints a new occurrence ref (`gen 3`) with a fresh `01:20` deadline.",
            },
            {
              detail:
                "**Internal self-target `on(Heartbeat, Connected)`:** Passing `Connected` as the target looks almost identical to targetless `on(Heartbeat)`, and on a compound state it is a very easy bug to write by accident. `Connected` itself stays active (its exit domain is `Connected`), so `Connected` entries stays `1` and `Keepalive` keeps its original ref and `01:00` deadline. **But** Motive exits every active state strictly below `Connected` and re-enters `Connected`'s initial child. That means `Streaming` exits and the connection snaps back to `Idle`, cutting off the active stream!",
            },
            {
              detail:
                "**Explicit re-entry `on(Heartbeat, Connected).reenter()`:** Adding `.reenter()` moves the exit domain up to `Connection`. Motive exits `Streaming` and `Connected`, then enters `Connected` and `Idle` fresh. `Connected` entries increments from `1` to `2`, any fields on `Connected` rebuild from defaults or a producer, any activities or child state machines mounted on `Connected` are interrupted or cancelled and started anew, and `Keepalive` is cancelled and re-armed with a brand-new occurrence ref (`gen 3`) and a fresh `01:20` deadline.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "One quick note on atomic states: if you write `on(Heartbeat, Streaming)` on the atomic state `Streaming` itself (without `.reenter()`), `Streaming` has no children below its exit domain, so its exit and entry sets happen to be empty too. Even then, writing targetless `on(Heartbeat)` is much clearer. It states directly that nothing should exit, and it will not silently start resetting child states if you later split `Streaming` into a compound state.",
        },
      ],
    },
    {
      id: "ancestor-lookup",
      heading: "Stopping ancestor lookup vs. refusing",
      blocks: [
        {
          _tag: "Paragraph",
          text: "There is a second reason bare `on(Event)` matters: event dispatch climbs from each active leaf up to the root and stops at the first enabled rule.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose `Connected` has a fallback rule like `on(Heartbeat, Disconnected)` or `on(Heartbeat).update(...)`, and `Streaming` wants to absorb `Heartbeat` quietly without letting `Connected` react. Putting bare `on(Heartbeat)` on `Streaming` catches the event right at the leaf, commits `Handled`, and stops the upward walk. `Connected`'s rule never runs.",
        },
        AncestorSwallowProbe,
        {
          _tag: "Paragraph",
          text: "Compare that with a guarded targetless rule on `Streaming`:",
        },
        {
          _tag: "Paragraph",
          text: "`on(Heartbeat).when(({ state }) => state.absorbing)`",
        },
        {
          _tag: "Paragraph",
          text: "When `state.absorbing` is `true`, `Streaming` wins and `Connected` never sees the event. When `state.absorbing` is `false`, that rule is not enabled, so Motive does **not** treat it as handled. Lookup keeps climbing to `Connected`. If `Connected` has an enabled rule, `Connected` handles it; if nothing above `Streaming` has an enabled rule, the send comes back `Refused`.",
        },
        {
          _tag: "Paragraph",
          text: "The same rule shows up inside `match`: if you close `on(Heartbeat, ({ match }) => match.when(...).orElse())` with an empty `.orElse()`, that fallback arm is targetless and unconditional. It claims the event as `Handled` and stops ancestor lookup, instead of falling through to a parent state.",
        },
      ],
    },
    {
      id: "what-stays-alive",
      heading: "What stays alive (and a couple of things worth knowing up front)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because a targetless rule exits nothing, everything attached to the active states stays right where it is:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "Active descendant states stay active (`Connected.Streaming` does not drop to `Idle`).",
            },
            {
              detail:
                "State-scoped fields keep their values unless you explicitly patch them with `.update(...)`.",
            },
            {
              detail:
                "Mounted timers keep their occurrence ref and committed deadline (unless you explicitly call `.restart(...)` or `.cancel(...)`).",
            },
            {
              detail:
                "Mounted Activities keep running without interruption, and spawned child state machines stay running without cancellation.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "One nuance on work outcomes: if you use targetless `on(Job.Done)` or `on(Keepalive.Done)` to handle a singular Activity or singular Timer completion, the kernel has already cleared that spent occurrence before running your rule. Handling it targetlessly keeps the state active with the timer spent or the Activity finished and cleared, without starting a new one. (A finished singular child state machine stays recorded as settled until the parent exits.)",
        },
        {
          _tag: "Paragraph",
          text: "A second nuance shows up in parallel states. Because a targetless rule has an empty exit set, it never conflicts with a transition in another parallel region. Both can win in the same microstep. That is usually great: one region can record a note or emit an event targetlessly while its sibling moves to a new state. Just keep one guardrail in mind: if the sibling region exits the enclosing `State.Parallel` in that microstep and your targetless rule tries to `.update(...)` a state inside that departing subtree, Motive catches it at runtime with `UpdateTargetMustRemainActive` and rolls back the entire macrostep cleanly so the previous snapshot stays intact.",
        },
        {
          _tag: "Paragraph",
          text: "Finally, a few things Motive intentionally forbids on targetless rules at compile time:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**No `.reenter()` without a target:** calling `on(Heartbeat).reenter()` is a compile-time error (`ReentryNeedsTarget`). If you want to exit and re-enter a state, name the target (`on(Heartbeat, Connected).reenter()`).",
            },
            {
              detail:
                "**No entry producer:** a targetless rule enters nothing, so it cannot take a state constructor producer. Use `.update(State, producer)` to change fields on an active state. (Likewise, putting a producer on a retained self-target like `on(Heartbeat, Connected, makeConnected)` without `.reenter()` fails with `TransitionPropsTargetMustBeEntered`.)",
            },
            {
              detail:
                "**No bare `always()`:** an unguarded targetless `always()` would spin forever on the same configuration, so Motive rejects it (`AlwaysNeedsTargetOrGuard`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "[Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions) · [.reenter](/docs/events-and-transitions/reenter) · [.update](/docs/actions/update)",
        },
      ],
    },
  ],
})

export const targetlessOn: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "targetless-on-01",
      lessonAnchor: "beat-1",
      lessonId: lesson.id,
      title: "Targetless on · No active listener refuses Heartbeat",
      filename: "targetless-on.ts",
      mode: "browser",
      chart: silent.ConnectionChart,
      sourceCode: sources.targetlessOn01,
      summary: "Send StartStream and check which state listens for Heartbeat in the source.",
    },
    {
      id: "targetless-on-02",
      lessonAnchor: "beat-2",
      lessonId: lesson.id,
      title: "Targetless on · Handle Heartbeat in place",
      filename: "targetless-on.ts",
      mode: "browser",
      chart: listening.ConnectionChart,
      sourceCode: sources.targetlessOn02,
      summary: "Send StartStream and two Heartbeat events. Check the step number and the Keepalive timer.",
    },
  ],
}
