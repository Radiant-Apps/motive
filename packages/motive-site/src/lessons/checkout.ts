import type { DocBlock } from "../contracts.js"
import { bench } from "../demos/checkout/Bench.js"
import { proof } from "../demos/checkout/Proof.js"
import { playgroundSummary } from "../playground/PlaygroundExamples.js"
import { defineLesson, excerpt, type PublishedLesson } from "./authoring.js"
import { CheckoutChart } from "./charts/checkout.js"
import { sources } from "./sources/checkout.js"

const program = sources.checkout
const code = (code: string): DocBlock => ({ _tag: "Code", language: "ts", code })

const { lesson } = defineLesson({
  id: "start/crash-course",
  title: "Crash Course",
  examplePrefix: "checkout",
  pageLayout: "reference",
  deck: "Build an order checkout state machine with schema-checked events, a synchronous guard, an Effect payment Activity, structured `Cause` failure routing, and compile-time typestate checks.",
  summary:
    "Trace an order from draft to receipt or card decline, and compare keeping vs. resetting parent state with .reenter().",
  keywords: [
    "Checkout",
    "Order",
    "Draft",
    "payment",
    "guard",
    "completion",
    "receipt",
    "Declined",
    "reentry",
  ],
  symbols: [
    "Rules.of",
    "Query.event",
    "State.done",
    "Activity.make",
    "AuthorizePayment.Error",
    "event.error",
    "event.cause",
    ".reenter()",
    "awaitTerminal",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive", "WorkOutcomeNeedsHandler", "StateCompletionNeedsHandler"],
  beats: [],
  exercises: [],
  opening: [
    "If you already write TypeScript with Effect, the fastest way to see what Motive buys you is to walk one real checkout from draft to receipt or card decline.",
    "Instead of splitting order status booleans, payment cancellation, and retry checks across a store and a few async functions, put the whole lifecycle in one `Order` state machine. `Draft` validates and records the total, `Checkout` runs the payment Effect while `Authorizing` is active, and `Fulfilled` or `Declined` settles the machine with a typed terminal result.",
  ],
  proseSections: [
    {
      id: "checkout-bench",
      heading: "",
      blocks: [
        bench,
        {
          _tag: "Paragraph",
          text: "Start by picking `$0` and clicking **Submit order**. The event decodes cleanly, the guard refuses it, and `seq` stays at `#1`. Now switch to `$42` and submit again. Notice it stops mid-flight in `Order -> Checkout -> Authorizing`, with `AuthorizePayment` armed and waiting on the gateway reply.",
        },
      ],
    },
    {
      id: "beat-1",
      heading: "Declare the command, the modeled error, and the payment Activity",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Before writing any states, declare the contracts at the edges of the state machine: the command callers can send, the modeled failure the payment processor can return, and the Activity that bridges the machine to Effect.",
        },
        code(excerpt(program, "export class SubmitOrder", "const hasPositiveTotal")),
        {
          _tag: "Paragraph",
          text: "Notice what `Activity.make` leaves out: there is no payment client or HTTP call here. `AuthorizePayment` is only a typed declaration of input, success payload, and modeled error. Because the declaration stays separate from its Effect implementation, the exact same `CheckoutChart` runs synchronously in `Simulator`, in memory for local dev, or on a durable Effect Cluster runner in production.",
        },
        {
          _tag: "Paragraph",
          text: 'Keep schema validation and business guards distinct in your head too. `SubmitOrder` uses `Schema.Finite` for `total`. Passing `"forty-two"` or `NaN` fails decoding before any rule runs (`MalformedEvent`). Passing `0` is a valid finite number, so decoding accepts it and hands the decision to a guard.',
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Nest Authorizing inside Checkout so lifetimes match reality",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Read `Order.states` and `Checkout.states`. Every legal state configuration of an order is visible directly from the classes:",
        },
        code(
          excerpt(program, "const rules", "export class Draft") +
            "\n\n" +
            excerpt(program, "export class Checkout", "export class Authorizing"),
        ),
        {
          _tag: "Paragraph",
          text: "`States.make` picks the first child as the initial state. When an `Order` starts, both `Order` and `Draft` are active together, with `Order.total` defaulted to `0` and `Order.restart` defaulted to `false`.",
        },
        {
          _tag: "Paragraph",
          text: "When `Draft` transitions to `Checkout`, Motive enters `Checkout` and enters its first child, `Authorizing`, in the same step. That is why submitting `$42` in the bench above pauses with `Order -> Checkout -> Authorizing` active and `AuthorizePayment` already armed.",
        },
        {
          _tag: "Paragraph",
          text: "Watch what happens when `AuthorizePayment` succeeds. `Authorizing` moves to `Authorized` (`State.Done`). Entering a direct `State.Done` child settles `Checkout` and queues `State.done(Checkout)` inside the same macrostep. `Order` consumes `State.done(Checkout)` immediately and enters `Fulfilled`. Both microsteps commit together as one atomic step `#3`, so no observer ever reads an intermediate snapshot parked in `Authorized`.",
        },
      ],
    },
    {
      id: "beat-3",
      heading: "Guard the command, update Order, and compare .reenter()",
      blocks: [
        { _tag: "Paragraph", text: "Here is `Draft` alongside its `hasPositiveTotal` guard:" },
        code(
          excerpt(program, "const hasPositiveTotal", "const rules") +
            "\n\n" +
            excerpt(program, "export class Draft", "export class Checkout"),
        ),
        { _tag: "Paragraph", text: "Watch the exact execution order when `Draft` receives `SubmitOrder`:" },
        {
          _tag: "List",
          items: [
            {
              detail:
                "**A false guard refuses cleanly.** For `SubmitOrder({ total: 0 })`, `hasPositiveTotal` returns `false`. Motive checks `Order` for an ancestor handler, finds none, and returns `Refused`. Sequence stays at `#1`, `Draft` stays active, and no payment starts.",
            },
            {
              detail:
                "**Updates apply before entry runs.** For `SubmitOrder({ total: 42 })`, `.update(Order, ...)` writes `total: 42` onto `Order` *before* `Checkout` and `Authorizing` enter. When `Authorizing` mounts `AuthorizePayment` and reads `(yield* Order).total`, it captures `{ total: 42 }` instead of the initial default `0`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Now flip the `restart` toggle in the bench above and run `$42` again. Compare the finished snapshot with `restart: false` against `restart: true`:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "With `restart: false`, `Order` takes its second `State.done(Checkout)` rule. A compound state targeting its own descendant (`Fulfilled`) stays active by default, so `Order.total` remains `42` beside `receipt-42`.",
            },
            {
              detail:
                "With `restart: true`, the first rule matches and calls `.reenter()`. Motive exits `Order`, constructs a fresh `Order` from its schema defaults (`total: 0`, `restart: false`), and enters `Fulfilled` with `receipt-42`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep the default internal transition when parent data should survive across child transitions. Add `.reenter()` when you explicitly want a fresh parent lifetime, reset schema defaults, and restarted parent-level work.",
        },
      ],
    },
    {
      id: "beat-4",
      heading: "Bind AuthorizePayment and inspect event.error vs. event.cause",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Authorizing` invokes the payment Activity and handles both declared outcomes:",
        },
        code(excerpt(program, "export class Authorizing", "export const authorize")),
        { _tag: "Paragraph", text: "Register the Effect implementation with `CheckoutChart.toLayer`:" },
        code(excerpt(program, "export const authorize", "export const runCheckout")),
        {
          _tag: "Paragraph",
          text: "In the bench above, submit `$501` and click **Run `authorize(501)`** (or submit `$42` and use the failure-channel buttons directly). Look at the **`event.cause` inspector** in the evidence panel to see what `AuthorizePayment.Error` actually hands your rule:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                '`event.error` is the first modeled `Fail` value (`CardDeclined { reason: "manual review required" }`). That is what `Declined` stores here because `Declined` is a `State.Error` parameterized by `CardDeclined`.',
            },
            {
              detail:
                "`event.cause` is the complete Effect `Cause<CardDeclined>`, with its structured `reasons` array intact. Click **Double decline (`Fail + Fail`)** in the bench and compare both panes: `event.error` still selects the first `CardDeclined`, while `event.cause.reasons` preserves every `Fail` reason. Whenever you want downstream callers to keep the full multi-reason cause rather than collapsing it to one value, forward it unchanged with `on(AuthorizePayment.Error).escalate()`.",
            },
            {
              detail:
                "Reset, submit `$42`, and click **SDK crash (`Die`)**. Notice `AuthorizePayment.Error` does *not* run. Motive checks the full `Cause` before routing (`!Cause.hasDies(exit.cause)`). Any unexpected defect (`Cause.die`) or mixed `Fail + Die` cause routes to `AuthorizePayment.Defect`, never `AuthorizePayment.Error`. Because `CheckoutChart` declares no `Defect` listener, the machine settles as `Escalated` (and parks for operator recovery on durable engines) instead of misreporting a broken gateway client as a card decline.",
            },
          ],
        },
      ],
    },
    {
      id: "beat-5",
      heading: "Start the instance, check the send result, and await termination",
      blocks: [
        { _tag: "Paragraph", text: "Driving the state machine from application code is plain Effect:" },
        code(excerpt(program, "export const runCheckout")),
        {
          _tag: "Paragraph",
          text: 'Do not skip the `if (sent._tag === "Handled")` branch. When `total` is `0`, `send.SubmitOrder` returns `{ _tag: "Refused", outcome: "Refused" }` and the instance remains `Running` in `Draft`. Calling `checkout.awaitTerminal` after a refused send would block forever because nothing is going to settle an order still sitting in `Draft`.',
        },
        {
          _tag: "Paragraph",
          text: 'When `sent._tag === "Handled"`, `awaitTerminal` waits until the root settles and returns the terminal snapshot:',
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                '`Done` with `terminal.value` (`{ receiptId: "receipt-42" }`) when `Fulfilled` settles `Order`.',
            },
            {
              detail:
                "`Error` with `terminal.cause` (wrapping `CardDeclined`) when `Declined` settles `Order`.",
            },
          ],
        },
        { _tag: "Code", language: "ts", filename: "checkout.ts", code: program, foldLabel: "Full program" },
        { _tag: "Paragraph", text: "[Open in Playground](/playground?example=checkout-05)" },
      ],
    },
    {
      id: "three-outcomes",
      heading: "Checkout outcomes at a glance",
      blocks: [
        {
          _tag: "Table",
          headers: [
            "Input & gateway reply",
            "`send.SubmitOrder`",
            "Terminal status",
            "What the snapshot keeps",
          ],
          rows: [
            [
              "`$0`",
              "`Refused`",
              "`Running` (`seq #1`)",
              "`Draft` stays active, `Order.total` stays `0`, no Activity arms",
            ],
            [
              "`$42` or `$500` (`restart: false`)",
              "`Handled`",
              "`Done` (`seq #3`)",
              "`Fulfilled.value` holds `receipt-42` or `receipt-500`; `Order.total` stays `42` or `500`",
            ],
            [
              "`$42` (`restart: true`)",
              "`Handled`",
              "`Done` (`seq #3`)",
              "`Fulfilled.value` holds `receipt-42`; `.reenter()` resets `Order.total` to `0`",
            ],
            [
              "`$501` (modeled `CardDeclined`)",
              "`Handled`",
              "`Error` (`seq #3`)",
              '`Declined.error` and `snapshot.cause` keep `CardDeclined { reason: "manual review required" }`',
            ],
            [
              "Positive total + `Cause.die`",
              "`Handled`",
              "`Escalated` (`seq #3`)",
              "`AuthorizePayment.Error` is bypassed; `snapshot.cause` keeps the `Die` defect",
            ],
          ],
        },
      ],
    },
    {
      id: "checkout-contract",
      heading: "What TypeScript catches before the checkout runs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Up to here everything ran in the simulator, which raises the obvious question for an Effect engineer: what does Motive actually enforce at compile time that a hand-rolled discriminated union would miss? Try breaking the exact `CheckoutChart` you just drove.",
        },
        proof,
      ],
    },
  ],
})
// Saved links still open the complete checkout from each original lesson step.
export const checkout: PublishedLesson = {
  lesson,
  examples: [
    "Define the event, error, and activity schemas",
    "Trace initial entry",
    "Guard, update, and re-entry",
    "Bind the payment Activity",
    "Await the terminal outcome",
  ].map((title, index) => {
    const example = {
      id: "checkout-0" + (index + 1),
      lessonId: lesson.id,
      filename: "checkout.ts",
      title: lesson.title + " · " + title,
      summary: lesson.summary,
      mode: "browser" as const,
      chart: CheckoutChart,
      sourceCode: program,
    }
    return { ...example, summary: playgroundSummary(example) }
  }),
}
