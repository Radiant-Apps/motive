import { envelopeLab, familyLab } from "../../demos/mail/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { exportMail, newborn, familyMail } from "./mailSources.js"
import local from "./charts/mail01.js"
import forward from "./charts/mail02.js"
import replace from "./charts/mail03.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "child-charts/child-mail-and-send",
  title: "Child mail and .send()",
  pageLayout: "reference",
  examplePrefix: "child-mail-and-send",
  deck: "An export can be `Handled` while the renderer is still `Waiting`. Use `.send()` to queue a command for a specific child, then follow it through delivery or replacement.",
  summary:
    "Send typed commands to a child or family member, follow the recipient through replacement, and diagnose failed sends before commit.",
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
    "Renderer.Done",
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
      headingAlias: "beat-1",
      heading: "Parent commands stay local by default",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each child state machine has its own mailbox and sequence number. Even if both state machines accept the same event, a command sent to the parent stays there unless a rule forwards it.",
        },
        {
          _tag: "Paragraph",
          text: "Click `ExportDocument` to queue `Render`, then deliver the envelope or replace the renderer first. Switch to “Parent only (no .send)” and try again to see what the bare `on(ExportDocument)` does.",
        },
        {
          _tag: "Paragraph",
          text: "Motive decides each step, and the lab controls when to hold or deliver mail so you can see how the engine keeps stale messages from reaching a replacement.",
        },
        envelopeLab,
        { _tag: "Code", language: "ts", filename: "export-mail.ts", expand: true, code: exportMail },
        {
          _tag: "Paragraph",
          text: "The parent names the child `Renderer` and sends `Renderer.events.Render`. Only events in the child's `accepts` list appear under `.events`. Namespaces carry through, as in `Renderer.events.Pipeline.Render`. A private event raised inside the child stays private.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Before commit, Motive checks the payload.",
              detail:
                "The producer must supply a valid `Render`. An empty `documentId` fails `Schema.NonEmptyString` with a `SchemaError`. The parent keeps its previous state and queues no mail.",
            },
            {
              lead: "The parent commits its changes and the envelope together.",
              detail:
                "A `Handled` reply confirms the parent step. Check the child's own timeline to see whether it handled `Render`.",
            },
            {
              lead: "Delivery waits for the child to start.",
              detail:
                "Both the memory engine and Cluster deliver commands to that child in the order you wrote the `.send()` calls. With durable storage, Cluster can resume pending delivery after a runner crash.",
            },
          ],
        },
      ],
    },
    {
      id: "singular-and-family-sends",
      headingAlias: "beat-2",
      heading: "Singular children, families, and mutation order",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'A single child, such as `RenderJobChart.as("Renderer")`, already has an address. For a `.batch` or `.each` family you also need a key.',
        },
        { _tag: "Subheading", text: "Sending to a newborn child in `entry()`" },
        {
          _tag: "Paragraph",
          text: "For `Render`, pass a producer that returns the exact constructor input. A callback, a `Query`, a `Query.fn`, or a callback returning a `Query` works. If the event has no required fields, you can omit the producer, as in `.send(Renderer.events.Finish)`.",
        },
        { _tag: "Code", language: "ts", filename: "entry-newborn-send.ts", expand: true, code: newborn },
        {
          _tag: "Paragraph",
          text: "Motive mounts `Renderer` before running the entry actions on `Exporting`. That gives `entry().send(...)` a recipient right away. The child starts before it receives `Render`.",
        },
        { _tag: "Subheading", text: "Addressing a family with `to(key, payload)` and `Send.to(key)`" },
        {
          _tag: "Paragraph",
          text: "A family always needs a destination producer. In a callback, use the supplied `to` helper. Return `to(key, payload)` for `Render`, or just `to(key)` for `Finish`. In a standalone `Query.gen`, import `Send` and return `Send.to(key)` for `Finish`.",
        },
        { _tag: "Code", language: "ts", filename: "family-mail.ts", expand: true, code: familyMail },
        { _tag: "Subheading", text: "Ordering `.send()` with `.update()` and `.each` reconciliation" },
        {
          _tag: "Paragraph",
          text: 'Actions run in written order. `DispatchNext` reads `state.queue[0]` before `.update()` removes it. Reverse those calls and the first command goes to `"epub"` instead of `"pdf"`. On the last item the producer gets `undefined` and the step fails with `ChildSendNeedsDestination`.',
        },
        {
          _tag: "Paragraph",
          text: 'The `.batch` roster stays fixed, so removing `"pdf"` from the queue leaves that child running. If `.each` tracks the queue, the same edit removes the recipient before commit. The send to that previously committed child fails with `SendTargetMustBeRunning`. Keep the key until the child finishes if it needs to process the command.',
        },
      ],
    },
    {
      id: "ref-fencing",
      headingAlias: "beat-3",
      heading: "Recipient ref fencing across replacement and settlement",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The envelope captures the `ref` and `attempt` that together identify one child instance. Replacing `Renderer` gives the slot a new `ref`. A retry keeps the same `ref` and increments `attempt`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Replace the child after commit.",
              detail:
                "In the first lab, step 2 queues `Render` for the child born in step 1. Step 3 replaces it. Deliver the old envelope and the new `RenderJob` stays in `Waiting` at sequence 1. Send a fresh command to reach it.",
            },
            {
              lead: "Leave a settled child in place.",
              detail:
                "If you use `on(Renderer.Done)` without a target, `Exporting` keeps the child's result. A new send to that slot fails with `SendTargetMustBeRunning`. Re-enter `Exporting` to start a fresh child.",
            },
            {
              lead: "Keep a child client.",
              detail:
                "A handle from `yield* parent.child(Renderer)` also stays with the original instance. A fresh send through it after that instance ends fails with `InstanceEnded`. Looking up an empty slot fails with `ChildClientTargetMustExist`.",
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
          text: "TypeScript checks the producer. `Statechart.make` checks the mount. At runtime, a bad destination or payload rolls back the whole parent step, including earlier updates. The simulator returns the destination violation as a failure. For an awaited send on the memory engine, look for its name in `StepDefect.law`. Cluster can wrap the violation in a `Cause` and omit `law`.",
        },
        {
          _tag: "Paragraph",
          text: 'Try `BatchExport` with `.each` instead of `.batch`. Send to `"pdf"`, settle it, then try again. Watch the queue and parent sequence when you send to `"epub"` and drop it in the same step.',
        },
        familyLab,
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "When it triggers", "How to fix"],
          rows: [
            [
              "`EventNeedsProducer`",
              "Compile time",
              "The send omits a producer for a required payload, as in `.send(Renderer.events.Render)`.",
              "Supply the required fields or give them constructor defaults.",
            ],
            [
              "`FamilySendNeedsDestination`",
              "Compile time",
              "A family send omits the producer, even for an event like `Finish`.",
              "Return `to(key)` or `Send.to(key)` for `Finish`.",
            ],
            [
              "`ActionRequiresAncestorMount`",
              "Assembly",
              "Neither the rule’s state nor an ancestor spawns this child.",
              "Move the rule to the mounting state or a descendant.",
            ],
            [
              "`ChildSendNeedsDestination`",
              "Before commit",
              "The family send lacks a string key, for example when the queue is empty.",
              "Guard against an empty queue and return `to(key, payload)`.",
            ],
            [
              "`ChildSendTargetMustExist`",
              "Before commit",
              "The slot or family key is absent when `.send()` runs.",
              "Check membership with `Query.each(Workers)` or send from the mounting state's `entry()`.",
            ],
            [
              "`SendTargetMustBeRunning`",
              "Before commit",
              "The child is settled or retrying, or the step removes a previously committed recipient after the send.",
              "Send to a running child and keep it mounted through commit.",
            ],
            [
              "`SchemaError`",
              "Before commit",
              "The payload fails the child's schema, such as an empty `documentId`.",
              "Check the parent's input against `Schema.NonEmptyString`.",
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "When does re-entry remove the recipient?",
          text: "With `on(Replace, Exporting).send(Renderer.events.Finish).reenter()`, exiting `Exporting` unmounts `Renderer` before the send runs. That fails immediately with `ChildSendTargetMustExist`. If you send to a committed child first and a later `always` transition replaces it in the same step, the final check fails with `SendTargetMustBeRunning`.\n\nIf a child is born and replaced before its first commit, its birth and queued mail disappear together. Only the surviving child gets its own mail.",
        },
      ],
    },
  ],
})

// Keep existing Playground URLs independent of the reference page's section anchors.
export const childMailAndSend: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "child-mail-and-send-01",
      title: "Child mail and .send() · Parent commands stay local by default",
      chart: local,
      sourceCode: sources.mail01,
      summary: "Send ExportDocument with a document ID and inspect the parent step in the trace.",
    },
    {
      id: "child-mail-and-send-02",
      title: "Child mail and .send() · Send a typed command to the child",
      chart: forward,
      sourceCode: sources.mail02,
      summary: "In the source, follow `ExportDocument` to `.send(Renderer.events.Render, ...)`.",
    },
    {
      id: "child-mail-and-send-03",
      title: "Child mail and .send() · Fence stale mail after child replacement",
      chart: replace,
      sourceCode: sources.mail03,
      summary: "Send ExportDocument, then Replace. Compare the renderer before and after re-entry.",
    },
  ].map((example) => ({
    ...example,
    lessonId: lesson.id,
    filename: "child-mail-and-send.ts",
    mode: "browser",
  })),
}
