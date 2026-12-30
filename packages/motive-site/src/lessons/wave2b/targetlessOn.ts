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
  deck: "Targetless `on(Heartbeat)` handles the event without leaving the active state. Compare four rules.",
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
                "Motive selects the enabled rule on `Connected`. Its exit set is empty, so neither `Streaming` nor `Connected` runs any `exit()` actions.",
            },
            {
              detail:
                "Motive runs any actions chained onto the rule in the order you wrote them. The bare rule has none.",
            },
            {
              detail:
                "The rule enters no states, so no `entry()` actions run. With bare `on(Heartbeat)`, `Keepalive` retains its occurrence ref and its original `01:00` deadline.",
            },
            {
              detail:
                "Motive drains any remaining microsteps, including those triggered by raised events. The step then commits as `Handled` and `seq` advances once, from `2` to `3`.",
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
      heading: "Comparing the four heartbeat rules",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each column starts in `Connected.Streaming` at `00:20`. The first entry into `Connected` armed `Keepalive` for `01:00`. Send a heartbeat and compare the results.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**No active listener.** Only `Disconnected` listens for `Heartbeat`. The send returns `Refused` and `seq` stays at `2`.",
            },
            {
              detail:
                "**Targetless.** Bare `on(Heartbeat)` commits as `Handled` and advances `seq` to `3`. `Streaming` stays active and the original timer keeps its deadline. Try `.update(...)` to increment `heartbeats`, or `.restart(Keepalive)` to replace the timer with a new occurrence (`gen 3`) due at `01:20`. Neither action restarts the stream.",
            },
            {
              detail:
                "**Self-target.** With `on(Heartbeat, Connected)`, Motive exits the active states strictly below `Connected` and enters its initial child. The stream ends as `Streaming` gives way to `Idle`. `Connected` itself stays active, so its entry count stays at `1` and the original timer is still due at `01:00`.",
            },
            {
              detail:
                "**Re-entry.** Adding `.reenter()` to the self-target moves the exit domain up to `Connection`. Motive exits `Streaming` and `Connected`, then enters `Connected` and `Idle`. The entry count rises to `2`. A new `Keepalive` occurrence (`gen 3`) is due at `01:20`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you write `on(Heartbeat, Streaming)` on the atomic state `Streaming` itself (without `.reenter()`), `Streaming` has no children below its exit domain, so its exit and entry sets happen to be empty too. Even then, writing targetless `on(Heartbeat)` is much clearer. It states directly that nothing should exit, and it will not silently start resetting child states if you later split `Streaming` into a compound state.",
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
          text: "In this probe, `Streaming` declares a Boolean field named `absorbing`. Select the guarded rule and toggle `state.absorbing`. When it is `true`, `Streaming` handles the event and lookup stops.",
        },
        {
          _tag: "Paragraph",
          text: "When `state.absorbing` is `false`, Motive skips the disabled rule and continues up to `Connected`. Turn off the fallback there too and send another heartbeat. With no enabled rule on the active path, the send returns `Refused`.",
        },
        {
          _tag: "Paragraph",
          text: "The same rule shows up inside `match`: if you close `on(Heartbeat, ({ match }) => match.when(...).orElse())` with an empty `.orElse()`, that fallback arm is targetless and unconditional. It claims the event as `Handled` and stops ancestor lookup, instead of falling through to a parent state.",
        },
      ],
    },
    {
      id: "what-stays-alive",
      heading: "What stays alive",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A targetless transition exits no states itself. In the bare heartbeat example, `Streaming` stays active, `Connected` keeps its data, and `Keepalive` keeps counting down. No state exit interrupts an Activity or cancels a child state machine.",
        },
        {
          _tag: "Paragraph",
          text: "Actions can still change the lifetime of work. For example, `.restart(Keepalive)` replaces the timer and `.cancel(Keepalive)` cancels it. A targetless `.update(...)` can also remove a key from a collection that supplies a family declared with `.each`. Motive cancels the removed member’s timer or child state machine, or interrupts its Activity, even though the owner stays active.",
        },
        {
          _tag: "Paragraph",
          text: "By the time `on(Job.Done)` or `on(Keepalive.Done)` runs, the kernel has already cleared the completed singular Activity or timer. A bare handler leaves it spent. A finished singular child state machine stays recorded as settled until the parent exits.",
        },
        {
          _tag: "Paragraph",
          text: "In parallel states, a targetless rule and a transition in a sibling region can both win in the same microstep because their exit sets cannot overlap. The sibling can still exit the enclosing `State.Parallel`. If the targetless rule tries to `.update(...)` a state in that departing subtree, Motive reports `UpdateTargetMustRemainActive` and rolls back the entire macrostep.",
        },
        {
          _tag: "Paragraph",
          text: "Motive also checks these rules when you define the state machine.",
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
