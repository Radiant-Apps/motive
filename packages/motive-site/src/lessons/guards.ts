import { fallbackLab, proofLab } from "../demos/guards/Labs.js"
import type { DocBlock } from "../contracts.js"
import { defineLesson, excerpt } from "./authoring.js"
import { sources } from "./sources/guards.js"

function code(filename: string, code: string, reveal?: string): DocBlock {
  return {
    _tag: "Code",
    filename,
    language: "ts",
    code,
    ...(reveal && { expand: true, revealLine: code.slice(0, code.indexOf(reveal)).split("\n").length }),
  }
}

// Keep the first program focused on dispatch. Both labs use the full version below.
const full = sources.doorAccess
const fallbackCode = code(
  "door-access-fallback.ts",
  [
    excerpt(full, "import ", "export const AuditSession"),
    excerpt(full, "const policy", "export const matchesActiveBadge"),
    excerpt(full, "export class DoorAccess", "  static rules") + "\n}",
    excerpt(full, "export class Operational", "    on(AuditSession)") + "\n  ])\n}",
    excerpt(full, "export class Locked", "    on(CheckLock)") + "\n  ])\n}",
    excerpt(full, "export class Unlocked", "  accepts:") +
      "\n  accepts: [EnterPin, Lock, ResetLockout],\n})",
  ].join("\n\n"),
  "on(EnterPin, Unlocked, sessionData).when(supervisorOverride)",
)
const proofCode = code("door-access-proofs.ts", full, "on(AuditSession)")
const dualCode = code("dual-custody.ts", sources.dualCustody)
const overrideCode = code(
  "override.ts",
  `import { Guard, Query, State, States } from "@radiantops/motive"
import { Schema } from "effect"

const EnterPin = Schema.TaggedStruct("EnterPin", { pin: Schema.String, clearance: Schema.Int })

${excerpt(full, "const matchesOverridePin", "const supervisorOverride")}
class DoorAccess extends State.Compound<DoorAccess>()("DoorAccess", { overridePin: Schema.String }) {
  static states = States.make(() => [Operational, Lockout])
}
class Operational extends State.Compound<Operational>()("Operational") {
  static states = States.make(() => [Locked, Unlocked])
}
class Locked extends State.Atomic<Locked>()("Locked") {}
class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}
class Lockout extends State.Atomic<Lockout>()("Lockout") {}

export const supervisorOverride = Guard.and(matchesOverridePin, hasClearance(4))`,
)
const andCode = code(
  "active-badge.ts",
  `import { Guard, Query, State } from "@radiantops/motive"
import { Schema } from "effect"

const AuditSession = Schema.TaggedStruct("AuditSession", { badgeId: Schema.String })

${excerpt(full, "export const matchesActiveBadge", "const buildAuditRecord")}
class Unlocked extends State.Atomic<Unlocked>()("Unlocked", { badgeId: Schema.String }) {}

export const activeBadgeMatches = Guard.and(Guard.active(Unlocked), matchesActiveBadge)

// In Operational.rules, .when(reversed) fails with
// StrictReadMustBeProvablyActive<"Unlocked", "guard">
// const reversed = Guard.and(matchesActiveBadge, Guard.active(Unlocked))`,
)
const orCode = code(
  "operational.ts",
  `import { Guard, State, States } from "@radiantops/motive"

export class Operational extends State.Compound<Operational>()("Operational") {
  static states = States.make(() => [Locked, Unlocked])
}
class Locked extends State.Atomic<Locked>()("Locked") {}
class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const isOperational = Guard.or(Guard.active(Unlocked), Guard.active(Locked))`,
)

export const guards = defineLesson({
  id: "events-and-transitions/guards",
  title: "Guards",
  pageLayout: "reference",
  examplePrefix: "guards",
  deck: "Event schemas check an event's shape. Guards decide whether a rule can fire right now.",
  summary:
    "Trace a declined guard through sibling and ancestor rules, and see which strict reads each structural guard proves.",
  keywords: ["guard", "predicate", "fallback", "short-circuit", "DoorAccess", "proof", "Refused"],
  symbols: [
    ".when",
    "Guard.active",
    "Guard.inactive",
    "Guard.done",
    "Guard.not",
    "Guard.and",
    "Guard.or",
    "Query.gen",
    "Query.fn",
    "Query.event",
    "Rules.of",
  ],
  diagnostics: [
    "StrictReadMustBeProvablyActive",
    "GuardMayAppearOnce",
    "GuardMustReturnBoolean",
    "GuardNeedsTwoClauses",
    "GuardMustBelongToChart",
    "UseActiveOrInactive",
    "StateCannotComplete",
    "ActiveGuardIsVacuous",
    "InactiveGuardIsImpossible",
    "StructuralGuardRequired",
    "UpdateTargetMustBeActive",
  ],
  beats: [],
  exercises: [],
  opening: [
    "An event schema validates wire shape before dispatch even starts: if `EnterPin` arrives with a missing `pin` or a non-integer `clearance`, Motive rejects it as malformed before any rule runs. Once the event decodes cleanly, `.when(...)` guards decide whether a specific rule is enabled against the current state machine configuration and data.",
    "To keep every example grounded in one realistic system, this page uses a restricted-room door access controller (`DoorAccess`). The controller has an `Operational` compound state (containing `Locked` and `Unlocked`) and a sibling `Lockout` state. Standard badge holders unlock the door from `Locked`, repeated bad PINs trip `Lockout`, supervisors can override from `Operational`, and audit checks inspect the active `Unlocked` session.",
  ],
  proseSections: [
    {
      id: "when-a-guard-fails",
      heading: "Evaluation order, fallbacks, and Refused",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an event arrives, Motive starts at each active leaf in document order and walks upward through its ancestors. On each state, it checks matching rules in written order and picks the first one whose guard returns `true`.",
        },
        {
          _tag: "Paragraph",
          text: "A returning `false` guard does not stop dispatch. It only declines that single rule:",
        },
        {
          _tag: "List",
          items: [
            {
              detail: "Motive tests the next matching sibling rule on the same state.",
            },
            {
              detail:
                "If every matching rule on the leaf declines, Motive walks up to the parent state and checks its rules in written order.",
            },
            {
              detail:
                "If no rule anywhere in the active hierarchy enables, the send returns `Refused`. Nothing commits, no actions run, and the snapshot sequence (`seq`) stays unchanged.",
            },
          ],
          ordered: true,
        },
        {
          _tag: "Paragraph",
          text: "Take `EnterPin` on `DoorAccess`. `Locked` declares three guarded rules in order, and its parent `Operational` declares one ancestor override rule:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`Locked` rule 1 (`matchesStandardAccess`):",
              detail: "`pin === expectedPin && clearance >= minClearance` → transitions to `Unlocked`.",
            },
            {
              lead: "`Locked` rule 2 (`tripsLockout`):",
              detail:
                "wrong standard PIN (not the override PIN) and `failedAttempts + 1 >= maxAttempts` → transitions to `Lockout`.",
            },
            {
              lead: "`Locked` rule 3 (`recordsFailedAttempt`):",
              detail:
                "wrong standard PIN below the attempt limit → stays in `Locked` and increments `failedAttempts`.",
            },
            {
              lead: "`Operational` rule 1 (`supervisorOverride`):",
              detail: "`pin === overridePin && clearance >= 4` → transitions to `Unlocked`.",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: 'Trace four sends from `Locked` (`expectedPin: "4821"`, `overridePin: "9911"`, `minClearance: 2`, `maxAttempts: 3`, `failedAttempts: 0`):',
        },
        {
          _tag: "Table",
          headers: ["Input (`EnterPin`)", "Rules evaluated in order", "Result", "`seq` change"],
          rows: [
            ['`pin: "4821"`, `clearance: 2`', "`Locked#0` passes", "Enters `Unlocked` (`Handled`)", "`+1`"],
            [
              '`pin: "0000"`, `clearance: 2`',
              "`Locked#0` false, `Locked#1` false, `Locked#2` passes",
              "Updates `Locked.failedAttempts` (`Handled`)",
              "`+1`",
            ],
            [
              '`pin: "9911"`, `clearance: 4`',
              "`Locked#0..2` false, climbs to `Operational#0` passes",
              "Enters `Unlocked` via override (`Handled`)",
              "`+1`",
            ],
            [
              '`pin: "4821"`, `clearance: 1`',
              "`Locked#0..2` false, `Operational#0` false",
              "`Refused` (stays `Locked`, `failedAttempts` untouched)",
              "`0`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Notice the rule-ordering consequence on `Locked`: `tripsLockout` must come before `recordsFailedAttempt`. Because `recordsFailedAttempt` only checks that the PIN is wrong, putting it first would shadow the lockout rule forever.",
        },
        {
          _tag: "Paragraph",
          text: "Each edge accepts at most one `.when(...)`. After you call `.when(...)`, TypeScript removes `.when` from the returned builder type, and the runtime rejects a second guard with `GuardMayAppearOnce`. To require multiple conditions on one edge, combine them inside one predicate or query, or compose structural checks with `Guard.and(...)`.",
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Guarded edges vs. `match`",
          text: "Separate `on(Event, Target).when(...)` rules are for cases where declining to an ancestor or returning `Refused` is the intended behavior. If one state owns the event and must handle every case totally (for instance, required completion channels like `Activity.Error`, `Timer.Done`, or `State.done`), use `on(Event, ({ match }) => ...)` instead. Guarded `.when(...)` edges alone never satisfy required channel coverage, even if you write `.when(() => true)`.",
        },
        fallbackCode,
        fallbackLab,
      ],
    },
    {
      id: "inline-predicates-and-queries",
      heading: "Inline predicates, Query guards, and purity",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.when(...)` accepts three predicate styles:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Inline callback:",
              detail:
                "`({ state, event, meta }) => boolean`. Good for quick checks that only inspect the owning state's own fields, the incoming event, or step metadata (`instanceId`, `messageId`, `seq`, `receivedAt`). It cannot read ancestor or sibling states, and you cannot pass a raw callback into `Guard.and`, `Guard.or`, or `Guard.not`.",
            },
            {
              lead: "Named `Query.gen` guard:",
              detail:
                "`Query.gen(function* () { ... })`. Reads any provably active state (`yield* DoorAccess`, `yield* Locked`), optional states (`yield* Query.option(Unlocked)`), and the triggering event (`yield* Query.event(EnterPin)`). Named queries work inside `Guard.and` / `Guard.or` / `Guard.not`, and an event-free boolean query can be shared directly with `DoorAccessChart.at(Locked).select(...)` so your UI and your transition rule evaluate the exact same check.",
            },
            {
              lead: "Parameterized `Query.fn` guard:",
              detail:
                "`Query.fn(function* (minimum: number) { ... })`. Calling `hasClearance(4)` returns a `Query.Of<boolean, ...>`, which works in `.when(hasClearance(4))` and inside `Guard.and(matchesOverridePin, hasClearance(4))`. You can also write a contextual `Query.fn(function* ({ state, event }) { ... })` and pass it directly to `.when(fn)`.",
            },
          ],
          ordered: true,
        },
        overrideCode,
        {
          _tag: "Paragraph",
          text: "Guards must be synchronous and pure. Motive evaluates guards inside the in-memory decision fold before committing anything. A guard cannot suspend on an `Effect` or wait for I/O, and if a guard mutates external state, declining the transition (or rolling back a later failure in the same macrostep) will not undo that side effect. Put I/O, clock checks, and credential verification in an Activity or behind a Resource.",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript checks that every predicate or query passed to `.when(...)` returns `boolean` (failing with `ExactConstructorInputRequired` if it returns anything else). If untyped code or a cast returns a non-boolean at runtime, the kernel fails with `GuardMustReturnBoolean`. Both `GuardMustReturnBoolean` and any thrown exception inside a guard abort the step before commit and surface as a `StepDefect` on the engine (or `Result.fail` with the violation / `SimulatorDefect` in `Simulator`), leaving the previous snapshot intact.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Keep real credentials out of durable state",
          text: "This example stores `expectedPin` and `overridePin` on `DoorAccess` so you can try both PINs in the simulator. In production, never store raw secrets, passwords, or PINs in durable state snapshots. Verify credentials in an Activity or behind a Resource boundary, and keep only non-sensitive policy metadata or verification outcomes in state.",
        },
      ],
    },
    {
      id: "put-the-guard-first",
      heading: "Put .when(...) before the actions it protects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript checks a rule chain from left to right. Whatever a structural guard proves active becomes available only to actions chained *after* `.when(...)`.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose `Operational` handles an `AuditSession` command and wants to emit `SessionAudited` with the current holder's `badgeId` and `clearance` from `Unlocked`. From `Operational`, `Unlocked` is only one of two possible children (`Locked` might be active instead), so a strict `yield* Unlocked` in `buildAuditRecord` requires proof.",
        },
        {
          _tag: "Paragraph",
          text: "Put `.when(...)` first, and the proof flows straight into `.emit(...)`:",
        },
        proofCode,
        {
          _tag: "Paragraph",
          text: 'Notice the phase string in the diagnostic: `"rule, before any later .when"`. Motive tells you directly that the action ran before a later guard could prove `Unlocked` active. The same ordering rule applies to `.raise(...)`, `.send(...)`, `.restart(...)`, `.cancel(...)`, and `.acknowledge(...)`.',
        },
        {
          _tag: "Paragraph",
          text: "Two practical details catch engineers off guard the first time they rely on guard proofs:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Target entry producers on `on(Event, Target, producer)`:",
              detail:
                "TypeScript evaluates the third argument (`producer`) *before* `.when(...)` is chained on the returned arm, so `.when(Guard.active(Unlocked))` does not extend the proof inside that positional producer. When a target producer needs a guard proof, write the rule with [match](/docs/events-and-transitions/match), where the guard comes before `then`: `on(Event, ({ match }) => match.when(Guard.active(Unlocked), (then) => then(Target, producer)).orElse(...))`, or move the rule onto `Unlocked` itself.",
            },
            {
              lead: "`.update(S, ...)` is not unlocked by `Guard.active(S)`:",
              detail:
                "Guard proofs authorize strict *reads*, not mutating a possibly-inactive descendant. Calling `.update(Unlocked, ...)` from `Operational` still fails with `UpdateTargetMustBeActive` (at both compile time and assembly). Put the `.update(...)` on `Unlocked`, or update a guaranteed ancestor that stays active across the transition.",
            },
          ],
          ordered: false,
        },
      ],
    },
    {
      id: "structural-guards-and-proofs",
      heading: "Structural guards and activation proofs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive ships six structural guard combinators in `Guard`. Unlike opaque boolean callbacks, TypeScript understands what these combinators prove about the active state tree and propagates those proofs across clauses and actions. At runtime, they evaluate directly against the step's active configuration and short-circuit left to right.",
        },
        {
          _tag: "Subheading",
          text: "`Guard.and`: left-to-right proofs and short-circuiting",
        },
        {
          _tag: "Paragraph",
          text: "`Guard.and(a, b, ...)` requires at least two clauses (`GuardNeedsTwoClauses` otherwise) and evaluates them left to right. Each clause receives the union of the source state's proof plus every proof established by earlier clauses in the `Guard.and`.",
        },
        andCode,
        {
          _tag: "Paragraph",
          text: "Operand order matters both at compile time and at runtime. In `activeBadgeMatches`, if `Unlocked` is inactive, `Guard.active(Unlocked)` returns `false` and `Guard.and` short-circuits immediately so `matchesActiveBadge` never runs. In `reversed`, TypeScript rejects `matchesActiveBadge` at clause 1 when you pass the group to `.when(...)` because nothing has proved `Unlocked` active yet.",
        },
        {
          _tag: "Paragraph",
          text: "Remember that `Guard.and`, `Guard.or`, and `Guard.not` accept structural guards and `Query` predicates (`Query.gen` or a called `Query.fn`), not bare inline callbacks.",
        },
        {
          _tag: "Subheading",
          text: "`Guard.or`: only shared proofs survive",
        },
        {
          _tag: "Paragraph",
          text: "`Guard.or(a, b, ...)` also requires at least two clauses (`GuardNeedsTwoClauses`) and short-circuits on the first `true` clause. Because any branch could be the one that succeeded, `Guard.or` exports only the proofs common to *every* branch, and earlier branches never feed proofs to later branches.",
        },
        {
          _tag: "Paragraph",
          text: "In `DoorAccess`, suppose a rule sits on the root `DoorAccess` (where `Operational` is not guaranteed active because `Lockout` might be active instead):",
        },
        orCode,
        {
          _tag: "List",
          items: [
            {
              detail: "Branch 1 proves `{ DoorAccess, Operational, Unlocked }`.",
            },
            {
              detail: "Branch 2 proves `{ DoorAccess, Operational, Locked }`.",
            },
            {
              detail: "The intersection exported by `isOperational` is `{ DoorAccess, Operational }`.",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: 'After `.when(isOperational)`, a strict `yield* Operational` compiles cleanly (reading `(yield* Operational).shift`), while a strict `yield* Unlocked` fails with `StrictReadMustBeProvablyActive<"Unlocked", ...>`. If instead you wrote `Guard.or(Guard.active(Unlocked), Guard.active(Lockout))`, their only common state is `DoorAccess`, so neither `Operational` nor `Unlocked` is proved.',
        },
        {
          _tag: "Subheading",
          text: "`Guard.inactive(S)` vs. `Guard.not(...)`",
        },
        {
          _tag: "Paragraph",
          text: "Use `Guard.inactive(Lockout)` to require that a state is not currently active. It returns `true` when `Lockout` is absent and proves no state active.",
        },
        {
          _tag: "Paragraph",
          text: "Do not negate `Guard.active` or `Guard.inactive` with `Guard.not(...)`. Both `Guard.not(Guard.active(Lockout))` and `Guard.not(Guard.inactive(Lockout))` fail at compile time and at runtime with `UseActiveOrInactive`. Spell presence directly with `Guard.active(S)` and absence directly with `Guard.inactive(S)`.",
        },
        {
          _tag: "Paragraph",
          text: "Use `Guard.not(...)` for everything else: negating a boolean `Query`, negating `Guard.done(S)`, or negating a `Guard.and` / `Guard.or` group. Like `Guard.inactive`, `Guard.not(...)` grants no activation proof.",
        },
        {
          _tag: "Subheading",
          text: "`Guard.done(S)`: completion plus presence",
        },
        {
          _tag: "Paragraph",
          text: "`Guard.done(S)` checks that a completable `Compound` or `Parallel` state has settled, and it also proves `S` (and its ancestors) active.",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "For a `Compound` state, `Guard.done(S)` is `true` when a direct `State.Done` child of `S` is active.",
            },
            {
              detail:
                "For a `Parallel` state, `Guard.done(S)` is `true` once every region has settled (including regions that settled into a modeled `State.Error`, because a `Parallel` completes as `Done` with per-region `Exit` values).",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: "In a dual-custody extension of `DoorAccess`, say a `DualCustody` parallel state owns two regions, `PrimaryCheck` (`AwaitingPrimary` → `PrimaryApproved` as `State.Done`) and `EscortCheck` (`AwaitingEscort` → `EscortApproved` as `State.Done`). Inside `DualCustody`, `Guard.done(PrimaryCheck)` checks that the primary badge cleared and proves `PrimaryCheck` active, and `Guard.not(Guard.done(PrimaryCheck))` is legal for gating actions that only apply while primary approval is still pending.",
        },
        {
          _tag: "Paragraph",
          text: "Passing a state that cannot complete (an `Atomic` state like `Locked`, or a `Compound` with no `State.Done` child like `Operational`) fails with `StateCannotComplete`.",
        },
        dualCode,
        {
          _tag: "Subheading",
          text: "Vacuous and impossible checks",
        },
        {
          _tag: "Paragraph",
          text: "Motive rejects structural presence checks whose outcome is already forced by topology or by an earlier clause in `Guard.and`:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`ActiveGuardIsVacuous`:",
              detail:
                "testing `Guard.active(S)` when `S` is already guaranteed active. For example, checking `Guard.active(Locked)` or `Guard.active(Operational)` on a rule inside `Locked`, or repeating `Guard.and(Guard.active(Unlocked), Guard.active(Unlocked))`.",
            },
            {
              lead: "`InactiveGuardIsImpossible`:",
              detail:
                "testing `Guard.inactive(S)` when `S` is already guaranteed active. For example, checking `Guard.inactive(Operational)` from `Locked`, or writing `Guard.and(Guard.active(Unlocked), Guard.inactive(Unlocked))`.",
            },
          ],
          ordered: false,
        },
        {
          _tag: "Paragraph",
          text: 'TypeScript flags both right at the `.when(...)` call site, and `Statechart.make` checks them again at assembly (including inside nested `Guard.and`, `Guard.or`, and `Guard.not` trees). Referencing a state that does not belong to the state machine fails with `GuardMustBelongToChart`, and forging a plain `{ operator: "present", ... }` object instead of calling `Guard.*` fails assembly with `StructuralGuardRequired`.',
        },
        {
          _tag: "Subheading",
          text: "Structural guard reference",
        },
        {
          _tag: "Table",
          headers: ["Combinator", "Runtime check", "Proof exported", "Key diagnostics"],
          rows: [
            [
              "`Guard.active(S)`",
              "`S` is currently active",
              "`S`, ancestors, mandatory descendants",
              "`ActiveGuardIsVacuous`, `GuardMustBelongToChart`",
            ],
            [
              "`Guard.inactive(S)`",
              "`S` is not active",
              "None",
              "`InactiveGuardIsImpossible`, `GuardMustBelongToChart`",
            ],
            [
              "`Guard.done(S)`",
              "Completable `Compound`/`Parallel` `S` has settled",
              "`S`, ancestors, mandatory descendants",
              "`StateCannotComplete`, `GuardMustBelongToChart`",
            ],
            [
              "`Guard.not(clause)`",
              "Boolean negation of `clause`",
              "None",
              "`UseActiveOrInactive` (on `active`/`inactive`)",
            ],
            [
              "`Guard.and(a, b, ...)`",
              "Short-circuiting all-true, left to right",
              "Union of all operand proofs (fed left to right)",
              "`GuardNeedsTwoClauses`, `StrictReadMustBeProvablyActive`",
            ],
            [
              "`Guard.or(a, b, ...)`",
              "Short-circuiting any-true, left to right",
              "Intersection of proofs common to every branch",
              "`GuardNeedsTwoClauses`, `StrictReadMustBeProvablyActive`",
            ],
          ],
        },
        proofLab,
      ],
    },
  ],
})
