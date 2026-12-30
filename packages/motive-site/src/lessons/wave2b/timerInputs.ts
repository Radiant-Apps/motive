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
  deck: "Use `arm()` to capture a delay or UTC cutoff from state. Restart the timer to pick up a later edit.",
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
          text: "Choose **2400 ms**. Compare the current delay with the captured input, then advance to the deadline. Reset and try the same edit with **Restart timer**.",
        },
        captureLab,
        {
          _tag: "Paragraph",
          text: "Switch to **`Timer.absolute`** and advance `+400 ms` before restarting to see how a UTC cutoff stays anchored while a relative delay slides forward from `meta.receivedAt`.",
        },
        {
          _tag: "Paragraph",
          text: "When the state machine enters `Waiting`, Motive runs the input producer and validates the result against the timer schema. It stores the captured input and the deadline computed from the binding in the snapshot. The update below changes only the delay on `Waiting`.",
        },
        delaySource,
        {
          _tag: "Paragraph",
          text: "[Try the delay in the Playground](/playground?example=timer-inputs-02). Send `BeginWaiting` with `1200 ms`, then `ChangeDelay` with `2400 ms`. Check the remaining time before and after `RestartDeadline`.",
        },
        {
          _tag: "Paragraph",
          text: "On `RestartDeadline`, Motive restarts the timer without leaving `Waiting`.",
        },
        {
          _tag: "List",
          items: [
            {
              detail: "It runs the producer again with the current state and step metadata.",
            },
            {
              detail:
                "It validates the input and assigns a fresh timer reference. A late delivery for the retired reference returns **Stale · Superseded** without advancing the sequence number.",
            },
            {
              detail:
                "It calls the binding with the new input and adds the relative delay to the time of this step, `meta.receivedAt`.",
            },
          ],
          ordered: true,
        },
        {
          _tag: "Paragraph",
          text: "**Change + restart** applies the indicated preset and restarts the timer in one step. Chain the two actions in the order you want them to run.",
        },
        chainSource,
        {
          _tag: "Paragraph",
          text: "The update writes the new delay before the restart reads it. `Waiting` stays active, so its entry and exit actions do not run and sibling work continues.",
        },
        {
          _tag: "Paragraph",
          text: "The producer receives `{ state, meta }`. It has no event argument because it can run on initial entry, history restoration or restart. Store the delay on the owning state or read it from an ancestor with a query.",
        },
        {
          _tag: "Paragraph",
          text: "A strict query can read a parallel peer only if that peer has already entered. Motive arms each state before entering the next one. Reading a later peer during initial arming can fail with `StrictReadRequiresActiveState`.",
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
          text: "An inputless timer takes no data from the state. With `arm(IdleDeadline)`, the binding receives `undefined` as its input. It can still vary the delay by instance using `meta.instanceId`.",
        },
        {
          _tag: "Paragraph",
          text: "This binding chooses a fixed delay of 1600 ms for every session.",
        },
        fixedSource,
        {
          _tag: "Paragraph",
          text: "[Try the fixed timeout in the Playground](/playground?example=timer-inputs-01). Send `BeginWaiting` and advance `1600 ms` to reach the deadline.",
        },
        {
          _tag: "Paragraph",
          text: "When the delay or cutoff comes from state, give the timer an input schema and pass a producer to `arm()`. For example, a session can store an idle timeout in milliseconds or a UTC cutoff.",
        },
        typedSource,
        {
          _tag: "Paragraph",
          text: "In `toLayer`, each binding receives `{ input, address, subject, meta, provenance }`. The input has already been decoded. The binding can return a value directly or an infallible Effect that reads services such as tenant configuration. The resulting Layer requires those services and any codec services the input schema needs.",
        },
        {
          _tag: "Paragraph",
          text: "The timer constructor determines how Motive converts the result into an epoch deadline.",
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
              "`Timer.relative`",
              '`Duration.Input` (such as `1600` or `"2 seconds"`) or an infallible Effect.',
              "`meta.receivedAt + Duration.toMillis(when)`.",
              "`DateTime.Utc` throws `RelativeTimerRequiresDuration`. A non-finite deadline or one earlier than `meta.receivedAt` throws `InvalidTimerDeadline`.",
            ],
            [
              "`Timer.absolute`",
              "`DateTime.Utc` or an infallible Effect.",
              "`DateTime.toEpochMillis(when)`. A past instant is immediately due.",
              "`Duration.Input` throws `AbsoluteTimerRequiresUTC`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "In `Simulator.make`, bindings are synchronous. Supply a constant or a pure callback that receives `{ input, address, subject, meta }`. In `toLayer`, always supply a function.",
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
          text: "For a singular timer, Motive captures input and runs the binding at three points.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "On entry.",
              detail:
                "The producer sees any changes made by entry actions. If an entry action cancels or restarts the timer, Motive skips the automatic arm.",
            },
            {
              lead: "On restart.",
              detail:
                "The producer sees earlier updates in the same step. You can restart a running or canceled timer, or restart it in its own completion handler.",
            },
            {
              lead: "On reentry.",
              detail: "Exiting cancels the old timer. Entering again captures fresh input.",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: "Two operations keep the original input and deadline.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "A state update alone.",
              detail: "Changing the owner or an ancestor leaves the armed timer untouched.",
            },
            {
              lead: "Durable crash recovery.",
              detail:
                "The runner resumes from the committed snapshot without calling the binding again. The simulator models this with `run.crash()`.",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: "`Simulator.fromSnapshot()` starts a new simulation. It runs the bindings again with the saved inputs and the new starting clock.",
        },
        {
          _tag: "Paragraph",
          text: "Restarting a member of an `.each` timer family keeps its **original input**. Motive gives the member a new reference and calls the binding again. To change the input, remove the key and add it back.",
        },
        {
          _tag: "Paragraph",
          text: "If the producer throws or its result fails validation, the whole step rolls back. Earlier updates are discarded, the sequence number stays put and the previous timer keeps running. A simulator send returns a failed result. An awaited engine send fails with `StepDefect`.",
        },
      ],
    },
    {
      id: "defaults-and-diagnostics",
      heading: "Defaulted and inputless timer inputs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Can you omit the producer from `arm()`? Check the timer declaration.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "No input schema.",
              detail: "Omit the producer. Even a function that returns an empty object is rejected.",
            },
            {
              lead: "A struct with required fields.",
              detail: "Supply every required field. You can leave out optional and defaulted fields.",
            },
            {
              lead: "A struct with no required fields.",
              detail:
                "You can omit the producer entirely. Motive constructs the input from an empty object and fills in defaults when it arms the timer.",
            },
            {
              lead: "A scalar with a constructor default.",
              detail:
                "A default on `Schema.Int` still requires a number as constructor input. Pass `arm(T, () => 1200)` or wrap the number in a struct with a defaulted field.",
            },
          ],
          ordered: false,
        },
        defaultsSource,
        {
          _tag: "Paragraph",
          text: "Compare **Bare arm** with **Partial override**. Both capture 1200 ms, but the override changes the label. Then try a **Delay of 0 ms** to see the previous deadline survive a rejected restart, or test a binding that returns the wrong kind of value.",
        },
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
              "Pass a producer that supplies the required input, or make every struct field optional or defaulted.",
            ],
            [
              "`InputlessMountCannotTakeProducer`",
              "TypeScript and assembly reject `arm(T, producer)` for a timer declared without `{ input }`.",
              "Remove the producer or declare an input schema on the timer.",
            ],
            [
              "`ExactConstructorInputRequired`",
              "TypeScript reports this when the producer returns an extra key or a field value whose type does not match the timer's input schema.",
              "Return only declared fields matching the input schema's constructor shape.",
            ],
            [
              "`MissingTimerBinding`",
              "TypeScript requires a handler for a mounted timer's definition tag. Registration checks for it too. In `Simulator.make`, a missing binding raises `SimulatorDefect` at arming.",
              "Add a binding under the timer's definition tag in `timers`.",
            ],
            [
              "`RelativeTimerRequiresDuration`",
              "When resolving the deadline, a `Timer.relative` binding returned a `DateTime.Utc` instead of a `Duration.Input`.",
              "Return a duration such as `1200`, or use `Timer.absolute`.",
            ],
            [
              "`AbsoluteTimerRequiresUTC`",
              "When resolving the deadline, a `Timer.absolute` binding returned a `Duration.Input` instead of a `DateTime.Utc`.",
              "Return a UTC instant such as `DateTime.makeUnsafe(1200)`, or use `Timer.relative`.",
            ],
            [
              "`InvalidTimerDeadline`",
              "The computed relative deadline is non-finite or earlier than `meta.receivedAt`.",
              "Validate the delay before conversion. Effect converts numeric `NaN` to zero, so it can yield an immediately due timer.",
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
