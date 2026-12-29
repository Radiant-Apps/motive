import { queryGenExplorable } from "../../demos/QueryGenExplorable.js"
import { invoiceExample, siblingExample } from "../../demos/queryGen/examples.js"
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
  deck: "Write synchronous, pure multi-state reads with Query.gen, accumulate strict, optional, and event requirements in Query.Of, and reuse one query across selections, guards, producers, and updates.",
  summary:
    "How Query.gen differs from Effect.gen, how yielded state, optional, event, and nested subquery instructions accumulate Query.Of<A, S, O, C, E>, where one query can plug in, and why invalid sibling reads fail at compile time.",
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
      id: "query-gen-vs-effect-gen",
      heading: "How Query.gen compares to Effect.gen",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Query.gen` borrows `Effect.gen`'s generator ergonomics so you can read several active states linearly instead of nesting callbacks, but it models a different kind of computation. An `Effect.Effect<A, E, R>` can suspend across I/O, fail through a typed error channel `E`, interrupt, retry, or pull services from `R`. A `Query.Of<A, S, O, C, E>` is strictly synchronous, pure, and lazy: it describes a deterministic read against one already-committed snapshot or one in-flight transition microstep.",
        },
        {
          _tag: "Paragraph",
          text: "That purity is what makes a state machine's decision step atomic and replayable. A guard, transition producer, or `.update(...)` callback runs inside the synchronous step fold before commit, so it cannot await a database call or perform side effects. Put I/O, retries, and external service lookups in an Activity or in the `Effect.gen` program around `client.read(...)`; keep `Query.gen` for deriving facts from the machine's current state and triggering event.",
        },
        {
          _tag: "Paragraph",
          text: "Like `Effect.gen`, calling `Query.gen(function* () { ... })` does not execute the generator body. Chart assembly never runs your generator either. `Query.gen` returns a lightweight `Query.Of` object with a `.run(resolve)` driver that steps through the generator synchronously each time a selection or transition evaluates it. Every yielded item implements `[Symbol.iterator]()` returning a typed `Query.Instruction<A, S, O, E>`, so TypeScript infers the exact read requirements directly from the generator's `yield*` expressions without executing a single line of user code.",
        },
        {
          _tag: "Table",
          headers: ["Dimension", "Effect.gen", "Query.gen"],
          rows: [
            [
              "Execution",
              "Async or sync fiber; can suspend, retry, interrupt, and acquire scoped resources",
              "Strictly synchronous and pure against one snapshot or transition microstep",
            ],
            [
              "Type channels",
              "Effect<A, E, R> (success, modeled error, service requirements)",
              "Query.Of<A, S, O, C, E> (result, strict reads, optional reads, context, event reads)",
            ],
            [
              "What yield* accepts",
              "Effects, Tags, Layers, Options, Results, and other yieldables",
              "State classes, Query helpers (option, event, substate, substates, compound, parallel, each, ancestry), and other Queries",
            ],
            [
              "Failure model",
              "Typed failure channel E plus defects",
              "No modeled error channel; invalid reads are rejected at compile time (and throw a defect if bypassed)",
            ],
            [
              "When it runs",
              "When executed by a Runtime",
              "Lazily on Selection.option, client.read / observe, or during a transition guard, producer, or update",
            ],
          ],
        },
      ],
    },
    {
      id: "accumulating-requirements",
      heading: "How yield* accumulates Query.Of<A, S, O, C, E>",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Query.gen` has the signature `gen<Y extends Step, A>(make: () => Generator<Y, A, unknown>): Query.Of<A, StrictReadsOf<Y>, OptionalReadsOf<Y>, unknown, EventReadsOf<Y>>`. TypeScript computes `Y` as the union of every instruction yielded anywhere inside the generator body, then projects that union into four independent channels on the returned `Query.Of`: the return type `A`, strict state or family reads `S`, optional state or family reads `O`, and triggering event reads `E` (with `C` carrying context in combinators).",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "yield* State (strict read -> S)",
              detail:
                "Every state class implements Symbol.iterator yielding a strict instruction for its own metadata. Reading (yield* Invoice).limit adds Invoice to S and returns the decoded Invoice instance directly.",
            },
            {
              lead: "yield* Query.option(State) (optional read -> O)",
              detail:
                "Moves the read into O instead of S and returns Option<DataOf<State>>. The state must still belong to the chart, but it does not need to be provably active at the anchor. Query.option also wraps family sites, hierarchy helpers (substate, substates, compound, parallel), and recursive depth reads.",
            },
            {
              lead: "yield* Query.event(EventSchema) (event read -> E)",
              detail:
                "Adds { accepts: Members<E> } to E and returns the decoded triggering event. Passing a tuple such as Query.event([Approve, Hold]) accepts either trigger. Combining separate reads of two disjoint events in one generator narrows E to an impossible intersection that no rule can satisfy.",
            },
            {
              lead: "yield* subquery (nested Query -> S | O | E)",
              detail:
                "Because every Query.Of implements Symbol.iterator, yielding another Query.gen, a called Query.fn, or a composed query runs that subquery on the same reader and merges all three of its requirement channels (S, O, and E) into the enclosing generator automatically.",
            },
            {
              lead: "Hierarchy, family, and ancestry helpers",
              detail:
                "Query.substate(C), Query.substates(P), Query.compound(C), Query.parallel(P), and Query.each(family) add their owner to S (or O when wrapped in Query.option). Query.instanceId, Query.rootInstanceId, Query.ancestry, and Query.ancestryDepth require no state reads (S = never, O = never, E = never).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Watch two TypeScript rules when branching inside `Query.gen`. First, TypeScript unions every `yield*` across all `if` and `else` paths statically: if an unreachable branch contains `yield* Blocked`, `Blocked` still enters `S` and must be provably active wherever the query is placed. Second, checking `Option.isSome(blocked)` at runtime narrows `blocked.value`, but it does not prove `Blocked` active to the type checker for a later strict `yield* Blocked`. Read the fields straight off `blocked.value` instead of re-yielding `Blocked` strictly.",
        },
      ],
    },
    {
      id: "reuse-everywhere",
      heading: "One Query.gen across selections, guards, producers, and updates",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because `Query.gen` returns a plain, immutable `Query.Of` value, you define a domain calculation once and plug the exact same value into every consumer that needs it. Selections (`chart.at(S).select(q)` and `chart.when(g).select(q)`), transition guards (`.when(q)` and `Guard.and(Guard.active(S), q)`), target entry producers (`on(E, Target, q)` and multi-target pair lists `[[Parent, qParent], [Child, qChild]]`), and `.update(S, q)` actions all accept a `Query.Of` directly.",
        },
        {
          _tag: "Paragraph",
          text: "In the `Invoice` machine below, `remainingBudget` is a small subquery yielded by both `canApprove` and `approvalRecord`. `canApprove` runs both as the `Approve` transition guard and as a live selection; `approvalRecord` runs both as the `Approved` transition producer and as a live preview selection; `nextDraftTotals` combines `Query.event(AddLine)` with a strict `Drafting` read inside `.update(Drafting, nextDraftTotals)`; and `reviewStatus` anchors higher up on `Reviewing` by reading `Blocked` and `Drafting` through `Query.option`.",
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "invoice-query-gen.ts",
          code: invoiceExample,
          caption:
            "`remainingBudget` composes into `canApprove` (guard + selection) and `approvalRecord` (producer + selection), `nextDraftTotals` reads `Query.event(AddLine)` inside `.update(...)`, and `reviewStatus` uses `Query.option` so it can anchor on `Reviewing`.",
        },
        {
          _tag: "Paragraph",
          text: "Event reads are checked against placement too. `nextDraftTotals` compiles inside `on(AddLine).update(Drafting, nextDraftTotals)` because the rule's trigger is `AddLine`. Placing it on `on(Hold, ...)`, inside `always(...)`, `entry()`, `exit()`, `HistoryDefault`, or any snapshot `.select(...)` fails at compile time with `QueryEventMustMatchTrigger` because no `AddLine` event exists there.",
        },
        {
          _tag: "Explorable",
          ...queryGenExplorable,
          outcome:
            'Clicking AddLine (+$350) runs nextDraftTotals via .update(Drafting, nextDraftTotals). Once subtotal reaches $1100 (over the $1000 limit), selectCanApprove turns Option.some(false) and Approve returns Refused because the same canApprove query guards the transition. Sending Hold moves to Blocked where reviewStatus branches onto Option.some(Blocked), blockedReason anchored at Blocked returns Option.some("Missing PO"), and strict Drafting queries return Option.none(). Sending Resume restores Drafting at $450 so Approve commits Approved using approvalRecord as its producer. Anchoring blockedReason at Drafting or canApprove at Blocked is rejected at compile time with StrictReadMustBeProvablyActive, and anchoring nextDraftTotals in any selection is rejected with QueryEventMustMatchTrigger.',
        },
      ],
    },
    {
      id: "inactive-sibling-reads",
      heading: "What happens when you yield an inactive sibling",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Inside a compound parent like `Reviewing`, its children `Drafting` and `Blocked` are mutually exclusive: whenever `Drafting` is active, `Blocked` cannot be. If a `Query.gen` yields `Blocked` strictly (`yield* Blocked`) and you anchor it at `Drafting` (or use it in a rule on `Drafting`), TypeScript computes the set of states provably active from `Drafting` (ancestors `Invoice`, `Reviewing`, and `Drafting` itself, plus any mandatory parallel peers or single-child compounds, stopping at choices). Because `Blocked` is not in that set, compilation fails immediately at the `.select(...)`, `.when(...)`, producer, or `.update(...)` call site with `StrictReadMustBeProvablyActive<"Blocked", Phase>`.',
        },
        {
          _tag: "Code",
          language: "ts",
          expand: true,
          filename: "query-gen-sibling.ts",
          code: siblingExample,
          caption:
            '`blockedReason` is valid when anchored at `Blocked`. Uncomment the last line: `Drafting` and `Blocked` are mutually exclusive siblings, so TypeScript rejects the strict read at `.select(...)` with `StrictReadMustBeProvablyActive<"Blocked", "perspective">`.',
        },
        {
          _tag: "Paragraph",
          text: "The diagnostic names both the unproven state tag and the phase where the check ran, so you know immediately how to fix it:",
        },
        {
          _tag: "Table",
          headers: ["Invalid placement", "Diagnostic", "How to fix"],
          rows: [
            [
              "Anchor blockedReason at sibling Drafting or parent Reviewing",
              '`StrictReadMustBeProvablyActive<"Blocked", "perspective">`',
              "Anchor at Blocked, or read Blocked through Query.option(Blocked)",
            ],
            [
              "Use canApprove in a rule on Reviewing without proving Drafting active",
              '`StrictReadMustBeProvablyActive<"Drafting", "rule">`',
              "Move the rule onto Drafting, or guard with Guard.and(Guard.active(Drafting), canApprove)",
            ],
            [
              "Place an action that reads Drafting before .when(Guard.active(Drafting))",
              '`StrictReadMustBeProvablyActive<"Drafting", "rule, before any later .when">`',
              "Put .when(...) before the action that relies on its proof",
            ],
            [
              "Yield a state class from another chart (strict or via Query.option)",
              "ReadMustBelongToChart<Tag>",
              "Read only states mounted in this chart, qualifying repeated component placements",
            ],
            [
              "Pass nextDraftTotals (yields Query.event(AddLine)) to .select(...) or on(Hold)",
              "QueryEventMustMatchTrigger",
              "Keep Query.event reads inside matching eventful rules; use Query.fn for call-site arguments in selections",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two runtime boundaries are worth knowing when types are bypassed or during parallel entry. If you erase types with a cast and evaluate a strict read against an inactive state, `Selection.option` / `Query.evaluateSnapshot` throws `SnapshotStrictReadRequiresActiveState` and a transition step throws `StrictReadRequiresActiveState`. Inside a parallel state's `entry()` action, regions enter in declaration order, so a strict read of a later sibling during the earlier sibling's entry can compile yet fail at birth with `StrictReadRequiresActiveState`; use `Query.option(...)` there or move the read to the later region's entry.",
        },
        {
          _tag: "Paragraph",
          text: "Need to pass call-site arguments (like a threshold or carrier name) into a generator query without storing them in state? Continue with [Query.fn](/docs/data-and-queries/query-fn). Want to combine existing queries into tuples, records, or piped transforms without writing a generator? See [Composing Queries](/docs/data-and-queries/composing-queries). For strict versus optional reads across component placements and branded states, see [Typestate Queries](/docs/data-and-queries/query-option), and for guard proof threading, see [Guards](/docs/events-and-transitions/guards).",
        },
      ],
    },
  ],
})
