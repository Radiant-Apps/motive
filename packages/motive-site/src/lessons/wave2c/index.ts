import type { LessonBeatSnapshot, LessonDefinition } from "../../contracts.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import { children } from "./children.js"
import { ports } from "./ports.js"
import { supervision } from "./supervision.js"
import { multiplicity } from "./multiplicity.js"
import { sources } from "./sources.js"

const labs = { ...children, ...ports, ...supervision, ...multiplicity }
type Step = {
  readonly program: keyof typeof sources
  readonly title: string
  readonly body: string
  readonly focus: readonly string[]
  readonly prompt: string
  readonly expected: string
  readonly check: (s: LessonBeatSnapshot) => boolean
}
type Page = Pick<
  LessonDefinition,
  "id" | "title" | "summary" | "deck" | "keywords" | "symbols" | "diagnostics" | "proseSections"
> & { readonly steps: readonly Step[] }
function page({ steps, ...meta }: Page) {
  return defineLesson({
    ...meta,
    examplePrefix: meta.id.split("/")[1]!,
    beats: steps.map(({ program, title, body, focus }) => ({
      ...labs[program],
      title,
      body,
      focus,
      source: sources[program],
    })),
    exercises: steps.map(({ prompt, expected, check }, index) => ({
      beatId: "beat-" + (index + 1),
      prompt,
      expected,
      check,
    })),
  })
}
function shows(fields: Readonly<Record<string, string>>) {
  return (s: LessonBeatSnapshot) =>
    Object.entries(fields).every(([key, value]) => valueOf(s, key) === value)
}

export const wave2cLessons: readonly PublishedLesson[] = [
  page({
    id: "child-charts/child-charts-and-spawn",
    title: "Child charts and spawn",
    deck: "Spawn an independent child state machine with spawn() when a subprocess needs its own states, history, and inspectable lifecycle.",
    summary:
      "Compare an Activity with a spawned IdentityCheck child chart and follow its sequence numbers through completion.",
    keywords: ["Onboarding", "ownership", "Verification", "terminal child"],
    symbols: ["invoke", "spawn", ".as", "Verification.Done"],
    diagnostics: ["WorkOutcomeNeedsHandler"],
    steps: [
      {
        program: "spawn01",
        title: "Single Activity baseline",
        body: "`CheckRecord` returns a string. Resolve it to enter `Approved`. The parent sees only the running Activity and its final result; any internal steps inside the handler remain opaque.",
        focus: ["invoke(CheckRecord)", "on(CheckRecord.Done"],
        prompt: "Approve the applicant by resolving `CheckRecord`.",
        expected: "`Approved` is active with `0` Activities and `0` child charts.",
        check: shows({ State: "Approved", Activities: "0", "Child charts": "0" }),
      },
      {
        program: "spawn02",
        title: "Spawn a child chart and settle in place",
        body: "`spawn(Verification)` starts a separate `IdentityCheck` instance. Verify the record and compare the parent and child sequence numbers, then deliver the result: the targetless `Verification.Done` handler keeps `Verifying` active with the settled child still visible.",
        focus: ["spawn(Verification)", "IdentityCheckChart.as", "on(Verification.Done)"],
        prompt: "Verify the record and deliver `Verification.Done` without leaving `Verifying`.",
        expected: "`Verifying` stays active, `Parent slot` is `Settled`, and `Child state` is `Verified`.",
        check: shows({ State: "Verifying", "Parent slot": "Settled", "Child state": "Verified" }),
      },
      {
        program: "spawn03",
        title: "Transition out of Verifying on completion",
        body: "Giving `Verification.Done` a target moves `Onboarding` to `Approved` and unmounts the child slot, while retaining the child's final frame for inspection.",
        focus: ["on(Verification.Done, Approved)"],
        prompt: "Complete `Verification` so `Onboarding` transitions to `Approved`.",
        expected: "`Approved` is active and `Parent slot` is `Retired`.",
        check: shows({ State: "Approved", "Parent slot": "Retired" }),
      },
    ],
    proseSections: [
      {
        id: "ownership",
        heading: "Registration and child lifetime",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Register both charts with the engine, then start only `Onboarding`. `Verifying` scopes the lifetime of the `Verification` child slot, and each spawn gets its own instance ID.",
          },
          {
            _tag: "Paragraph",
            text: "Any child that can reach `State.Done` requires unconditional `Done` handling. A targetless handler marks the slot settled in place; exiting the mounting state removes the slot and cancels the child if still running.",
          },
        ],
      },
    ],
  }),
  page({
    id: "child-charts/child-inputs-and-lifecycle",
    title: "Child inputs and lifecycle",
    deck: "Child charts capture their startup input once at spawn time and isolate later parent edits until replaced.",
    summary:
      "Inspect the input captured by ExportWorker, edit the parent mid-upload, then cancel and replace the worker to see stale delivery rejection.",
    keywords: ["ExportJob", "birth", "input", "cancel", "revision", "stale"],
    symbols: ["spawn", "init", "ExportWorker", "childOption"],
    diagnostics: ["ChildArmingDefect"],
    steps: [
      {
        program: "inputs01",
        title: "Startup input is a snapshot",
        body: "Start the export. The parent builds `ExportInput` once, and the child seeds `Uploading` in `init` with that revision. Edit the parent afterward: only `Parent revision` advances to `2`, while the child keeps uploading revision `1`.",
        focus: ["spawn(ExportWorker", "init:", "invoke(UploadDocument"],
        prompt: "Start revision 1 and edit the parent once.",
        expected: "`Parent revision` is `2` while the child and Activity remain on revision `1`.",
        check: shows({
          "Parent revision": "2",
          "Birth revision": "1",
          "Uploading revision": "1",
          "Activity revision": "1",
        }),
      },
      {
        program: "inputs02",
        title: "Cancel, replace, and fence stale results",
        body: "Cancel the export to leave `Exporting` and stop the first worker, then start revision `2`. Delivering the late result from worker 1 returns `Stale` while revision `2` keeps uploading.",
        focus: ["on(CancelExport, Draft)", "Schema.isGreaterThan(0)"],
        prompt: "Deliver revision 1's result after revision 2 starts.",
        expected: "`Result` is `Stale` and revision `2` stays active in `Exporting`.",
        check: shows({ Result: "Stale", "Activity revision": "2", State: "Exporting" }),
      },
    ],
    proseSections: [
      {
        id: "input-boundaries",
        heading: "Command validation vs. child input validation",
        blocks: [
          {
            _tag: "Table",
            headers: ["Input tried in Draft", "Validation step", "Outcome"],
            rows: [
              [
                "Empty document ID",
                "`BeginExport` requires a non-empty ID.",
                "`SchemaError` here, because this demo decodes the command itself. A chart client fails with `MalformedEvent`.",
              ],
              [
                "Revision zero",
                "`BeginExport` accepts integers, but `ExportInput` requires a positive integer.",
                "`ChildArmingDefect` when mounting the child.",
              ],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Neither invalid attempt commits: a schema error on an incoming command fails at admission, while invalid child input fails during mount. Inside the child, `init` receives the decoded `input` and `instanceId` and seeds a fixed tuple of initial states without duplicates.",
          },
          {
            _tag: "Paragraph",
            text: "Once mounted, call `parent.child(ExportWorker)` (or `childOption` if the mounting state may have exited) to read, observe, or send events to the child without root-only `start` or `interrupt` methods.",
          },
        ],
      },
    ],
  }),
  page({
    id: "child-charts/child-done",
    title: "Child.Done",
    deck: "Child completion and parent delivery happen in separate commits; copy any fields you need out of Child.Done into parent state.",
    summary:
      "Inspect a terminal RenderJob before its result reaches Publication, then copy the PDF metadata onto Published.",
    keywords: ["Rendered", "delivery", "output", "Published"],
    symbols: ["State.Done", "Renderer.Done", "event.value"],
    diagnostics: ["WorkOutcomeNeedsHandler"],
    steps: [
      {
        program: "done01",
        title: "Terminal child before parent delivery",
        body: "Finish rendering and pause before delivery. `RenderJob` is already in `Rendered`, while `Publication` still shows a running slot until you release `Renderer.Done` to settle it in place.",
        focus: ["on(Renderer.Done)", "on(RenderEdition.Done"],
        prompt: "Deliver `Renderer.Done` while staying in `Preparing`.",
        expected: "`Delivery` is `Committed`, `Parent slot` is `Settled`, and `Preparing` stays active.",
        check: shows({ State: "Preparing", Delivery: "Committed", "Parent slot": "Settled" }),
      },
      {
        program: "done02",
        title: "Copy event.value into Published",
        body: "The `Renderer.Done` transition reads `event.value` to populate `Published` with the filename and page count as `Preparing` exits and unmounts `Renderer`.",
        focus: ["on(Renderer.Done, Published", "RenderResult.fields"],
        prompt: "Deliver the PDF so `Published` stores the file name and page count.",
        expected: "`Published` shows `guide.pdf · 12 pages` and `Parent slot` is `Retired`.",
        check: shows({ Published: "guide.pdf · 12 pages", "Parent slot": "Retired" }),
      },
    ],
    proseSections: [
      {
        id: "two-commits",
        heading: "Separate commits for child and parent",
        blocks: [
          {
            _tag: "Paragraph",
            text: "`RenderEdition` completes inside `RenderJob`, and entering `State.Done` commits the child's output. Delivering that output triggers `Renderer.Done` in a separate parent commit, keeping child completion and parent handling independently inspectable.",
          },
          {
            _tag: "Paragraph",
            text: "A child with output type `never` has no `.Done` event. For an output-bearing child, copy any data that must outlive the mounting state onto the parent state entered by `.Done`.",
          },
        ],
      },
    ],
  }),
  page({
    id: "child-charts/child-error",
    title: "Child.Error",
    deck: "Enter State.Error to return a single typed child error, or call .escalate() to forward a multi-reason Cause intact.",
    summary:
      "Compare translating two Activity failures into one State.Error against forwarding the original Cause with .escalate().",
    keywords: ["Publication", "MissingAsset", "translation", "Cause"],
    symbols: ["State.Error", "Renderer.Error", "Schema.Cause", "Statechart.BoundaryFailure", ".escalate"],
    diagnostics: ["EscalationRequiresCause"],
    steps: [
      {
        program: "error01",
        title: "Collapse multiple failures into State.Error",
        body: "Reject `RenderEdition` with two `Fail` reasons. The transition copies `event.error` into `RenderFailed` (`State.Error`), so delivering `Renderer.Error` to the parent carries a single failure reason.",
        focus: ["on(RenderEdition.Error, RenderFailed", "on(Renderer.Error)"],
        prompt: "Translate the two Activity failures and deliver `Renderer.Error`.",
        expected: "`Activity reasons` is `2`, `Boundary reasons` is `1`, and `Parent slot` is `Settled`.",
        check: shows({ "Activity reasons": "2", "Boundary reasons": "1", "Parent slot": "Settled" }),
      },
      {
        program: "error02",
        title: "Forward all reasons with .escalate()",
        body: "Run the translation path to see `NeedsRevision` with one reason, then reset and click escalate instead. Both report `cover.svg`, while `.escalate()` keeps both missing assets in `event.cause`.",
        focus: ["on(Renderer.Error, NeedsRevision", ".escalate()", "Schema.Cause"],
        prompt: "Escalate both missing-asset failures into `NeedsRevision`.",
        expected: "`Saved error` is `cover.svg` and `Saved reasons` is `2`.",
        check: shows({ "Saved error": "cover.svg", "Saved reasons": "2" }),
      },
    ],
    proseSections: [
      {
        id: "boundary-failure",
        heading: "What survives across the child error channel",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Entering `State.Error` builds a terminal `Exit.fail` from a single error value. Saving `event.cause` in the parent records whatever the child delivered; it cannot recover secondary reasons the child already dropped.",
          },
          {
            _tag: "Paragraph",
            text: "Calling `.escalate()` forwards the incoming `Cause` directly without collapsing it. `Statechart.BoundaryFailure<typeof RenderJob>` covers both terminal `State.Error` values and explicitly escalated modeled errors, while defects follow `.Defect`.",
          },
        ],
      },
    ],
  }),
  page({
    id: "child-charts/child-mail-and-send",
    title: "Child mail and .send()",
    deck: "Send typed commands from a parent transition to a mounted child with .send() and fence stale deliveries on replacement.",
    summary:
      "Compare handling a parent command alone, sending a typed Render command to a child, and replacing the child before stale mail arrives.",
    keywords: ["ExportDocument", "recipient", "envelope", "retired"],
    symbols: [".send", "Renderer.events.Render", "Renderer.Done"],
    diagnostics: ["ChildSendTargetMustExist", "SendTargetMustBeRunning", "ChildSendNeedsDestination"],
    steps: [
      {
        program: "mail01",
        title: "Parent commands stay local by default",
        body: "`ExportDocument` belongs to the parent chart. Handling it increments the parent sequence while leaving the child in `Waiting` at sequence `1` until a transition explicitly calls `.send()`.",
        focus: ["on(ExportDocument)"],
        prompt: "Send `ExportDocument` without forwarding mail to the child.",
        expected: "`Mail` is `Parent only`, `Child state` is `Waiting`, and `Child sequence` is `1`.",
        check: shows({ Mail: "Parent only", "Child state": "Waiting", "Child sequence": "1" }),
      },
      {
        program: "mail02",
        title: "Send a typed command to the child",
        body: "`.send(Renderer.events.Render, ...)` validates the payload against the child's event schema and queues an addressed message. Deliver it to move the child into `Rendering`.",
        focus: [".send(Renderer.events.Render", "on(Render, Rendering"],
        prompt: "Deliver the queued `Render` command to the child.",
        expected: "`Child state` is `Rendering`, `State` is `Exporting`, and `Mail` is `Handled`.",
        check: shows({ "Child state": "Rendering", State: "Exporting", Mail: "Handled" }),
      },
      {
        program: "mail03",
        title: "Fence stale mail after child replacement",
        body: "Replace the renderer while a `Render` command is pending and deliver the old message: the replacement ignores it because the recipient ref changed. Export again and finish rendering to reach `Ready`.",
        focus: ["on(Renderer.Done, Ready)", "on(Replace, Exporting)"],
        prompt: "Complete a render and return `Renderer.Done` to enter `Ready`.",
        expected: "`State` is `Ready` and `Parent slot` is `Retired`.",
        check: shows({ State: "Ready", "Parent slot": "Retired" }),
      },
    ],
    proseSections: [
      {
        id: "address",
        heading: "Child .send() diagnostics",
        blocks: [
          {
            _tag: "Table",
            headers: ["Diagnostic", "Cause"],
            rows: [
              [
                "ChildSendTargetMustExist",
                "The addressed child slot or family key is not mounted when `.send()` runs.",
              ],
              ["SendTargetMustBeRunning", "The slot still holds a settled child that cannot accept mail."],
              [
                "ChildSendNeedsDestination",
                "A family `.send()` omitted the target key; use `Send.to(key, payload)`.",
              ],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Those checks run when constructing the send. Messages that arrive after the target child was replaced are fenced by recipient ref and rejected as stale.",
          },
        ],
      },
    ],
  }),
  page({
    id: "child-charts/child-emissions",
    title: "Child emissions",
    deck: "Subscribe to a child's .emit() events from the parent in strict sequence order using child.emits.<Event>.",
    summary:
      "Distinguish external emit observers from parent subscriptions and see how Motive enforces ordered, duplicate-free delivery with childThrough.",
    keywords: ["RenderProgress", "external observer", "duplicate", "gap", "retry"],
    symbols: [".emit", "Renderer.emits.RenderProgress", "childThrough"],
    diagnostics: [],
    steps: [
      {
        program: "emissions01",
        title: "External observers vs. parent subscriptions",
        body: "Emit `40%` progress from the renderer. The external `emits` observer receives it, while `Parent progress` stays `0%` because the parent has not subscribed to `Renderer.emits.RenderProgress`.",
        focus: [".emit(RenderProgress", "spawn(Renderer)"],
        prompt: "Emit `40%` progress from the child without changing the parent.",
        expected: "`External observer` is `40%` and `Parent progress` stays `0%`.",
        check: shows({ "External observer": "40%", "Parent progress": "0%" }),
      },
      {
        program: "emissions02",
        title: "Ordered delivery and gap/duplicate handling",
        body: "Emit twice, then try delivering `#2` first (rejected as a gap) and `#1` twice (second ignored as a duplicate). Deliver `#2` in order to advance `childThrough` to `2`. Retrying resets the cursor to `0` for attempt 2.",
        focus: ["on(Renderer.emits.RenderProgress)", "on(Restart"],
        prompt: "Deliver both progress emissions to the parent in sequence.",
        expected: "`Parent progress` is `80%` and `childThrough` is `2`.",
        check: shows({ "Parent progress": "80%", childThrough: "2" }),
      },
    ],
    proseSections: [
      {
        id: "cursor",
        heading: "How parent emission cursors work",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A parent subscribes to a specific child occurrence (`Renderer.emits.RenderProgress`) and reads payload fields directly (`event.percent`). For a family created with `.each` or `.batch`, read the sender from `event.payload.key` and its progress from `event.payload.event.percent`. External `emits` handlers can observe the same child emissions independently.",
          },
          {
            _tag: "Table",
            headers: ["Incoming sequence number", "Parent handling"],
            rows: [
              ["Already consumed", "Ignored as duplicate; no commit."],
              ["Ahead of next expected", "Rejected as gap until earlier emissions arrive."],
              ["Next in sequence", "Updates parent state and advances `childThrough` in one commit."],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Child completion delivery must match the consumed emission prefix. Both retries and child replacements start a fresh cursor at `0`.",
          },
        ],
      },
    ],
  }),
  page({
    id: "child-charts/ports",
    title: "Ports",
    deck: "Group related Activities and outbound emits into a Port so every implementation binds all members together.",
    summary:
      "Declare a payment Gateway Port, alias its authorize job for deposit and balance, and swap its Layer without changing the chart.",
    keywords: ["Gateway", "authorize", "Layer", "receipt", "audit"],
    symbols: ["Port.make", "Port.activity", "Port.emit", "Gateway.of", "Gateway.toLayer"],
    diagnostics: ["PortRequiresEveryHandler", "ReservedPortMember"],
    steps: [
      {
        program: "ports01",
        title: "Declare a Port with an Activity and emit",
        body: "`Gateway` bundles `authorize` (`Port.activity`) and `audit` (`Port.emit`). Complete `authorize` to emit a receipt under the qualified `Gateway.audit` tag.",
        focus: ["Port.make", "Port.activity", "Port.emit"],
        prompt: "Authorize the order and inspect the emitted `Gateway.audit` tag.",
        expected: "`Fact` is `Gateway.audit` and `Receipt` is `order-42`.",
        check: shows({ Fact: "Gateway.audit", Receipt: "order-42" }),
      },
      {
        program: "ports02",
        title: "Reuse one Port job across multiple aliases",
        body: "Two `.as()` aliases (`Deposit` and `Balance`) share the single `Gateway.authorize` implementation. Each job emits an issued receipt and each `Done` transition emits an accepted receipt through `Gateway.audit` in commit order.",
        focus: ["Gateway.authorize.as", "emit(Gateway.audit"],
        prompt: "Authorize both the deposit and the balance.",
        expected: "`Jobs remaining` is `0` and `Gateway.audit` holds four receipts.",
        check: (s) =>
          valueOf(s, "Jobs remaining") === "0" && valueOf(s, "Gateway.audit")?.split(" → ").length === 4,
      },
      {
        program: "ports03",
        title: "Swap the Port Layer at registration",
        body: "Run the fixed Layer first, then reset and select the per-order Layer. The effectful `Gateway.toLayer(Effect.gen(...))` reads `Statechart.CurrentInstance` and supplies both handlers without touching the chart.",
        focus: [
          "Gateway.toLayer(Gateway.of",
          "Statechart.CurrentInstance",
          "Effect.provide(perOrderGateway",
        ],
        prompt: "Run the per-order Layer for both the deposit and balance.",
        expected: "Both accepted receipts in `Gateway.audit` include the `Order` prefix.",
        check: (s) =>
          valueOf(s, "Gateway.audit")?.includes("accepted Order-Deposit") === true &&
          valueOf(s, "Gateway.audit")?.includes("accepted Order-Balance") === true,
      },
    ],
    proseSections: [
      {
        id: "handlers",
        heading: "Complete Port bindings",
        blocks: [
          {
            _tag: "Code",
            language: "ts",
            filename: "payment-gateway.ts",
            code: excerpt(sources.ports01, "import", "const rules"),
            caption: "A Port groups related Activities and outbound emits under one namespace.",
          },
          {
            _tag: "Paragraph",
            text: "Port Activities support `.as`, `.batch`, and `.each` like standalone Activities, and their handlers can emit the Port's qualified events alongside chart transitions. Provide every member through `Gateway.toLayer(Gateway.of(...))` or an effectful `Gateway.toLayer(Effect.gen(...))`; missing or extra keys fail typechecking and throw `PortRequiresEveryHandler` at runtime.",
          },
          {
            _tag: "Paragraph",
            text: "Member names cannot use reserved Port keys (`_tag`, `name`, `members`, `of`, `toLayer`), which trigger `ReservedPortMember`. Register the chart alongside the Port Layer so all aliases share one implementation and preserve emission ordering.",
          },
        ],
      },
    ],
  }),
  page({
    id: "supervision/modeled-error-and-defect",
    title: "Modeled Error and Defect",
    deck: "Motive routes declared Fail causes to Activity.Error and unexpected Die causes to Activity.Defect, even when the error message is identical.",
    summary:
      "Send the same error text through Cause.fail and Cause.die to see how typed errors and supervisory defects stay separate.",
    keywords: ["ReviewUnavailable", "NeedsReview", "incident", "squash"],
    symbols: ["ReviewOrder.Error", "ReviewOrder.Defect", "Cause.fail", "Cause.die"],
    diagnostics: ["WorkOutcomeNeedsHandler"],
    steps: [
      {
        program: "modeled01",
        title: "Declared failure via Cause.fail",
        body: "`ReviewUnavailable` is listed in the Activity's error schema. Rejecting with `Cause.fail` enters `ReviewOrder.Error` and copies the typed message into `NeedsReview`.",
        focus: ["on(ReviewOrder.Error", "error: ReviewUnavailable"],
        prompt: "Reject `ReviewOrder` with `Cause.fail` to enter `NeedsReview`.",
        expected: "`Channel` is `ReviewOrder.Error` and `State` is `NeedsReview`.",
        check: shows({ Channel: "ReviewOrder.Error", State: "NeedsReview" }),
      },
      {
        program: "modeled02",
        title: "Unexpected defect via Cause.die",
        body: "Trigger `Cause.fail`, reset, and trigger `Cause.die` with the exact same text. `Cause.die` bypasses `ReviewOrder.Error` and routes to `ReviewOrder.Defect`, recording the incident ID, origin, and cause in `Halted`.",
        focus: ["on(ReviewOrder.Defect", "incident: Schema.Struct"],
        prompt: "Reject `ReviewOrder` with `Cause.die` to trigger `ReviewOrder.Defect`.",
        expected: "`State` is `Halted`, `Origin` is `Activity`, and `Incident cause` is `Die`.",
        check: shows({ State: "Halted", Origin: "Activity", "Incident cause": "Die" }),
      },
    ],
    proseSections: [
      {
        id: "payload",
        heading: "Fields on Error vs. Defect events",
        blocks: [
          {
            _tag: "Table",
            headers: ["Event", "Primary payload", "Cause / incident metadata"],
            rows: [
              [
                "`ReviewOrder.Error`",
                "`event.error` holds the decoded typed failure.",
                "`event.cause` carries the modeled `Cause`.",
              ],
              [
                "`ReviewOrder.Defect`",
                "`event.defect` holds `Cause.squash(cause)`.",
                "`event.incident` contains `incidentId`, `origin`, and `cause`.",
              ],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Channel selection depends solely on the Effect `Cause` (`Fail` vs. `Die`), never on string-matching error messages.",
          },
          {
            _tag: "Callout",
            tone: "note",
            title: "Persisting defects in durable state",
            text: "Durable engines serialize state as JSON, so storing an `Error` in a `Schema.Unknown` field will fail checkpointing and park the machine. Declare defect fields with `Schema.Defect()` to persist an error's name, message, and cause across restarts.",
          },
        ],
      },
    ],
  }),
  page({
    id: "supervision/activity-defect",
    title: "Activity.Defect",
    deck: "Handle an Activity defect in place or on an ancestor state, and separate handler defects from transition producer throws.",
    summary:
      "Handle Render.Defect targetlessly, reenter Rendering to mount a fresh Activity, and compare a throwing transition producer against a broken handler.",
    keywords: ["Invoice", "Billing", "handler", "producer", "reentry"],
    symbols: ["Render.Defect", ".reenter"],
    diagnostics: ["SimulatorDefect", "ListenerCannotBeActive"],
    steps: [
      {
        program: "activity01",
        title: "Handle a defect in place and reenter to remount",
        body: "Trigger a defect on `Render`. The targetless `Render.Defect` handler keeps `Rendering` active with no running Activity. Click `Refresh` (still empty), then reenter `Rendering` to mount a fresh `Render` occurrence.",
        focus: ["on(Render.Defect)", "on(Restart"],
        prompt: "Handle `Render.Defect`, refresh, and reenter `Rendering`.",
        expected:
          "`Occurrence` is `Fresh` and `Render` is `Running` after handling `Render.Defect` and `Refresh`.",
        check: (s) =>
          shows({ Occurrence: "Fresh", Render: "Running" })(s) &&
          s.trace.some((t) => t.trigger === "Render.Defect") &&
          s.trace.some((t) => t.trigger === "Refresh"),
      },
      {
        program: "activity02",
        title: "Ancestor supervision vs. producer throws",
        body: "First trigger the throwing `Recalculate` producer: the Simulator reports `SimulatorDefect` and leaves the prior snapshot intact. Then break the `Render` handler: `Render.Defect` bubbles to `Billing` and transitions to `Halted`.",
        focus: ["on(Render.Defect, Halted)", "on(Recalculate"],
        prompt: "Trigger the failing producer, then break the `Render` handler.",
        expected: "`Producer` reports `SimulatorDefect` and `Billing` transitions to `Halted`.",
        check: shows({ Producer: "SimulatorDefect", State: "Halted" }),
      },
    ],
    proseSections: [
      {
        id: "failure-site",
        heading: "Handler defects vs. transition producer throws",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A mounted Activity handler runs outside the transition fold, so its defects route to an active `Activity.Defect` handler on the mounting state or an ancestor. A synchronous exception inside a transition producer aborts the decision itself and leaves the previous snapshot untouched.",
          },
          {
            _tag: "Paragraph",
            text: "A targetless refresh runs inside the existing state without remounting its Activity. Use `.reenter()` when transitioning from a state back to itself so the mount runs again.",
          },
        ],
      },
    ],
  }),
  page({
    id: "supervision/child-defect",
    title: "Child.Defect",
    deck: "Catch a child chart's escaping defect on its immediate parent with Child.Defect, or let it escalate up the supervision tree.",
    summary:
      "Handle Renderer.Defect locally inside Publication, then remove that listener to watch the defect escalate to Workspace.",
    keywords: ["RenderJob", "Publication", "Workspace", "escalation", "incidentId"],
    symbols: ["Renderer.Defect", "Publisher.Defect", "spawn"],
    diagnostics: ["ListenerCannotBeActive"],
    steps: [
      {
        program: "childDefect01",
        title: "Catch Renderer.Defect in Publication",
        body: "Break `RenderEdition` and deliver the escaping cause. `Publication` handles `Renderer.Defect` targetlessly, keeping `Publication` running while `Renderer` settles.",
        focus: ["on(Renderer.Defect)"],
        prompt: "Deliver the renderer defect to `Publication`.",
        expected: "`Renderer` is `Settled` and `Publication` stays `Running`.",
        check: shows({ Renderer: "Settled", Publication: "Running" }),
      },
      {
        program: "childDefect02",
        title: "Escalate through Publication to Workspace",
        body: "Deliver the same defect step by step. Without a `Renderer.Defect` handler, `Publication` escalates, and `Workspace` catches `Publisher.Defect` to transition to `Halted`.",
        focus: ["on(Publisher.Defect, Halted", "spawn(Renderer)"],
        prompt: "Deliver the defect through `Publication` up to `Workspace`.",
        expected: "`Workspace` is `Halted` with a `Child` incident and `Publication` is `Escalated`.",
        check: shows({ State: "Halted", Origin: "Child", Publication: "Escalated" }),
      },
    ],
    proseSections: [
      {
        id: "hop",
        heading: "Per-hop incident IDs",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Each hop receives a fresh incident ID. The first two rows identify the failing occurrences by their work references. The Workspace handler saves the incident ID that arrives with `Publisher.Defect`.",
          },
          {
            _tag: "Paragraph",
            text: "The underlying `Die` cause travels intact from `RenderEdition` through `Publication` to `Workspace`.",
          },
        ],
      },
    ],
  }),
  page({
    id: "supervision/causes-and-defect-channels",
    title: "Causes and Defect Channels",
    deck: "Any Die reason anywhere in an Effect Cause routes the outcome to .Defect, even if the Cause also contains a modeled Fail.",
    summary:
      "Inspect Fail-only vs. mixed Fail+Die Causes and compare an unexpected fiber interrupt against state-exit cancellation.",
    keywords: ["Cause", "Fail", "Die", "Interrupt", "Evidence"],
    symbols: ["Cause.fromReasons", "Cause.hasFails", "Cause.hasDies", "Cause.findErrorOption"],
    diagnostics: ["ActivityInterruptedWithoutCancellation"],
    steps: [
      {
        program: "causes01",
        title: "Pure Fail Cause routes to .Error",
        body: "Fail `ReviewOrder` and check the three `Cause` predicates. `Cause.findErrorOption` extracts `ReviewUnavailable`, `Cause.hasDies` is `false`, and `ReviewOrder.Error` transitions to `NeedsReview`.",
        focus: ["Cause.findErrorOption", "on(ReviewOrder.Error"],
        prompt: "Fail `ReviewOrder` with a pure `Fail` Cause.",
        expected: "`Cause.hasFails` is `true`, `Cause.hasDies` is `false`, and `State` is `NeedsReview`.",
        check: shows({
          "Cause.findErrorOption": "ReviewUnavailable",
          "Cause.hasDies": "false",
          "Cause.hasFails": "true",
          State: "NeedsReview",
        }),
      },
      {
        program: "causes02",
        title: "Mixed Fail and Die always select .Defect",
        body: "Try `Fail` then `Die`, reset, and reverse the order. Regardless of order, any `Die` selects `ReviewOrder.Defect`. Also compare interrupting the handler directly against canceling via `Cancel`.",
        focus: ["on(ReviewOrder.Defect", "on(Cancel"],
        prompt: "Deliver a mixed `Fail` and `Die` Cause.",
        expected:
          "Both `hasFails` and `hasDies` are `true`, `Channel` is `ReviewOrder.Defect`, and `State` is `Halted`.",
        check: shows({
          "Cause.hasFails": "true",
          "Cause.hasDies": "true",
          Channel: "ReviewOrder.Defect",
          State: "Halted",
        }),
      },
    ],
    proseSections: [
      {
        id: "reasons",
        heading: "Preserving Cause structure and unexpected interrupts",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A mixed `Cause` combines `Cause.makeFailReason` and `Cause.makeDieReason` via `Cause.fromReasons`. While `Cause.squash` returns one representative value, operational incident evidence preserves every reason kind and index without leaking payloads or messages.",
          },
          {
            _tag: "Paragraph",
            text: "An interrupt-only `Cause` from still-mounted work becomes `ActivityInterruptedWithoutCancellation` (a `Die` incident). Exiting the mounting state cancels the Activity cleanly without firing a defect.",
          },
          {
            _tag: "Callout",
            tone: "note",
            title: "Saving mixed Causes across restarts",
            text: "`Halted` uses `Schema.Cause(Schema.Defect(), Schema.Defect())` so both `Fail` and `Die` reasons survive JSON round-tripping. Note that `Schema.Defect()` decodes error-shaped objects as `Error` instances, dropping custom `_tag` fields.",
          },
          {
            _tag: "Code",
            filename: "inspect.ts",
            language: "ts",
            code: [
              excerpt(sources.causes01, "import { Cause", "export const ReviewUnavailable"),
              excerpt(sources.causes01, "export function inspect"),
            ].join("\n\n"),
            caption: "Read the projections independently.",
          },
        ],
      },
    ],
  }),
  page({
    id: "supervision/retry-policies-and-exhaustion",
    title: "Retry Policies and Exhaustion",
    deck: "Attach durable retry policies with .retry() so Motive tracks attempts, delays, and idempotency keys on the mounted work.",
    summary:
      "Compare an unretried payment failure against a one-retry policy through recovery, exhaustion, and defect bypass.",
    keywords: ["Charging", "Payment", "attempt", "exhaustion", "idempotencyKey", "schedule"],
    symbols: ["Retry.make", ".retry", "Runtime.CurrentAttempt", "ChargeCard.Error", "ChargeCard.Defect"],
    diagnostics: ["WorkOutcomeNeedsHandler"],
    steps: [
      {
        program: "retry01",
        title: "Immediate decline without a retry policy",
        body: "Run the charge once. With no `.retry()` policy attached, the first `busy` error is terminal and `ChargeCard.Error` transitions immediately to `Declined`.",
        focus: ["invoke(ChargeCard)", "on(ChargeCard.Error"],
        prompt: "Decline the payment on attempt 1.",
        expected: "`Declined` stores `busy` on attempt `1`.",
        check: shows({ State: "Declined", "Last failure": "busy", Attempt: "1" }),
      },
      {
        program: "retry02",
        title: "Retry on the same Activity mount",
        body: "Run attempt 1: the policy schedules one retry while `Charging` stays active. Start the retry and succeed on attempt 2, comparing the default stable idempotency key against `Wire key with attempt`.",
        focus: ["invoke(ChargeCard).retry", "Retry.make", "times: 1"],
        prompt: "Recover from `busy` on attempt 2.",
        expected: "`State` reaches `Paid` with `Handler calls` showing `1 → 2`.",
        check: shows({ State: "Paid", "Handler calls": "1 → 2" }),
      },
      {
        program: "retry03",
        title: "Exhaust retries or bypass on defect",
        body: "Fail both attempts so the exhausted policy delivers `card declined` to `ChargeCard.Error`. Reset and trigger a defect to see `Cause.die` bypass retries entirely.",
        focus: ["on(ChargeCard.Error", "on(ChargeCard.Defect"],
        prompt: "Exhaust the retry policy with a second modeled failure.",
        expected: "`Declined` records `card declined` on attempt `2`.",
        check: shows({ State: "Declined", "Last failure": "card declined", Attempt: "2" }),
      },
    ],
    proseSections: [
      {
        id: "payment-policy",
        heading: "Durable retry state and idempotency keys",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Avoid hiding retry loops inside an Activity handler: doing so hides the attempt cursor from the chart and operators. Attaching a named `.retry()` policy keeps attempt state durable on the mount and works on eligible Activities, child charts, and families. Bind it to an Effect `Schedule` or options like `times`, `while`, and `until`.",
          },
          {
            _tag: "Paragraph",
            text: "Handlers can inspect `Runtime.CurrentAttempt` and receive an `idempotencyKey` that stays the same for every attempt. `Wire key with attempt` shows the key sent when `includeAttempt: true` is configured for providers that distinguish attempts.",
          },
          {
            _tag: "Paragraph",
            text: "A successful retry delivers `Done`. Exhausting the policy delivers the final modeled failure on `Error`; there is no separate `Exhausted` event.",
          },
        ],
      },
    ],
  }),
  page({
    id: "supervision/required-and-optional-defect-dispositions",
    title: "Required Outcomes and Optional Supervision",
    deck: "Modeled Done and Error channels require total coverage; Defect handlers are optional and can target one site, a state scope, or operator parking.",
    summary:
      "Close modeled error branches with .orElse(), then compare exact Defect handlers, State.defect() scope handlers, and StatechartOps parking.",
    keywords: ["Release", "guard", "fallback", "parking", "operator"],
    symbols: [
      "Publish.Done",
      "Publish.Error",
      "Publish.Defect",
      "State.defect",
      ".orElse",
      ".escalate",
      "StatechartEngine.StatechartOps",
    ],
    diagnostics: [
      "WorkOutcomeNeedsHandler",
      "ListenerCannotBeActive",
      "ListenerAlwaysPreempted",
      "DefectScopeNeedsProducer",
      "DuplicateDefectListener",
      "EscalationRequiresCause",
      "ParkIncidentConflict",
    ],
    steps: [
      {
        program: "dispositions01",
        title: "Total coverage for modeled errors",
        body: "Typos take a dedicated branch, while missing rights hit the `.orElse()` fallback. Together they cover every possible `Publish.Error`.",
        focus: ["on(Publish.Error", ".orElse", "on(Publish.Done"],
        prompt: "Trigger the fallback with a missing-rights failure.",
        expected: "`Publish.Error` transitions to `Blocked`.",
        check: shows({ State: "Blocked", Disposition: "Publish.Error" }),
      },
      {
        program: "dispositions02",
        title: "Exact vs. scope-level Defect supervision",
        body: "Break `Publish` to hit its exact `Publish.Defect` handler (`Halted`). Reset and break `Index` instead: the broader `State.defect(Release)` handler catches it and transitions to `IndexOffline`.",
        focus: ["on(Publish.Defect", "on(State.defect", "StatechartEngine.StatechartOps"],
        prompt: "Break `Index` so `State.defect(Release)` handles it.",
        expected: "`State` is `IndexOffline` with `0` mounted activities.",
        check: shows({ State: "IndexOffline", "Mounted activities": "0" }),
      },
    ],
    proseSections: [
      {
        id: "dispositions",
        heading: "Required vs. optional listeners",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Every reachable `Done` and modeled `Error` outcome requires unconditional coverage (`WorkOutcomeNeedsHandler` catches guarded branches without an `.orElse(...)` or targetless fallback).",
          },
          {
            _tag: "Paragraph",
            text: "`Defect` handlers are optional. You can handle a single site (`Publish.Defect`), supervise an entire state subtree (`State.defect(...)`), or forward a cause explicitly with `.escalate()`. Chart validation rejects unreachable or duplicate supervision (`ListenerCannotBeActive`, `ListenerAlwaysPreempted`, `DefectScopeNeedsProducer`, `DuplicateDefectListener`).",
          },
        ],
      },
      {
        id: "parked",
        heading: "Root-level parking and StatechartOps",
        blocks: [
          {
            _tag: "Paragraph",
            text: "If an unhandled defect escapes the root state machine, the engine parks the instance so operators can inspect and recover it via `StatechartEngine.StatechartOps`.",
          },
          {
            _tag: "Table",
            headers: ["Operation", "Purpose"],
            rows: [
              ["`listParked`", "List parked instances and their current incident IDs."],
              ["`redriveParked`", "Replay a parked instance after fixing the underlying fault."],
              ["`interruptParked`", "Terminate a parked instance."],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Pass `expectedIncidentId` so a stale operator command cannot act on a newer incident.",
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/named-occurrences",
    title: "Named Occurrences with .as",
    deck: "Mount one Activity, Timer, or child definition multiple times with .as(name) so each site gets an independent lifecycle.",
    summary:
      "Share RenderAsset across a hero image and a thumbnail, then restart the thumbnail without discarding the hero.",
    keywords: ["Artwork", "hero", "thumbnail", "singular", "implementation"],
    symbols: ["RenderAsset.as", "invoke", "Thumbnail.Done", ".reenter"],
    diagnostics: [
      "InvalidOccurrenceName",
      "OccurrenceNameReserved",
      "DuplicateOccurrence",
      "OccurrenceMountsAtMostOnce",
    ],
    steps: [
      {
        program: "named01",
        title: "Default singular occurrence",
        body: "Mounting `RenderAsset` directly uses its base name. Render `hero.png`, then restart `Hero`: leaving `Hero` clears the stored file and starts a new render.",
        focus: ["invoke(RenderAsset", "on(RenderAsset.Done", "RenderAsset.of"],
        prompt: "Complete the hero render.",
        expected: "`Hero` holds `hero.png` and `Hero ref` is `—`.",
        check: shows({ Hero: "hero.png", "Hero ref": "—" }),
      },
      {
        program: "named02",
        title: "Independent alias for the thumbnail",
        body: "Render both files in either order. Both sites invoke `activities.RenderAsset`. Click `Restart thumbnail` to re-render only the thumbnail while `Hero` keeps `hero.png`.",
        focus: ["RenderAsset.as", "invoke(Thumbnail", "on(Thumbnail.Done", "on(RestartThumbnail"],
        prompt: "Render both `hero.png` and `thumbnail.png`.",
        expected: "`Hero` holds `hero.png` and `Thumbnail` holds `thumbnail.png`.",
        check: shows({ Hero: "hero.png", Thumbnail: "thumbnail.png" }),
      },
    ],
    proseSections: [
      {
        id: "site-identity",
        heading: "What .as() isolates",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Each `.as()` alias gets its own input producer, work ref, retry policy, and `.Done`/`.Error`/`.Defect` events while sharing one handler binding. Wrapping each side in its own compound state (`Cover` and `Gallery`) keeps `.reenter()` local to one side instead of restarting the whole parallel parent.",
          },
          {
            _tag: "Table",
            headers: ["Invalid declaration", "Diagnostic"],
            rows: [
              [
                '`RenderAsset.as("RenderAsset")`',
                "`InvalidOccurrenceName` at compile time and `OccurrenceNameReserved` at runtime.",
              ],
              ["Empty or dotted alias", "`InvalidOccurrenceName`."],
              [
                "Two mounts resolving to the same compiled identity",
                "`DuplicateOccurrence` (shared across Activities and children).",
              ],
              [
                "One occurrence object mounted on two states in the same scope",
                "`OccurrenceMountsAtMostOnce`; give each mount its own alias.",
              ],
              [
                "Unqualified site that could mean several Component placements",
                "`AmbiguousInjection` names them. Qualify the reference with the target placement.",
              ],
            ],
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/fixed-families",
    title: "Fixed Families with .batch",
    deck: "Capture a dynamic-sized roster once on state entry with .batch and wait for an aggregate Done barrier.",
    summary:
      "Compare three static .as() mounts with a .batch() family whose membership stays fixed until the state reenters.",
    keywords: ["Shipping", "capture", "roster", "empty batch", "iterable"],
    symbols: [".as", "DeliverPackage.batch", "Deliveries.Done", ".reenter"],
    diagnostics: ["DuplicateMember", "FamilyNeedsMembership"],
    steps: [
      {
        program: "fixed01",
        title: "Static mounts with .as()",
        body: "`Alpha`, `Beta`, and `Gamma` each require a separate mount and `Done` rule. Adding a fourth package would mean changing the chart definition.",
        focus: ["invoke(Alpha", "invoke(Beta", "invoke(Gamma"],
        prompt: "Complete all three deliveries.",
        expected: "`Alpha`, `Beta`, and `Gamma` all read `Delivered`.",
        check: shows({ Alpha: "Delivered", Beta: "Delivered", Gamma: "Delivered" }),
      },
      {
        program: "fixed02",
        title: "Capture membership once on entry with .batch()",
        body: "Select `beta` and `delta` and compare `Desired` with `Captured`: the running batch stays frozen until you rearm (reenter) to capture the new roster. Also try an empty request or duplicate keys.",
        focus: ["DeliverPackage.batch", "on(Deliveries.Done", "on(Rearm"],
        prompt: "Capture and deliver `beta` and `delta`.",
        expected: "`Deliveries.Done` contains `beta · delta`.",
        check: shows({ "Deliveries.Done": "beta · delta" }),
      },
    ],
    proseSections: [
      {
        id: "capture",
        heading: "Batch membership capture rules",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A `.batch` family evaluates its membership query once on entry (or reentry) and persists that captured roster for recovery. Supply a record or an iterable of `[key, input]` pairs (or keys alone for inputless work); Motive sorts keys deterministically.",
          },
          {
            _tag: "Paragraph",
            text: "Every `.batch` requires an aggregate `.Done` handler receiving a record of `Exit` values. An empty batch fires `.Done` with `{}` immediately, and duplicate keys throw `DuplicateMember` before commit. Timers support `.as` and `.each` (not `.batch`).",
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/dynamic-families",
    title: "Dynamic Families with .each",
    deck: "Reconcile a keyed family continuously with .each as state changes, adding and canceling members without exiting the state.",
    summary:
      "Contrast a frozen .batch() mount with an .each() family that opens and closes document watchers live.",
    keywords: ["documents", "reconciliation", "changelog", "empty", "settled"],
    symbols: [
      ".batch",
      ".each",
      "MemberAdded",
      "MemberRemoved",
      "Empty",
      "Settled",
      "maximumDynamicOccurrencesPerInstance",
    ],
    diagnostics: ["DynamicOccurrenceLimitExceeded"],
    steps: [
      {
        program: "dynamic01",
        title: "Batch ignores changes after entry",
        body: "`Watching` starts with `guide`. Open `changelog`: `Desired` updates to both documents, but the `.batch` mount keeps only `guide`.",
        focus: ["WatchDocument.batch", "on(OpenDocuments)"],
        prompt: "Add `changelog` to `Desired` while the `.batch` keeps only `guide`.",
        expected: "`Desired` is `guide · changelog` while `Mounted` stays `guide`.",
        check: shows({ Desired: "guide · changelog", Mounted: "guide" }),
      },
      {
        program: "dynamic02",
        title: "Reconcile live additions and removals with .each()",
        body: "Open `changelog`, close `guide`, then close the last running watcher to observe `MemberAdded`, `MemberRemoved`, `Settled`, and `Empty`. Compare with starting empty or finishing watchers while documents stay open.",
        focus: [
          "WatchDocument.each",
          "on(Watchers.MemberAdded",
          "on(Watchers.MemberRemoved",
          "on(Watchers.Empty",
          "on(Watchers.Settled",
        ],
        prompt:
          "Remove the only mounted watcher while it is running to trigger both `Settled` and `Empty`.",
        expected: "`Mounted` is `∅` and `Lifecycle` ends with `Settled → Empty`.",
        check: (s) =>
          valueOf(s, "Mounted") === "∅" && valueOf(s, "Lifecycle")?.endsWith("Settled → Empty") === true,
      },
    ],
    proseSections: [
      {
        id: "edges",
        heading: "Dynamic family lifecycle events",
        blocks: [
          {
            _tag: "Table",
            headers: ["Transition", "Events fired"],
            rows: [
              ["Key added or removed", "`MemberAdded` or `MemberRemoved` with the key."],
              ["Last running member completes", "`Settled` (completed members can stay mounted)."],
              [
                "Last running member removed, settled members still mounted",
                "`MemberRemoved` → `Settled`.",
              ],
              ["Only mounted member removed while running", "`MemberRemoved` → `Settled` → `Empty`."],
              ["Only mounted member removed after settling", "`MemberRemoved` → `Empty`."],
              ["Mounted initially empty", "Neither `Settled` nor `Empty` fires."],
            ],
          },
          {
            _tag: "Paragraph",
            text: "`Settled` fires when the running count drops to zero. `Empty` fires independently when the mounted count drops to zero. An `.each` family has no aggregate `.Done` because membership stays open. Cover every reachable `MemberError`; `MemberDone` and `MemberDefect` are optional.",
          },
          {
            _tag: "Paragraph",
            text: "Reconciliation passes read a consistent snapshot of the prior roster and repeat until membership stabilizes. By default, `maximumDynamicOccurrencesPerInstance` caps total keyed members (`.batch` and `.each` combined) at 4096.",
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/keys-and-incarnation-identity",
    title: "Keys and Incarnation Identity",
    deck: "Keeping a key in an .each family preserves its captured input; removing and re-adding the key creates a new incarnation with a fresh ref.",
    summary:
      "Compare retaining a key, restarting with captured input, and removing/re-adding a key to fence late results.",
    keywords: ["guide", "reference", "generation", "attempt", "interrupted", "stale"],
    symbols: [".each", "ref", "revision", "microstep", "ordinal", "attempt", ".restart", ".cancel"],
    diagnostics: ["StaleMember", "MemberAlreadySettled"],
    steps: [
      {
        program: "identity01",
        title: "Completed members stay in the family until removed",
        body: "Inspect the generation coordinates for `guide`, then complete it. The row stays mounted with `guide-v1.md` and `Exit: Success`.",
        focus: ["invoke(Watchers", "WatchDocument.each"],
        prompt: "Complete `guide` without removing its key.",
        expected: "`Key` is `guide`, `Admitted input` is `guide-v1.md`, and `Exit` is `Success`.",
        check: shows({ Key: "guide", "Admitted input": "guide-v1.md", Exit: "Success" }),
      },
      {
        program: "identity02",
        title: "Restart reuses captured input; cancel records Interrupted",
        body: "Edit the desired path to `guide-v2.md`: the existing ref does not change. Restart gets a new ref using the original `guide-v1.md` input. Cancel it to inspect the retained `Interrupted` Exit.",
        focus: ["on(Restart).restart", "on(Cancel).cancel", "on(Edit)"],
        prompt: "Edit the path to v2, restart the watcher, and cancel it.",
        expected:
          "`Desired path` is `guide-v2.md`, `Admitted input` is `guide-v1.md`, and `Exit` is `Interrupted`.",
        check: (s) =>
          shows({ "Desired path": "guide-v2.md", "Admitted input": "guide-v1.md", Exit: "Interrupted" })(
            s,
          ) && s.trace.some((entry) => entry.trigger === "Restart"),
      },
      {
        program: "identity03",
        title: "Remove and re-add to capture new input and fence old results",
        body: "Edit the path to `guide-v2.md`, remove `guide`, and reopen it. Delivering the late result from the old watcher returns `Stale` while the new `guide-v2.md` watcher keeps running.",
        focus: ["state.open", "on(SetOpen)"],
        prompt: "Deliver the old result after reopening `guide` with `guide-v2.md`.",
        expected: "`Admitted input` is `guide-v2.md`, `Delivery` is `Stale`, and `Exit` stays `Pending`.",
        check: shows({ "Admitted input": "guide-v2.md", Delivery: "Stale", Exit: "Pending" }),
      },
    ],
    proseSections: [
      {
        id: "coordinates",
        heading: "Key vs. incarnation coordinates",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A key names a logical slot. Keeping the key preserves its captured input and any recorded `Exit`; removing and re-adding the key spawns a new incarnation identified by creating revision, microstep, and allocation ordinal.",
          },
          {
            _tag: "Paragraph",
            text: "Treat `ref` as opaque. Deliveries must match both the active `ref` and `attempt`. Retries increment `attempt`, whereas `.restart()` allocates a new `ref` at attempt `1`. `.each` Activity and Timer families accept either a key or `{ ref }` for `.restart()` and `.cancel()`.",
          },
          {
            _tag: "Paragraph",
            text: "Addressing a missing key throws `StaleMember`; canceling an already settled member throws `MemberAlreadySettled`; late deliveries simply return `Stale` without committing.",
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/membership-epochs",
    title: "Membership Epochs",
    deck: "Process a large queue in bounded batches by guarding Batch.Done with .reenter() until the queue is empty.",
    summary:
      "Compare stopping after the first captured batch with looping bounded batch epochs until all five jobs finish.",
    keywords: ["JobQueue", "indexing", "width", "guard", "reentry"],
    symbols: ["IndexJob.batch", "Query.gen", "Jobs.MemberDone", "Jobs.Done", ".reenter", ".when"],
    diagnostics: ["MicrostepLimitExceeded"],
    steps: [
      {
        program: "epochs01",
        title: "Single batch leaves remaining queue entries",
        body: "The membership query slices the first two jobs (`A`, `B`). Complete both to trigger `Jobs.Done`: the chart transitions to `Drained` while `C`, `D`, and `E` remain unprocessed in `Queue`.",
        focus: ["on(Jobs.Done, Drained)", "queue.slice", "on(Jobs.MemberDone)"],
        prompt: "Complete `A` and `B` to reach `Drained`.",
        expected: "`State` is `Drained` and `Queue` still contains `C · D · E`.",
        check: shows({ State: "Drained", Queue: "C · D · E" }),
      },
      {
        program: "epochs02",
        title: "Reenter Working for each remaining batch",
        body: "Each `MemberDone` removes its finished job from the queue before `Jobs.Done` checks whether work remains. While entries remain, `on(Jobs.Done, Working).reenter()` captures the next slice. Try changing width or enqueueing `F` mid-batch.",
        focus: ["on(Jobs.Done, Working)", ".reenter()", "on(Jobs.Done, Drained)"],
        prompt: "Drain all five initial jobs in batches of two.",
        expected: "`State` is `Drained`, `Remaining` is `0`, and `Epoch sizes` is `2 → 2 → 1`.",
        check: shows({ State: "Drained", Remaining: "0", "Epoch sizes": "2 → 2 → 1" }),
      },
    ],
    proseSections: [
      {
        id: "convergence",
        heading: "Preventing infinite empty-batch loops",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Reentering `Working` starts a fresh batch epoch. Guard `.reenter()` so it only fires when the queue is non-empty, and let the unguarded fallback transition to `Drained`.",
          },
          {
            _tag: "Paragraph",
            text: "Because an empty `.batch` completes immediately in the same macrostep, an unguarded `on(Jobs.Done, Working).reenter()` loops until Motive aborts with `MicrostepLimitExceeded` at 256 microsteps.",
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/member-outcomes-and-aggregate-barriers",
    title: "Member Outcomes and Aggregate Barriers",
    deck: "Track individual child completions with MemberDone/MemberError/MemberDefect while waiting on the full batch Exit map in Batch.Done.",
    summary:
      "Send keyed mail to regional rollout children, log progress per member, and inspect successes, errors, and defects together at the barrier.",
    keywords: ["Rollout", "region", "child", "progress", "cohort", "barrier"],
    symbols: [
      "RegionChart.batch",
      "Regions.events.Finish",
      "Send.to",
      "MemberDone",
      "MemberError",
      "MemberDefect",
      "Regions.Done",
    ],
    diagnostics: ["SendTargetMustBeRunning", "WorkOutcomeNeedsHandler", "RecursiveDepthExceeded"],
    steps: [
      {
        program: "regions01",
        title: "Address mail to one child key",
        body: "`Rollout` spawns three region children. Finish `eu-west`: `.send()` targets that single key while `ap-south` and `us-east` continue running.",
        focus: ["Regions.events.Finish", "spawn(Regions", "RegionChart.batch"],
        prompt: "Send `Finish` only to `eu-west`.",
        expected: "`eu-west` is `Success` while `ap-south · us-east` remain outstanding.",
        check: shows({
          "Last mail": "Finish → eu-west",
          "eu-west": "Success",
          Outstanding: "ap-south · us-east",
        }),
      },
      {
        program: "regions02",
        title: "Record per-member outcomes before the barrier",
        body: "Finish one region, reject a second for quota, or inject a defect. Targetless `MemberDone`, `MemberError`, and `MemberDefect` handlers log progress as each child settles while keeping all three slots visible.",
        focus: [
          "on(Regions.MemberDone",
          "on(Regions.MemberError",
          "on(Regions.MemberDefect",
          "on(Regions.Done)",
        ],
        prompt: "Finish `us-east` and reject `eu-west` while `ap-south` is still running.",
        expected: "`Progress` lists both outcomes, `Mounted` is `3`, and `Outstanding` is `ap-south`.",
        check: (s) =>
          shows({ Mounted: "3", Outstanding: "ap-south" })(s) &&
          ["us-east deployed", "eu-west quota"].every((item) => valueOf(s, "Progress")?.includes(item)),
      },
      {
        program: "regions03",
        title: "Inspect mixed Exits at the aggregate barrier",
        body: "Settle the three regions with one success, one failure, and one defect to inspect all three inside `Reviewed`. Reset and enable `Halt on next defect` to see a targeted `MemberDefect` exit `RollingOut` before the aggregate fires.",
        focus: ["on(Regions.Done, Reviewed", "then(Halted)", "Schema.Exit"],
        prompt: "Collect a success, a failure, and a defect in `Reviewed`.",
        expected:
          "`State` is `Reviewed`, `Mounted` is `0`, and `Regions.Done` contains `Success`, `Failure`, and `Defect`.",
        check: (s) =>
          shows({ State: "Reviewed", Mounted: "0" })(s) &&
          ["Success", "Failure", "Defect"].every((kind) => valueOf(s, "Regions.Done")?.includes(kind)),
      },
    ],
    proseSections: [
      {
        id: "barrier",
        heading: "Keyed sends and aggregate Exit records",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Address a family child with `({ event, to }) => to(event.key)` in a callback or `Send.to(key, input)` inside a `Query`. `Finish` and `Reject` deliver events to the chosen child; `Break` injects a defect on that child.",
          },
          {
            _tag: "Table",
            headers: ["Member listener", "Event fields"],
            rows: [
              ["`MemberDone`", "`key`, `value`"],
              ["`MemberError`", "`key`, `error`, `cause`"],
              ["`MemberDefect`", "`key`, `incident`, `defect`"],
            ],
          },
          {
            _tag: "Paragraph",
            text: "A `.batch` always requires a `.Done` handler receiving `Readonly<Record<string, Exit.Exit<A, E>>>`. Handling `MemberError` and `MemberDefect` targetlessly records those failed Exits in the aggregate map: reaching `.Done` means every member settled, not that every member succeeded.",
          },
          {
            _tag: "Paragraph",
            text: "Exiting the mounting state cancels the cohort token so its aggregate `.Done` will not fire later. An unhandled defect or a recursive depth refusal also prevents ordinary batch completion.",
          },
        ],
      },
    ],
  }),
  page({
    id: "multiplicity/dynamic-family-views",
    title: "Dynamic Family Views",
    deck: "Query mounted family members directly from a snapshot and distinguish an unmounted site from an empty roster.",
    summary:
      "Read Watchers strictly under Watching and optionally from Workspace to tell a paused workspace apart from zero open documents.",
    keywords: ["standing view", "workspace", "selection", "Option", "replacement", "Publishing"],
    symbols: [
      "Query.gen",
      "Query.each",
      "Query.option",
      "Query.optionEach",
      "Selection.option",
      "Watchers",
    ],
    diagnostics: ["StrictEachReadRequiresMountedSite"],
    steps: [
      {
        program: "views01",
        title: "Read member status under Watching",
        body: "Finish `guide` while `spec` stays pending, fail `spec`, then remove `guide` and close all. Compare a missing key with a mounted key whose `exit` is `None`.",
        focus: ["return yield* Watchers", "WorkspaceChart.at(Watching)"],
        prompt: "Finish `guide` while leaving `spec` pending.",
        expected: "`guide` is `Some(Success)` and `spec` is `None`.",
        check: shows({ guide: "Some(Success)", spec: "None" }),
      },
      {
        program: "views02",
        title: "Distinguish paused vs. empty with Query.option",
        body: "Finish `guide`, replace it, pause `Workspace`, and resume with no documents. `Site` switches between `None` (paused) and `Some({})` (mounted and empty), while `Counted events` retains past completions.",
        focus: ["Query.option(Watchers)", "Query.optionEach(Watchers)", "on(Replace)"],
        prompt: "Complete `guide`, replace it, pause, and resume with an empty roster.",
        expected: "`Site` is `Some({})`, `Counted events` is `1`, and `Settled now` is `0`.",
        check: (s) =>
          shows({ Site: "Some({})", "Counted events": "1", "Settled now": "0" })(s) &&
          s.trace.some(
            (entry, i) =>
              entry.trigger === "Finish guide" &&
              entry.outcome === "Step" &&
              ["Replace", "Pause", "Resume"].every((trigger, offset) => {
                const next = s.trace[i + offset + 1]
                return next?.trigger === trigger && next.outcome === "Handled"
              }),
          ),
      },
    ],
    proseSections: [
      {
        id: "presence",
        heading: "Strict vs. optional family queries",
        blocks: [
          {
            _tag: "Paragraph",
            text: "`yield* Watchers` (shorthand for `yield* Query.each(Watchers)`) must be anchored at a state where `Watchers` is mounted. Reading it strictly from an ancestor while `Watching` is inactive triggers `StrictEachReadRequiresMountedSite`.",
          },
          {
            _tag: "Code",
            filename: "watcher-view.ts",
            language: "ts",
            code: [
              'import type { Exit, Option } from "effect"',
              "export type WatcherView<A, E> = Readonly<Record<string, {",
              "  readonly ref: string",
              "  readonly exit: Option.Option<Exit.Exit<A, E>>",
              "}>>",
            ].join("\n"),
            caption: "Snapshot shape returned by a mounted family query.",
          },
          {
            _tag: "Table",
            headers: ["Query result", "Meaning"],
            rows: [
              ["Key absent", "No member currently mounted for that key."],
              ["`exit: Option.none()`", "Member is still running."],
              [
                "`exit: Option.some(exit)`",
                "Member has settled (check work status if external publication is still in flight).",
              ],
              ["`Option.some({})`", "Site is mounted with zero members."],
              ["`Option.none()`", "Site is not mounted (e.g. `Workspace` is paused)."],
            ],
          },
          {
            _tag: "Paragraph",
            text: "A selection adds one outer `Option` for whether its anchor state is active. While paused, `WorkspaceChart.at(Watching)` returns `Option.none()`, whereas `WorkspaceChart.at(Workspace)` stays `Some` and contains `Option.none()` from `Query.option(Watchers)`. The same query APIs apply to `.batch` families.",
          },
        ],
      },
    ],
  }),
]
