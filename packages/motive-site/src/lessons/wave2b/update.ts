import { boundaryLab, comparison, orderLab } from "../../demos/update/Explorables.js"
import * as examples from "../../demos/update/programs.js"
import { defineLesson } from "../authoring.js"

const deck =
  "Change fields on an active state without exiting it, losing its other fields, or resetting the timers and activities mounted on it."
export const update = defineLesson({
  id: "actions/update",
  title: ".update",
  pageLayout: "reference",
  examplePrefix: "update",
  deck,
  summary: deck,
  keywords: [
    "Incident",
    "Reassign",
    "Mitigating",
    "patch",
    "revision",
    "order",
    "rollback",
    "BumpSeverity",
  ],
  symbols: [".update", "target", "Query.gen", "Guard.active", ".restart", ".reenter"],
  diagnostics: [
    "ExactConstructorInputRequired",
    "InvalidStatePatch",
    "UpdateTargetMustBelongToChart",
    "UpdateTargetMustBeActive",
    "UpdateTargetMustRemainActive",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "incident",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Throughout this page, we will use an `Incident` state machine with an `Incident` parent state (holding `owner`, `previousOwner`, `severity`, `revision`, and `lastNote`) and child states `Triaging`, `Mitigating` (which holds a `runbook` and arms a `CheckInTimer`), `Escalated`, and `Resolved`.",
        },
      ],
    },
    {
      id: "explicit-patching",
      heading: "Handling an event does not copy fields",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A bare targetless handler like `on(Reassign)` matches the event, stops ancestor lookup, and commits `Handled`. It does not copy matching field names from the event onto the state, even when both `Reassign` and `Incident` have an `owner` field. If you want an event to change state data, you say so explicitly with `.update(TargetState, producer)`.",
        },
        comparison,
        examples.explicit,
        {
          _tag: "Paragraph",
          text: "Under the hood, `.update(...)` takes the current fields of `TargetState`, merges only the keys your callback returns (`{ ...target, ...patch }`), and constructs a new frozen instance of `TargetState`. Every field you omit stays as it was: `previousOwner`, `severity`, `revision`, and `lastNote` are all preserved.",
        },
        {
          _tag: "Paragraph",
          text: "Just as important: `.update(...)` does not exit or re-enter `TargetState`. If `Mitigating` has a 15-minute `CheckInTimer` running and you patch `Incident.owner` (or patch `Mitigating.runbook` in place), that timer keeps its original committed deadline and any running activities stay alive. Compare that with `.reenter()`:",
        },
        {
          _tag: "Table",
          headers: ["Need", "Rule form", "What happens to fields and mounted work"],
          rows: [
            [
              "Mutate one or more fields in place",
              "`on(Reassign).update(Mitigating, ({ event }) => ({ runbook: event.runbook }))`",
              "Patches declared fields only. Omitted fields survive. Mounted timers and activities keep running.",
            ],
            [
              "Reset the state and its lifetime",
              "`on(Reassign, Mitigating, ({ event }) => ({ runbook: event.runbook })).reenter()`",
              "Exits `Mitigating`, cancels its `CheckInTimer`, constructs fresh state data, runs `entry()`, and arms a new timer.",
            ],
          ],
        },
      ],
    },
    {
      id: "chaining-updates",
      heading: "Sequential .update() calls see earlier patches",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Actions on a rule execute strictly in written order. As soon as one `.update(...)` finishes, Motive writes the newly validated state instance into the in-progress step data. Every action that comes after it in the same chain reads that updated value immediately.",
        },
        {
          _tag: "Paragraph",
          text: "That makes the order of chained `.update(...)` calls matter. Suppose `Reassign` needs to save the outgoing owner into `previousOwner`, bump `revision`, and set the new `owner`.",
        },
        examples.order,
        {
          _tag: "Paragraph",
          text: 'Starting from `{ owner: "alex", previousOwner: "", revision: 0 }` and sending `Reassign({ owner: "maya" })`:',
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Order A",
              detail:
                'writes `previousOwner: "alex"` and `revision: 1`, then overwrites `owner` with `"maya"`. You end up with `{ owner: "maya", previousOwner: "alex", revision: 1 }`.',
            },
            {
              lead: "Order B",
              detail:
                'overwrites `owner` with `"maya"` first. By the time the second `.update(...)` runs, `target.owner` is already `"maya"`, so you end up with `{ owner: "maya", previousOwner: "maya", revision: 1 }` and lose the prior owner.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The same rule holds for every other action chained after `.update(...)` in the same action list:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`.restart(Timer)`:",
              detail:
                "Re-evaluates a singular timer's input producer against the patched state before computing its new deadline. If `CheckInTimer` reads `(yield* Incident).severity`, chaining `.update(Incident, ...).restart(CheckInTimer)` picks up the new severity right away without re-entering `Mitigating`.",
            },
            {
              lead: "`.cancel(...)` and `.restart(...)` on open `.each` families:",
              detail: "Selector callbacks and Queries read the already-patched state.",
            },
            {
              lead: "`.acknowledge(...)`, `.emit(...)`, `.raise(...)`, and `.send(...)`:",
              detail:
                "Their producers read the patched state (via `state` when you updated the acting state, or via `Query.gen` reading `yield* TargetState` when you updated an ancestor).",
            },
            {
              lead: "Entry producers on targeted transitions:",
              detail:
                "On a transition that moves to a new child state, transition actions run before entry producers are evaluated, so entry producers see any `.update(...)` patches applied to retained ancestors (as well as any `exit()` patches from departing states).",
            },
          ],
        },
        orderLab,
      ],
    },
    {
      id: "patch-owner",
      heading: "Which states can .update() patch",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.update(TargetState, producer)` can only patch a state that is **guaranteed active** at the acting state and **stays active** after the transition completes. In practice, that means:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "The acting state itself (on a targetless handler, or an internal transition that retains it).",
            },
            { detail: "Any ancestor of the acting state that stays active across the transition." },
            {
              detail:
                "Any state structurally guaranteed to be active alongside the acting state (such as a mandatory sibling region in an enclosing `Parallel` state, or the sole child of a single-child `Compound`), as long as the transition does not exit it.",
            },
          ],
          ordered: true,
        },
        {
          _tag: "Paragraph",
          text: "If you need mutable fields that outlive child transitions, store them on the shared ancestor (`Incident`) rather than on a leaf (`Mitigating`).",
        },
        { _tag: "Subheading", text: "`state` vs `target` when patching an ancestor" },
        {
          _tag: "Paragraph",
          text: "When a child state patches an ancestor, the callback receives both `state` and `target` (alongside `event` and `meta`):",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`state`",
              detail:
                "is the acting state that declared the rule (`Mitigating`), giving you its fields directly.",
            },
            {
              lead: "`target`",
              detail:
                "is the state passed as the first argument to `.update(...)` (`Incident`), reflecting any earlier patches in the same action chain.",
            },
          ],
        },
        examples.escalate,
        {
          _tag: "Paragraph",
          text: "Here `Escalate` leaves `Mitigating` and enters `Escalated`, while `Incident` stays active as the transition domain. `state.runbook` comes from the departing `Mitigating` state, and `target.owner` / `target.revision` come from `Incident`. When a state updates itself, `state` and `target` refer to the same state.",
        },
        { _tag: "Subheading", text: "Patching an exiting state fails (`UpdateTargetMustRemainActive`)" },
        {
          _tag: "Paragraph",
          text: "You cannot patch a state that the transition is about to exit. TypeScript and chart assembly both reject it with `UpdateTargetMustRemainActive`:",
        },
        examples.exit,
        {
          _tag: "Paragraph",
          text: "There is one case that only surfaces at runtime: in a `Parallel` state, two sibling regions can both react to the same event. If one region takes a transition that exits the enclosing `Parallel` while a peer runs a targetless `.update(...)` on its own departing region, each rule looks valid in isolation, so assembly allows it. At runtime, Motive runs exits before transition actions, sees that the update target is in the exit set, throws `UpdateTargetMustRemainActive`, and rolls back the step so the prior snapshot stays intact.",
        },
        { _tag: "Subheading", text: "`Guard.active(Child)` proves reads, not writes" },
        {
          _tag: "Paragraph",
          text: "A common surprise is trying to guard a parent rule with `Guard.active(Mitigating)` and then patch `Mitigating` from the parent. That fails typechecking and assembly with `UpdateTargetMustBeActive`.",
        },
        {
          _tag: "Paragraph",
          text: "`Guard.active(Child)` expands the **read proof** for guards and actions that come after `.when(...)`, so your patch Query can strictly read `yield* Mitigating`. It does **not** authorize passing `Mitigating` as the first argument to `.update(...)`:",
        },
        examples.guard,
        {
          _tag: "Paragraph",
          text: "Two details to keep in mind here: put `.when(...)` **before** `.update(...)` so the action receives the guard's read proof, and if you need to mutate `Mitigating`, put the rule on `Mitigating` itself (or move the shared field up to `Incident`).",
        },
        { _tag: "Subheading", text: "Where `.update(...)` is available" },
        { _tag: "Paragraph", text: "`.update(...)` works on every rule surface that supports actions:" },
        {
          _tag: "List",
          items: [
            {
              lead: "`on(...)`",
              detail:
                "(targetless edges, targeted transitions, and inside `match` arms via `then.update(...)` or `then(Target).update(...)`)",
            },
            { lead: "`always(...)`", detail: "(targeted edges and eventless `match` arms)" },
            {
              lead: "`entry()` and `exit()`",
              detail:
                "(updating an ancestor in `exit()` persists after the state departs; updating the departing state itself is only visible to entry producers in the same microstep before its data is dropped)",
            },
            {
              lead: "`HistoryDefault.make(...)`",
              detail:
                "(runs on fallback when no history record exists; its callback receives `{ target, meta }` with no `state` or `event`, and can update active ancestors at or above the history state's owner)",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "You can also pass a `Query.gen(...)` or `Query.fn(...)` directly as the second argument (or return a Query from the callback) whenever the patch depends on multiple active states.",
        },
      ],
    },
    {
      id: "schema-validation",
      heading: "Schema validation and macrostep rollback",
      blocks: [
        { _tag: "Paragraph", text: "`.update(...)` validates patches at compile time and at runtime:" },
        {
          _tag: "List",
          items: [
            {
              lead: "At compile time:",
              detail:
                "TypeScript checks the returned object against `Partial` of the target state's declared fields with exact-key checking (`ExactConstructorInputRequired`). Misspelling a field name, passing an extra property, or attempting to patch `_tag` is a type error.",
            },
            {
              lead: "At runtime:",
              detail:
                "Before merging, Motive rejects any undeclared key (`InvalidStatePatch`). It then merges `{ ...target, ...patch }` and constructs a fresh frozen `TargetState` instance through its Effect `Schema.TaggedClass` constructor, running every field refinement (such as `Schema.NonEmptyString` or `Schema.Int.check(...)`) and any struct-level `Schema.makeFilter(...)` check against the merged state.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Every change during a macrostep happens inside an isolated, uncommitted fold workspace copied from the prior snapshot. If a patch fails Schema validation, the entire macrostep aborts:",
        },
        examples.bump,
        {
          _tag: "Paragraph",
          text: "Suppose `Incident` is at `{ severity: 2, revision: 0 }` (`seq: 1`) and you send `BumpSeverity({ delta: -2 })`. The event itself is valid, so it enters the step. The first `.update(...)` succeeds inside the fold and computes `revision: 1`. The second `.update(...)` computes `severity: 0`, which violates `Incident`'s `1..4` Schema check.",
        },
        { _tag: "Paragraph", text: "When that second constructor throws:" },
        {
          _tag: "List",
          items: [
            { detail: "No new snapshot is created and `seq` stays at `1`." },
            {
              detail:
                "The first `.update(...)` (`revision: 1`) is discarded along with the rest of the fold workspace.",
            },
            {
              detail:
                "No `.emit(...)`, `.raise(...)`, `.send(...)`, or timer `.restart(...)` from that macrostep publishes.",
            },
            { detail: "The prior snapshot (`{ severity: 2, revision: 0 }`) remains completely untouched." },
          ],
          ordered: true,
        },
        {
          _tag: "Paragraph",
          text: "In `Simulator`, `send(...)` returns a typed `Result.fail(...)` without advancing the branch. In `StatechartEngine`, an awaited send rolls back the step with `StepDefect`.",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "When it triggers", "How to fix"],
          rows: [
            [
              "`ExactConstructorInputRequired`",
              "Compile time: patch returns wrong field types, unknown keys, or `_tag`.",
              "Return only declared schema fields matching `TargetState`'s field types.",
            ],
            [
              "`InvalidStatePatch`",
              "Runtime (untyped/cast): patch is not an object or contains an undeclared key.",
              "Return a plain object with declared schema field keys only.",
            ],
            [
              "`UpdateTargetMustBelongToChart`",
              "Compile time / assembly: `TargetState` is not mounted in this state machine.",
              "Patch a state class mounted in the same state machine (or qualify component placements).",
            ],
            [
              "`UpdateTargetMustBeActive`",
              "Compile time / assembly: `TargetState` is not guaranteed active (including children proved only by `Guard.active`).",
              "Move the rule onto `TargetState`, or hoist the mutable field onto a guaranteed active ancestor.",
            ],
            [
              "`UpdateTargetMustRemainActive`",
              "Compile time / assembly / parallel runtime: `TargetState` exits during the transition or via `.reenter()`.",
              "Patch an ancestor above the exit domain, use a targetless rule instead of `.reenter()`, or coordinate parallel exits.",
            ],
          ],
        },
        boundaryLab,
      ],
    },
  ],
})
