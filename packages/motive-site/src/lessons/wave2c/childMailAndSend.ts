import { envelopeLab, familyLab } from "../../demos/mail/labs.js"
import { defineLesson } from "../authoring.js"
import { exportMail, newborn, familyMail } from "./mailSources.js"

export const childMailAndSend = defineLesson({
  id: "child-charts/child-mail-and-send",
  title: "Child mail and .send()",
  pageLayout: "reference",
  examplePrefix: "child-mail-and-send",
  deck: "Parent commands stay local to the parent state machine by default. Chain `.send(site.events.<Event>, producer)` onto a rule to validate a command against a mounted child's accepted event schema, queue durable outbound mail in commit plan order, and fence stale deliveries by recipient `ref` when a child is replaced.",
  summary:
    "How `.send()` commands singular and family child state machines, how payloads validate before commit and queue behind `Birth` in plan order, how mutation order and `entry()` newborn sends behave, how recipient `ref` fencing drops stale mail across replacement, and every compile-time, assembly, and runtime diagnostic for child mail.",
  keywords: [
    "ExportJob",
    "RenderJob",
    "Renderer",
    ".send()",
    "events",
    "Send.to",
    "to",
    "envelope",
    "ref",
    "fencing",
    "replacement",
    "settled",
    "family",
    "newborn",
  ],
  symbols: [
    ".send",
    "Renderer.events.Render",
    "Renderer.events.Finish",
    "Send.to",
    "Statechart.make",
    "Rules.of",
    ".as",
    ".batch",
    ".each",
    ".reenter",
    "entry",
    "Identity.child",
  ],
  diagnostics: [
    "ChildSendTargetMustExist",
    "SendTargetMustBeRunning",
    "ChildSendNeedsDestination",
    "FamilySendNeedsDestination",
    "EventNeedsProducer",
    "ActionRequiresAncestorMount",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "local-by-default",
      heading: "Parent commands stay local by default",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a parent state machine spawns a child, the child runs as its own independent instance with its own mailbox, sequence numbers, and configuration. Sending an event to the parent never forwards anything to a child automatically, even if both state machines declare an event with the same tag and fields.",
        },
        {
          _tag: "Paragraph",
          text: "Take an export coordinator (`ExportJob`) that keeps a mounted `RenderJob` child named `Renderer`. If `Exporting` handles `ExportDocument` with a bare `on(ExportDocument)`, the parent commits the step and bumps its own sequence number while `Renderer` stays parked in `Waiting` at sequence `1`. Nothing crosses the boundary until a parent rule explicitly calls `.send()`.",
        },
        envelopeLab,
        { _tag: "Code", language: "ts", filename: "export-mail.ts", expand: true, code: exportMail },
        {
          _tag: "Paragraph",
          text: "Look closely at `Renderer.events.Render`. Motive builds `.events` strictly from the child's declared `accepts` list (preserving any namespaces, such as `Renderer.events.Pipeline.Render`). A private internal event raised inside `RenderJob` does not appear on `Renderer.events`, so the parent cannot forge private child triggers.",
        },
        { _tag: "Paragraph", text: "Follow `ExportDocument` from the parent step through delivery." },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Synchronous payload validation before commit.",
              detail:
                "While evaluating the parent transition, the kernel runs your producer and constructs the child event through the child's accepted event schema (`Render`). If the producer returns an invalid value (for example, an empty `documentId` against `Schema.NonEmptyString`), the step fails with a `SchemaError` before commit. The parent snapshot does not move, and no partial `.update()` on that rule survives.",
            },
            {
              lead: "Plan ordering at commit.",
              detail:
                "When the macrostep finishes, the kernel appends surviving `Send` intents to `decision.plan` after all `Stop` and `Start` (birth) intents, preserving the written order of your `.send()` calls.",
            },
            {
              lead: "Ordered durable delivery after commit.",
              detail:
                "Calling `.send()` does not synchronously step the child inside the parent's fold. Instead, the parent commits its own checkpoint and its outbound `Send` intent together. On `ClusterStatechartEngine`, the encoded `Birth` and every `Send` for that child are written to the same ordered outbox lane (`child/<childInstanceId>`) in the same SQL transaction as the parent checkpoint. Even if the runner dies right after commit, a successor delivers `Birth` first and then replays each `Send` in authored plan order. On `StatechartEngine.layerMemory`, `sendToChild` queues onto an ordered per-recipient lane (`send/<ref>`) and ensures the child has booted before submitting the event with `CommittedIntent` provenance.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because delivery happens after commit, the parent's `Handled` reply only confirms that the parent recorded the outbound mail. The child transitions in its own later commit, which you can inspect independently in its timeline.",
        },
      ],
    },
    {
      id: "singular-and-family-sends",
      heading: "Singular children, families, and mutation order",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Singular child sites (`.as("Renderer")` or an unaliased child reference) and family child sites (`.batch("Workers")` or `.each("Workers")`) differ in how you address the target and when you can omit the producer.',
        },
        { _tag: "Subheading", text: "Singular sends and newborn mail in `entry()`" },
        {
          _tag: "Paragraph",
          text: 'For a singular child, `.send(site.events.X, producer)` takes a producer (a callback, a `Query`, a `Query.fn`, or a callback returning a `Query`) that returns the exact constructor input of `X`. If `X` has no required fields (for example `Finish = Schema.TaggedStruct("Finish", {})` or a struct whose fields all have constructor defaults), you can omit the producer and write `.send(Renderer.events.Finish)`.',
        },
        {
          _tag: "Paragraph",
          text: "You can also send to a child inside `entry()` of the very state that spawns it.",
        },
        { _tag: "Code", language: "ts", filename: "entry-newborn-send.ts", expand: true, code: newborn },
        {
          _tag: "Paragraph",
          text: "For each newly entered state, the kernel installs the state's data, spawns its child state machines (singular, `.batch`, and `.each`) in `beforeEntry`, and then runs `entry()` actions before arming Activities and Timers in `afterEntry`. So `Renderer` already exists as a running member when `entry().send(...)` executes, and `decision.plan` emits `Start` before `Send` so the engine always creates the child before delivering `Render`.",
        },
        { _tag: "Subheading", text: "Addressing a family with `to(key, payload)` and `Send.to(key)`" },
        {
          _tag: "Paragraph",
          text: "A `.batch` or `.each` family can hold any number of keyed children, so Motive never guesses a recipient. Even when the child event is payloadless like `Finish`, a family `.send()` always requires a destination producer.",
        },
        {
          _tag: "Paragraph",
          text: "In a callback producer, Motive passes a typed `to` helper alongside `{ state, event, meta }`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { detail: "For an event with required fields, call `to(key, payload)`." },
            { detail: "For a default-constructible event, you can pass just `to(key)`." },
            {
              detail:
                "Inside a standalone `Query.gen` (where there is no callback argument), import `Send` from `@radiantops/motive` and return `Send.to(key)` for defaultable events, or wrap a `Query.gen` inside a callback `({ to }) => Query.gen(...)` (or return `{ key, input }`) when the event has required fields.",
            },
          ],
        },
        { _tag: "Code", language: "ts", filename: "family-mail.ts", expand: true, code: familyMail },
        { _tag: "Subheading", text: "Ordering `.send()` with `.update()` and `.each` reconciliation" },
        {
          _tag: "Paragraph",
          text: "Actions chained on a rule execute strictly in written order, and every `.update()` patches the in-memory state immediately so later actions on the same rule see the updated fields.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Read before you mutate.",
              detail:
                'In `DispatchNext` above, `.send()` reads `state.queue[0]` before `.update()` slices the first element off `queue`. If you reverse those two calls, `.send()` reads the post-update queue and sends to `"epub"` instead of `"pdf"` (or passes `undefined` on the last entry and fails with `ChildSendNeedsDestination`).',
            },
            {
              lead: "Watch out for `.each` key removal in the same macrostep.",
              detail:
                'In `BatchExport` above, `Workers` is a `.batch` family, so updating `queue` does not unmount `"pdf"`. If `Workers` were a dynamic `.each` family driven by `state.queue`, removing `"pdf"` from `state.queue` in the same step would trigger `.each` reconciliation during macrostep drain, cancelling `"pdf"` before commit. At commit finalization, the kernel checks every queued `Send` against the surviving cohort and rejects a send to a previously committed member that is no longer running with `SendTargetMustBeRunning`. With `.each`, keep the key in the mapping until the child finishes or remove it in a subsequent step.',
            },
          ],
        },
      ],
    },
    {
      id: "ref-fencing",
      heading: "Recipient ref fencing across replacement and settlement",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Every spawned child gets an opaque `ref` that records where and when it was created. The fields in order are `["Ref/v1", chartName, parentInstanceId, mountId, key ?? null, revision, microstep, ordinal, startId?]`.',
        },
        {
          _tag: "Paragraph",
          text: '`Identity.child(member)` takes that `ref` and the child’s retry `attempt`. It prefixes `child-` to the SHA-256 digest of the JSON tuple `["Child/v1", member.ref, member.attempt]`.',
        },
        {
          _tag: "Paragraph",
          text: "When a parent transition calls `.send(Renderer.events.Render, ...)`, the queued `Send` intent captures `member` at send time (including its exact `ref` and `attempt`). That captured `ref` is what fences late or stale mail.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Child replaced after commit.",
              detail:
                'Suppose step 2 handles `ExportDocument` and commits a `Send` envelope addressed to incarnation 1 (`ref` from step 1, instance ID `child-<hash1>`). Before that envelope is delivered, step 3 handles `Replace` (`on(Replace, Exporting).reenter()`). Step 3 records `Stop` for incarnation 1 and `Start` for incarnation 2 with a fresh `ref` (step 3) and a different instance ID (`child-<hash2>`). When the delayed envelope from step 2 is finally dispatched, it still names incarnation 1. It is never retargeted to incarnation 2. In `StatechartEngine.layerMemory`, `sendToChild` verifies both parent ownership (`owned(parent, member)`) and `child.head._tag === "Running"` and drops the stale envelope silently. On `ClusterStatechartEngine`, `child-<hash1>` is cancelled and fenced by ownership while `child-<hash2>` lives at a separate instance ID and never sees incarnation 1\'s mail.',
            },
            {
              lead: "Child already settled in place.",
              detail:
                'Suppose `Exporting` handles `Renderer.Done` targetlessly (`on(Renderer.Done)`) instead of moving to `Ready`. `Exporting` stays active and keeps the `Renderer` slot mounted with `status: "Settled"` so you can still inspect its final exit. If you send `ExportDocument` while the slot is settled, the kernel sees that `Renderer` is no longer `"Running"` and aborts the parent step before commit with `SendTargetMustBeRunning`. Re-enter `Exporting` (or transition out and back) if you want a fresh running child.',
            },
            {
              lead: "Child slot or family key is absent.",
              detail:
                "If the addressed family key is not mounted at all when `.send()` runs, the kernel aborts the parent step before commit with `ChildSendTargetMustExist`.",
            },
            {
              lead: "Direct client handles vs. parent `.send()`.",
              detail:
                "If application code outside the parent obtains a child client via `const child = yield* parent.child(Renderer)` and sends commands directly with `child.send.Render(...)`, that handle is likewise pinned to the child instance ID captured from the parent snapshot and never retargets across replacement. Sending through that client after the child has settled or been cancelled fails with `InstanceEnded` (while `parent.child(Renderer)` on an unmounted slot fails with `ChildClientTargetMustExist`).",
            },
          ],
        },
      ],
    },
    {
      id: "address",
      heading: "Addressing rules and child .send() diagnostics",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript checks the producer while you write the rule. `Statechart.make` checks where the child is mounted. The kernel checks the actual destination and payload before commit. If a check fails during the step, even earlier `.update()` patches on the same rule roll back. For a bad destination, `Kernel.step` throws a `Violation` and the simulator returns it as a failure. On an engine, look for its name in `StepDefect.law`.",
        },
        {
          _tag: "Paragraph",
          text: 'Try the same `BatchExport` with `.each` instead of `.batch`. Send to `"pdf"`, then settle it in place and try again. When you send to `"epub"` and drop it in the same step, watch both the queue and the parent sequence number.',
        },
        familyLab,
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "When it triggers", "How to fix"],
          rows: [
            [
              "`EventNeedsProducer`",
              "Compile time",
              "Calling `.send(Renderer.events.Render)` without a producer when `Render` has required fields.",
              "Pass a producer returning the exact fields of `Render`, or give all fields constructor defaults.",
            ],
            [
              "`FamilySendNeedsDestination`",
              "Compile time",
              "Calling `.send(Workers.events.Finish)` without a producer on a `.batch` or `.each` family, even when `Finish` is payloadless.",
              "Pass a destination producer using `({ to }) => to(key)` or `Send.to(key)`.",
            ],
            [
              "`ActionRequiresAncestorMount`",
              "Assembly (`Statechart.make`)",
              "Calling `.send(Renderer.events.X, ...)` from a state that is neither the state spawning `Renderer` nor one of its descendants (including calling from an ancestor above `Exporting`, an exclusive sibling, or a parallel peer).",
              "Move the `.send()` rule onto the mounting state or a descendant inside its lifetime.",
            ],
            [
              "`ChildSendNeedsDestination`",
              "Runtime (fold, before commit)",
              "A family `.send()` ran without a destination producer or the producer returned a value without a string `key` (for example `to(state.queue[0]!)` when `queue` was empty).",
              "Guard the rule so a valid string key exists, and return `to(key, payload)` for `Render` or `Send.to(key)` for `Finish`.",
            ],
            [
              "`ChildSendTargetMustExist`",
              "Runtime (fold, before commit)",
              "The addressed child slot or family key is not mounted in the current cohort when `.send()` runs (e.g., an unknown or already removed family key).",
              "Check membership first (for example via a guard or `Query.each(Workers)`) before sending to a dynamic key.",
            ],
            [
              "`SendTargetMustBeRunning`",
              "Runtime (fold, before commit)",
              'Either (1) the mounted child slot or family key already has status `"Settled"` or `"Retrying"` when `.send()` runs, or (2) a previously committed child was sent mail and then replaced, exited, or dropped by `.each` reconciliation in the same macrostep.',
              "Avoid sending to settled children (re-enter to spawn a replacement first), and do not replace or remove a committed child in the same macrostep that sends it mail.",
            ],
            [
              "`SchemaError`",
              "Runtime (fold, before commit)",
              "The produced payload fails validation against the child's accepted event schema (e.g., empty string for `Schema.NonEmptyString`).",
              "Validate or narrow the parent event / state fields so the produced child payload satisfies the child's schema.",
            ],
          ],
        },
        { _tag: "Subheading", text: "Re-entering before the first commit" },
        {
          _tag: "Paragraph",
          text: "`SendTargetMustBeRunning` behaves differently depending on whether the child already existed before the macrostep began.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Previously committed child replaced in the same macrostep.",
              detail:
                "Suppose `Exporting` is already active with `Renderer` #1 committed from step 1, and a rule both sends to `Renderer` and exits or re-enters `Exporting` in the same step (for example `on(Replace, Exporting).send(Renderer.events.Render, ...).reenter()`), or triggers an `always` edge that replaces `Renderer` #1 before the macrostep finishes. At `Workset.finish()`, the kernel sees that `Renderer` #1 existed in the pre-step snapshot (`this.initial`) and is no longer running in the post-step cohort, so it fails the step with `SendTargetMustBeRunning`. Nothing commits.",
            },
            {
              lead: "Newborn child replaced in the same macrostep.",
              detail:
                "Suppose a state spawns a child on entry, calls `entry().send(...)` in microstep 1, and an `always(...).reenter()` immediately re-enters the state in microstep 2 (for instance advancing from pass 1 to pass 2 during boot). Because `Delivery.ref` includes `microstep`, pass 1 and pass 2 get distinct `ref` values. Because pass 1 was never committed before this macrostep, `Workset.finish()` silently drops pass 1's vanished birth and its queued pass-1 send without throwing, leaving only pass 2's `Start` and pass 2's `Send` in `decision.plan`. The surviving child starts with pass 2 and receives only pass 2's mail.",
            },
          ],
        },
        { _tag: "Subheading", text: "Stale envelopes after commit" },
        {
          _tag: "Paragraph",
          text: "If step 2 commits a `Send` to `Renderer` #1 and step 3 replaces `Renderer` #1 with `Renderer` #2 while that envelope is still pending, neither step fails. The stale envelope is simply fenced at delivery time because its captured `ref` (and derived `child-...` instance ID) no longer matches the live child.",
        },
      ],
    },
  ],
})
