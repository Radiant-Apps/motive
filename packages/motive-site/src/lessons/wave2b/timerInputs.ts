import { captureLab, contractLab } from "../../demos/timerInputs/labs.js"
import {
  chainSource,
  defaultsSource,
  delaySource,
  fixedSource,
  typedSource,
} from "../../demos/timerInputs/programs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as fixed from "./charts/timerInputs01.js"
import * as policy from "./charts/timerInputs02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "time/timer-inputs",
  title: "Timer inputs",
  pageLayout: "reference",
  examplePrefix: "timer-inputs",
  deck: "Pass typed state data into `arm()` with `Timer.relative` or `Timer.absolute`, see why later state edits leave an armed deadline untouched, and use `.restart()` to re-capture current state in place.",
  summary:
    "Pass a dynamic delay into arm(), update Waiting.milliseconds while armed, and see why .restart() is needed to re-capture it.",
  keywords: [
    "IdleDeadline",
    "milliseconds",
    "ChangeDelay",
    "Waiting",
    "capture",
    "duration",
    "cutoffAt",
    "ChangeCutoff",
    "RestartDeadline",
    "Schema.withConstructorDefault",
  ],
  symbols: ["Timer.relative", "Timer.absolute", "arm", ".update", ".restart"],
  diagnostics: [
    "MountNeedsInput",
    "InputlessMountCannotTakeProducer",
    "ExactConstructorInputRequired",
    "MissingTimerBinding",
    "RelativeTimerRequiresDuration",
    "AbsoluteTimerRequiresUTC",
    "InvalidTimerDeadline",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "capture-and-restart",
      heading: "Updating state does not shift an armed timer",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The session starts in `Waiting` with a `1200 ms` delay. Change it to `2400 ms` and watch **Current state** pull away from **Captured timer input**. Try advancing to the deadline, then reset and try **Restart timer** first.",
        },
        captureLab,
        {
          _tag: "Paragraph",
          text: "Switch to **`Timer.absolute`** and advance `+400 ms` before restarting to see how a UTC cutoff stays anchored while a relative delay slides forward from `meta.receivedAt`.",
        },
        {
          _tag: "Paragraph",
          text: "**Patching the state field that `arm()` read does not change the timer that is already running.**",
        },
        {
          _tag: "Paragraph",
          text: "When `Waiting` enters, Motive runs the `arm` producer once, validates the input against the timer's schema, freezes that input onto the timer row, calls the timer binding, and commits the resulting epoch deadline into the snapshot. Later, if `ChangeDelay` calls `.update(Waiting, ...)`, `Waiting.milliseconds` changes right away, but the armed timer row keeps both its original captured input and its original committed deadline.",
        },
        {
          _tag: "Paragraph",
          text: "Look at the rule table behind that lab.",
        },
        delaySource,
        {
          _tag: "Paragraph",
          text: "[Try the delay in the Playground](/playground?example=timer-inputs-02). Send `BeginWaiting` with `1200 ms`, then `ChangeDelay` with `2400 ms`. Check the remaining time before and after `RestartDeadline`.",
        },
        {
          _tag: "Paragraph",
          text: "When `RestartDeadline` fires `.restart(IdleDeadline)`, Motive does the whole arming sequence again in place without leaving `Waiting`.",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "It re-evaluates the `arm` producer against the current state and current step `meta`.",
            },
            {
              detail:
                "It validates the new input against `IdleDeadline`'s schema and mints a fresh occurrence `ref` (retiring the old generation so any late wake for the previous deadline lands as `Stale · Superseded` without incrementing `seq`).",
            },
            {
              detail:
                "Before commit, the engine calls the `IdleDeadline` binding with the newly captured input and stamps the new committed deadline from the current step's `meta.receivedAt`.",
            },
          ],
          ordered: true,
        },
        {
          _tag: "Paragraph",
          text: "Because actions in a rule chain run in written order, you do not need two separate events when a state edit should take effect immediately. Chain `.update(...)` and `.restart(...)` on the same edge.",
        },
        chainSource,
        {
          _tag: "Paragraph",
          text: "`.update(Waiting, ...)` writes the new `milliseconds` first, and `.restart(IdleDeadline)` reads that freshly patched state in the same atomic commit. `Waiting` stays active, `entry()` and `exit()` do not run, and sibling work on `Waiting` is untouched.",
        },
        {
          _tag: "Paragraph",
          text: "Notice also that the `arm` producer does not take `event`. It receives `{ state, meta }` (or you can pass a `Query.gen(...)` / `Query.fn(...)` directly when the input reads an ancestor or mandatory parallel peer). There is no `event` because the exact same producer has to run on initial birth, on transitions from any incoming event, on history restoration, and on `.restart()` later. Storing the delay or cutoff on `Waiting` (or an enclosing ancestor) keeps that input available at every one of those moments.",
        },
      ],
      headingAlias: "beat-2",
    },
    {
      id: "typed-timer-inputs",
      heading: "Inputless bindings vs. typed timer inputs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Sometimes every visit to `Waiting` uses the same fixed timeout, and an inputless timer is all you need. More often, the deadline depends on the instance, which might supply an idle session timeout from the user's tier, a retry delay computed from the last attempt, or an exact UTC cutoff stored on the state.",
        },
        {
          _tag: "Paragraph",
          text: "In Motive, you pass that data by giving the timer an Effect `Schema` for its `input`, then handing `arm()` a producer that reads active state.",
        },
        {
          _tag: "Paragraph",
          text: 'If you declare `Timer.relative("IdleDeadline")` with no `input` option, the state machine never passes per-instance data to the timer. You write bare `arm(IdleDeadline)`, and the binding you register in `toLayer` (or `Simulator.make`) supplies a fixed duration for every instance.',
        },
        fixedSource,
        {
          _tag: "Paragraph",
          text: "[Try the fixed timeout in the Playground](/playground?example=timer-inputs-01). Send `BeginWaiting` and advance `1600 ms` to reach the deadline.",
        },
        {
          _tag: "Paragraph",
          text: "That works fine when the duration belongs solely to host configuration. The moment the duration or deadline depends on the state machine's own data, add `{ input }` to `Timer.relative` or `Timer.absolute`.",
        },
        typedSource,
        {
          _tag: "Paragraph",
          text: "The binding keeps runtime wiring separate from state machine logic. In `toLayer`, a timer binding receives `{ input, address, subject, meta, provenance }` where `input` is already decoded to the schema's `Type`. It can return a value directly or an infallible `Effect.Effect<..., never, R>` that reads Effect services (for example a tenant configuration service or a floor/cap policy) without leaking those services into the state machine declaration. Any services the binding reads, plus any codec services on the `input` schema, show up automatically on the Layer returned by `toLayer`.",
        },
        {
          _tag: "Paragraph",
          text: "The difference between the two timer constructors is how the engine turns that binding's return value into a committed epoch deadline.",
        },
        {
          _tag: "Table",
          headers: [
            "Constructor",
            "What the binding returns",
            "How Motive computes the deadline",
            "Wrong return value",
          ],
          rows: [
            [
              "`Timer.relative(name, { input? })`",
              '`Duration.Input` (millis, `Duration.seconds(...)`, `"2 seconds"`) or infallible `Effect`',
              "`meta.receivedAt + Duration.toMillis(when)` (must be finite and `>= meta.receivedAt`)",
              "`DateTime.Utc` throws `RelativeTimerRequiresDuration`. Negative or non-finite durations throw `InvalidTimerDeadline`.",
            ],
            [
              "`Timer.absolute(name, { input? })`",
              "`DateTime.Utc` or infallible `Effect`",
              "`DateTime.toEpochMillis(when)` directly (a past UTC instant is accepted and becomes immediately due)",
              "`Duration.Input` throws `AbsoluteTimerRequiresUTC`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "In `Simulator.make(SessionChart, { timers: { ... } })`, bindings are synchronous. Pass either a constant (`1600` or a `DateTime.Utc`) or a pure callback that receives `{ input, address, subject, meta }`. In `toLayer`, bindings are always functions (returning a value or an infallible `Effect`).",
        },
      ],
      headingAlias: "beat-1",
    },
    {
      id: "capture",
      heading: "When timer input is evaluated",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Putting the lifecycle together, a singular timer's `arm` producer and binding run only at specific points.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "On state entry, right after `entry()` actions.",
              detail:
                "Within a microstep, Motive installs the state's data, spawns children and opens `.each` families, runs `entry()` actions, and then arms singular timers. If an `entry().update(...)` computes or normalizes a field on `Waiting`, `arm(IdleDeadline, ...)` sees the post-`entry()` value. (If `entry()` itself calls `.cancel(IdleDeadline)` or `.restart(IdleDeadline)`, Motive honors that action instead of arming a second time.)",
            },
            {
              lead: "On `.restart(Timer)`.",
              detail:
                "Motive re-runs the `arm` producer against current state (including any earlier `.update(...)` in the same chain), calls the binding, and commits a new `ref` and deadline. This works while the timer is still running, after `.cancel(Timer)`, and even inside `on(Timer.Done).restart(Timer)` after it has fired.",
            },
            {
              lead: "On `.reenter()`.",
              detail:
                "Exiting `Waiting` cancels the old timer. Entering `Waiting` again arms a fresh one with newly captured input.",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: "Just as important is when the producer and binding do **not** run.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Never on `.update(...)` alone.",
              detail:
                "Patching `Waiting` or an ancestor leaves the armed timer's captured input and committed deadline alone.",
            },
            {
              lead: "Never on durable crash recovery.",
              detail:
                "Once a step commits, the snapshot holds both the captured input and the resolved epoch deadline. Recovering a crashed runner (or calling `run.crash()` in the simulator) resumes waiting for that original committed deadline without re-running the binding from the recovery clock. `Simulator.fromSnapshot(...)` starts a fresh virtual simulation from `startAt` and re-evaluates timer bindings against the saved inputs.",
            },
            {
              lead: "One nuance with `.each` timer families.",
              detail:
                "`.restart(Timer)` on a singular timer re-evaluates the `arm` producer against current state. On an open `.each` timer family, `.restart(Family, selector)` keeps that member's **originally captured input** and only mints a fresh `ref` and re-calls the binding from the current clock. If a keyed family member needs a different input, remove its key and re-add it (or include the deadline version in the key itself).",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: "If a timer input producer throws or returns a value that fails the input schema (for instance, `0` when the schema checks `Schema.isGreaterThan(0)`), the whole macrostep rolls back. Earlier `.update(...)` patches in that step are discarded, the prior snapshot and `seq` stand, and the previous timer keeps running. In `Simulator`, `send(...)` returns `Result.fail(...)`. In `StatechartEngine`, an awaited send fails with `StepDefect`.",
        },
      ],
    },
    {
      id: "defaults-and-diagnostics",
      heading: "Defaulted fields, inputless timers, and diagnostics",
      blocks: [
        {
          _tag: "Paragraph",
          text: "How `arm()` handles the second argument depends on the shape of the timer's `input` schema.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "No `input` option on the timer.",
              detail:
                "Omit the producer (`arm(IdleDeadline)`). Passing any producer, even `() => ({})` or `() => undefined`, fails both TypeScript and state machine assembly with `InputlessMountCannotTakeProducer`.",
            },
            {
              lead: "`Schema.Struct` with required fields.",
              detail:
                "Pass a producer returning every required field. Omitting the producer fails TypeScript with `MountNeedsInput`. Excess keys or wrong field types fail TypeScript with `ExactConstructorInputRequired`.",
            },
            {
              lead: "`Schema.Struct` where every field has a constructor default or is optional.",
              detail:
                "You can omit defaulted fields inside a producer (`arm(IdleDeadline, () => ({}))` or overriding only the fields you care about), and on a `Schema.Struct` where **all** fields are defaulted or optional, bare `arm(IdleDeadline)` also compiles and runs cleanly. Motive passes `{}` into the struct's constructor so every `Schema.withConstructorDefault(...)` fills in at arming time.",
            },
            {
              lead: "Non-struct scalar schema with a constructor default.",
              detail:
                "If you declare `input: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1200)))` directly without wrapping it in a `Schema.Struct`, TypeScript checks whether `{}` fits the constructor input. Since `{}` is not `number | undefined`, bare `arm(T)` fails with `MountNeedsInput`. Either wrap the field in `Schema.Struct(...)` or pass an explicit producer such as `arm(T, () => undefined)`.",
            },
          ],
          ordered: false,
        },
        defaultsSource,
        contractLab,
        {
          _tag: "Subheading",
          text: "Diagnostics reference",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "When it triggers", "How to fix"],
          rows: [
            [
              "`MountNeedsInput`",
              "TypeScript reports this when `arm(T)` omits its producer on a timer whose input schema has required fields (or a non-struct defaulted scalar).",
              "Pass a producer `arm(T, ({ state }) => ...)` or `Query.gen(...)`, or give every field in a `Schema.Struct` a default.",
            ],
            [
              "`InputlessMountCannotTakeProducer`",
              "TypeScript and assembly reject `arm(T, producer)` for a timer declared without `{ input }`.",
              "Remove the producer argument, or declare `{ input: ... }` on `Timer.relative` / `Timer.absolute`.",
            ],
            [
              "`ExactConstructorInputRequired`",
              "TypeScript reports this when the producer returns an extra key or a field value whose type does not match the timer's input schema.",
              "Return only declared fields matching the input schema's constructor shape.",
            ],
            [
              "`MissingTimerBinding`",
              "TypeScript requires a handler for a mounted timer's definition tag. Registration checks for it too. In `Simulator.make`, a missing binding raises `SimulatorDefect` at arming.",
              "Add the timer's definition tag under `timers: { [tag]: ... }`.",
            ],
            [
              "`RelativeTimerRequiresDuration`",
              "When resolving the deadline, a `Timer.relative` binding returned a `DateTime.Utc` instead of a `Duration.Input`.",
              "Return a `Duration.Input` (such as `Duration.millis(...)` or a number), or declare the timer with `Timer.absolute`.",
            ],
            [
              "`AbsoluteTimerRequiresUTC`",
              "When resolving the deadline, a `Timer.absolute` binding returned a `Duration.Input` instead of a `DateTime.Utc`.",
              "Return a `DateTime.Utc` (for example `DateTime.makeUnsafe(...)`), or declare the timer with `Timer.relative`.",
            ],
            [
              "`InvalidTimerDeadline`",
              "When resolving the deadline, a `Timer.relative` binding returned a negative or non-finite duration.",
              "Clamp or validate relative durations so `Duration.toMillis(when)` is finite and `>= 0`.",
            ],
          ],
        },
      ],
    },
  ],
})
export const timerInputs: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "timer-inputs-01",
      lessonId: lesson.id,
      title: "Timer inputs · Fixed duration from the binding",
      filename: "timer-inputs.ts",
      mode: "browser",
      chart: fixed.SessionChart,
      sourceCode: sources.timerInputs01,
      summary: "Send BeginWaiting and advance 1600 ms to reach the deadline.",
    },
    {
      id: "timer-inputs-02",
      lessonId: lesson.id,
      title: "Timer inputs · Updating state does not rearm an existing timer",
      filename: "timer-inputs.ts",
      mode: "browser",
      chart: policy.SessionChart,
      sourceCode: sources.timerInputs02,
      summary:
        "Send BeginWaiting with 1200 ms, then ChangeDelay with 2400 ms. Check the remaining time before and after RestartDeadline.",
    },
  ],
}
