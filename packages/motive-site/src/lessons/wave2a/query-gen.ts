import { queryGenExplorable } from "../../demos/QueryGenExplorable.js"
import { comparisonExample, invoiceExample, siblingExample } from "../../demos/queryGen/examples.js"
import { Selection } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { defineLesson, demonstration, excerpt } from "../authoring.js"
import { action, evidence, experiment, readout } from "../runtime.js"
import { FinishPacking, PackingListChart, start } from "./charts/warehouse.js"
import { sources } from "./sources.js"

// Query.fn and Composing Queries still share the warehouse chart.
const chart = excerpt(sources.warehouse, "import", "const packingList =")
export function warehouseExample(
  from: string,
  until: string | undefined,
  selections: Readonly<Record<string, Selection.Of<typeof PackingListChart, unknown>>>,
) {
  const source = excerpt(sources.warehouse, from, until)
  const createRuntime = experiment(
    () => Effect.runSync(start),
    (run) =>
      evidence(
        run,
        [action("FinishPacking")],
        Object.keys(selections).map((name) => {
          const result = Selection.option(selections[name]!, run.snapshot)
          if (Option.isNone(result)) return readout(name, "None")
          const value = typeof result.value === "string" ? result.value : JSON.stringify(result.value)
          return readout(name, "Some(" + value + ")", "active")
        }),
      ),
    (run) => Result.getOrThrow(run.send(FinishPacking.make({}))),
  )
  return { ...demonstration(PackingListChart, createRuntime), source, program: chart + "\n\n" + source }
}

export const queryGen = defineLesson({
  id: "data-and-queries/query-gen",
  title: "Query.gen",
  pageLayout: "reference",
  examplePrefix: "query-gen",
  deck: "Use `yield*` to read several states in one query.",
  summary:
    "Compare Query.gen with nested Query.zipWith calls, try an invoice approval, and see how TypeScript checks strict, optional, and event reads.",
  keywords: [
    "Query.gen",
    "Effect.gen",
    "synchronous",
    "pure",
    "yield*",
    "Query.Of",
    "Query.option",
    "Query.event",
    "strict read",
    "subquery",
    "guard",
    "producer",
    "update",
    "sibling",
  ],
  symbols: [
    "Query.gen",
    "Query.Of",
    "Query.option",
    "Query.event",
    "Query.substate",
    "Query.substates",
    "Query.compound",
    "Query.parallel",
    "Query.each",
    "Query.ResultOf",
    "Query.StrictReadsOf",
    "Query.OptionalReadsOf",
    "Query.EventReadsOf",
    "Selection.option",
    "chart.at",
  ],
  diagnostics: [
    "StrictReadMustBeProvablyActive",
    "ReadMustBelongToChart",
    "QueryEventMustMatchTrigger",
    "SnapshotStrictReadRequiresActiveState",
    "StrictReadRequiresActiveState",
  ],
  beats: [],
  exercises: [],
  opening: [],
  proseSections: [
    {
      id: "reuse-everywhere",
      heading: "Can this invoice be approved?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Approval requires at least one line and a subtotal within the limit. Here’s the same check with `Query.gen` and nested `Query.zipWith` calls.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "approval.ts",
          code: comparisonExample,
        },
        {
          _tag: "Paragraph",
          text: "Click `AddLine` twice, then `Approve`. Watch `canApprove` as both a selection and a guard.",
        },
        {
          _tag: "Explorable",
          ...queryGenExplorable,
          outcome:
            'Clicking AddLine (+$350) runs nextDraftTotals via .update(Drafting, nextDraftTotals). Once subtotal reaches $1100 (over the $1000 limit), selectCanApprove turns Option.some(false) and Approve returns Refused because the same canApprove query guards the transition. Sending Hold moves to Blocked where reviewStatus branches onto Option.some(Blocked), blockedReason anchored at Blocked returns Option.some("Missing PO"), and selections anchored at Drafting return Option.none(). Sending Resume re-enters Drafting at $450 so Approve commits Approved using approvalRecord as its producer. Anchoring blockedReason at Drafting or canApprove at Blocked is rejected at compile time with StrictReadMustBeProvablyActive, and anchoring nextDraftTotals in any selection is rejected with QueryEventMustMatchTrigger.',
        },
        {
          _tag: "Code",
          language: "ts",
          expand: false,
          filename: "invoice-query-gen.ts",
          code: invoiceExample,
        },
        {
          _tag: "Paragraph",
          text: "In `invoice-query-gen.ts`, `limit` reads `Invoice`, while `subtotal` and `lineCount` read `Drafting`. The rule `on(Approve, Approved, approvalRecord).when(canApprove)` pairs a guard with a producer. When the guard passes, the producer builds the same record you can preview at `Drafting`.",
        },
      ],
    },
    {
      id: "query-gen-vs-effect-gen",
      heading: "How Query.gen compares to Effect.gen",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Calling `Query.gen` creates a lazy query. Each time a selection or rule evaluates it, the driver runs the generator synchronously against one snapshot or step, without Effect scheduling or waiting for I/O.",
        },
        {
          _tag: "Table",
          headers: ["Comparison", "`Effect.gen`", "`Query.gen`"],
          rows: [
            [
              "What you can `yield*`",
              "Effects and service keys created with `Context.Service`",
              "Readable state classes, reads such as `Query.option` and `Query.event`, and other queries",
            ],
            [
              "Result type",
              "`Effect.Effect<A, E, R>` tracks success, modeled errors and required services.",
              "`Query.Of<A, S, O, C, E>` tracks the result, strict reads, optional reads, context and event reads.",
            ],
            [
              "Execution",
              "A fiber can suspend, retry or be interrupted.",
              "The driver resolves each read and passes its value back to the generator immediately.",
            ],
            [
              "Failure",
              "`E` describes modeled failures. Defects are also possible.",
              "`E` describes event requirements. There is no modeled error channel.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep queries, guards, producers and updates pure. JavaScript still lets a callback change external state, and refusing a transition cannot undo that change. Put I/O in an activity or in the `Effect.gen` program around `client.read`.",
        },
      ],
    },
    {
      id: "accumulating-requirements",
      heading: "How yield* accumulates requirements",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In `Query.Of<A, S, O, C, E>`, the generator’s return value determines `A` and `Query.gen` leaves the context `C` as `unknown`. TypeScript collects the instructions from every branch, even if only one branch runs.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`yield* State` → strict reads (`S`)",
              detail:
                "A readable state class implements `[Symbol.iterator]()`. Its iterator yields a non-iterable strict read instruction and returns the decoded state instance when the driver supplies it. For example, `yield* Invoice` gives you an `Invoice`, and `(yield* Invoice).limit` gives you a `number`. History classes have no iterator.",
            },
            {
              lead: "`yield* Query.option(State)` → optional reads (`O`)",
              detail:
                "The state must belong to the chart, but it can be inactive. With `const blocked = yield* Query.option(Blocked)`, check `Option.isSome(blocked)` and read `blocked.value.reason`. The check narrows the value without proving a later strict `yield* Blocked` safe.",
            },
            {
              lead: "`yield* Query.event(A)` → event reads (`E`)",
              detail:
                "You get the decoded trigger. `Query.event([A, B])` adds one requirement accepting either event. Separate reads of `Query.event(A)` and `Query.event(B)` add a union of requirements to `E`. A rule must satisfy every requirement in that union, so disjoint events leave no valid trigger.",
            },
            {
              lead: "`yield* subquery` → `S`, `O` and `E`",
              detail:
                "A nested query uses the same reader and contributes all its requirements. For example, `canApprove` reads `Drafting` directly and needs `Invoice` too because it yields `remainingBudget`.",
            },
            {
              lead: "Hierarchy and family reads",
              detail:
                "`Query.substate`, `Query.substates`, `Query.compound` and `Query.parallel` add the parent state to `S`. For a family of type `F`, `Query.each(family)` adds `FamilyFact<F>` to `S`. Motive checks ownership separately. Wrapping these reads in `Query.option` puts the requirement in `O`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "`nextDraftTotals` reads `Query.event(AddLine)`, so it fits `on(AddLine).update(Drafting, nextDraftTotals)`. Neither `on(Hold)` nor a snapshot selection supplies that trigger. If you bypass the type check with a cast, the event reader can return the actual trigger without checking its schema again.",
        },
      ],
    },
    {
      id: "inactive-sibling-reads",
      heading: "What happens when you yield an inactive sibling",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Reviewing` has two mutually exclusive children. At `Drafting`, you can count on `Drafting` and its ancestors, `Reviewing` and `Invoice`. A strict read of its sibling `Blocked` fails the type check at `.select(...)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "query-gen-sibling.ts",
          code: siblingExample,
          caption:
            "Uncomment the last line to see the error. With the valid anchor, `Selection.option` returns `Option.none()` while `Blocked` is inactive and the reason inside `Option.some` while it is active.",
        },
        {
          _tag: "Table",
          headers: ["Invalid placement", "Diagnostic", "How to fix"],
          rows: [
            [
              "Select `blockedReason` at `Drafting` or `Reviewing`.",
              '`StrictReadMustBeProvablyActive<"Blocked", "perspective">`',
              "Select at `Blocked` or read `Query.option(Blocked)`.",
            ],
            [
              "Use `canApprove` on `Reviewing` without proving `Drafting` active.",
              '`StrictReadMustBeProvablyActive<"Drafting", "rule">`',
              "Move the rule to `Drafting` or use `Guard.and(Guard.active(Drafting), canApprove)`.",
            ],
            [
              "Read `Drafting` in an action before `.when(Guard.active(Drafting))`.",
              '`StrictReadMustBeProvablyActive<"Drafting", "rule, before any later .when">`',
              "Put `.when(...)` before the action that needs its proof.",
            ],
            [
              "Read a foreign state directly or with `Query.option`.",
              "`ReadMustBelongToChart<Tag>`",
              "Use a state mounted in this chart. Qualify repeated component placements.",
            ],
            [
              "Pass `nextDraftTotals` to `.select(...)` or `on(Hold)`.",
              "`QueryEventMustMatchTrigger`",
              "Use the query in an `AddLine` rule. A selection has no triggering event.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If a strict read actually runs while its state is inactive, it raises `SnapshotStrictReadRequiresActiveState` in a snapshot or `StrictReadRequiresActiveState` during a step. This can happen even in typed code during parallel entry. Regions enter in order, so an earlier region’s `entry()` can run before a later region has data. Use `Query.option` there or move the read to the later region.",
        },
        {
          _tag: "Paragraph",
          text: "Use [Query.fn](/docs/data-and-queries/query-fn) to pass arguments or [Composing Queries](/docs/data-and-queries/composing-queries) to combine results. See [Typestate Queries](/docs/data-and-queries/query-option) for optional reads and [Guards](/docs/events-and-transitions/guards) for proofs of activation.",
        },
      ],
    },
  ],
})
