import { scxmlConflictLab } from "../../demos/ScxmlExplorable.js"
import { defineLesson } from "../authoring.js"

export const scxml = defineLesson({
  id: "understand/scxml-conformance",
  title: "SCXML Conformance",
  pageLayout: "reference",
  examplePrefix: "scxml-conformance",
  deck: "Which parts of Motive's kernel follow W3C SCXML Appendix D strictly (document-order selection, exit-set conflict preemption, macrostep drain, and history recording) and where Motive intentionally diverges for typed data, bounded microsteps, explicit ingress, and durable work.",
  summary:
    "W3C SCXML Appendix D execution crosswalk with Motive 0.1.3 source and test witnesses, intentional divergences, and an interactive parallel conflict and exit-domain lab.",
  keywords: [
    "SCXML",
    "Appendix D",
    "document order",
    "exit sets",
    "conflict resolution",
    "LCCA",
    "microstep limit",
    "history",
  ],
  symbols: [
    "State.Parallel",
    "State.DeepHistory",
    "State.ShallowHistory",
    "always",
    ".raise",
    ".reenter",
    "accepts",
  ],
  diagnostics: [
    "MicrostepLimitExceeded",
    "UpdateTargetMustRemainActive",
    "EventTagMustBelongToChartAlphabet",
    "ReentryMustTargetSourceOrDescendant",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "overview",
      heading: "What follows SCXML Appendix D, and what does not",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you already know W3C SCXML (or XState), the shortest accurate summary of Motive `0.1.3` is that the pure step kernel follows the execution algorithm in [W3C SCXML Appendix D](https://www.w3.org/TR/scxml/#AlgorithmforSCXMLInterpretation). Selection order, exit-set conflict preemption, exit and entry order, eventless-before-internal macrostep draining, and pre-exit history recording all follow Appendix D directly. XML parsing, an ECMAScript datamodel, and host-dependent `<invoke>` behavior are outside that scope.",
        },
      ],
    },
    {
      id: "conflict-lab",
      heading: "Parallel conflict and exit domains, live",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In Appendix D, orthogonal regions run together when their exit sets are disjoint; when they overlap, a descendant source preempts an ancestor (even if visited later), otherwise earlier document order wins, and targetless rules (`domain = -2`) never conflict. Dispatch the four events on `DeskChart` below (try `Escalate` twice) to inspect the live `Simulator` winners, exit/entry order, and committed intents from `trace` and `plan`, with each winner's transition domain resolved from the compiled dispatch table.",
        },
        scxmlConflictLab,
        {
          _tag: "Paragraph",
          text: "One subtlety shows up right away on `Pin`. The `Cold` state's targetless rule runs alongside `Draft\u00A0→\u00A0Sent` because its exit set is empty, and patching `Desk.notes` succeeds because `Desk` is the retained domain above the exit set. If `Cold` instead tried to `.update()` `Cold` or `Pair` (any state departing in the same microstep), `Kernel.ts` aborts the step with `UpdateTargetMustRemainActive` and leaves the prior snapshot untouched.",
        },
      ],
    },
    {
      id: "crosswalk",
      heading: "W3C SCXML Appendix D crosswalk",
      blocks: [
        {
          _tag: "Table",
          renderCode: (h, code) =>
            h.code
              .class("ms-inline-code")
              .children(code.split(/(?<=\/)/u).flatMap((part, index) => (index ? [h.wbr, part] : [part]))),
          headers: [
            "W3C SCXML Appendix D",
            "Motive 0.1.3 implementation",
            "Verified witness (packages/motive/)",
          ],
          rows: [
            [
              "[selectTransitions](https://www.w3.org/TR/scxml/#selectTransitions)",
              "Iterates active leaves in document order (`this.active`), walks `ancestors` upward to the first enabled rule in written order, and deduplicates shared ancestor lookups with a `visited` set.",
              '`src/Kernel.ts` (`Fold.select`) and `test/interactions.test.ts` ("lets the earlier region win overlap and a later descendant displace an ancestor")',
            ],
            [
              "[removeConflictingTransitions](https://www.w3.org/TR/scxml/#removeConflictingTransitions)",
              "Compares transition domains via `overlap(nodes, a, b)`. A descendant source displaces an overlapping ancestor even when visited later. Otherwise earlier document order wins. Targetless edges (`domain === -2`) and retained leaf self-targets have empty exit sets and never conflict.",
              '`src/Kernel.ts` (`overlap`, `Fold.select`) and `test/interactions.test.ts` ("lets the earlier region win overlap and a later descendant displace an ancestor") and `test/kernel.test.ts` ("rolls back a sibling update of a state being exited")',
            ],
            [
              "[findLCCA](https://www.w3.org/TR/scxml/#findLCCA) and [computeExitSet](https://www.w3.org/TR/scxml/#computeExitSet)",
              "Computes transition `domain` statically at compile time. An internal self-target or Compound-to-descendant edge keeps its source as domain unless `.reenter()` is set. Otherwise Motive climbs to the nearest strict `Compound` ancestor containing every target. This search skips `Parallel` ancestors.",
              '`src/Compile.ts` (`domain`, `entryPath`) and `src/Topology.ts` (`Domain`) and `test/interactions.test.ts` ("resets one placement for a leaf reentry and both for an enclosing compound target")',
            ],
            [
              "[microstep](https://www.w3.org/TR/scxml/#microstepProcedure), [exitStates](https://www.w3.org/TR/scxml/#exitStates), [enterStates](https://www.w3.org/TR/scxml/#enterStates)",
              "Saves history bookmarks before running exit actions, exits departing states in reverse document order, runs winning transition actions in leaf selection order, computes entry data producers, and enters target paths in document order while filling defaults and untargeted parallel regions.",
              '`src/Kernel.ts` (`Fold.decide`, `Fold.leave`, `Fold.enter`) and `test/kernel.test.ts` ("ParentActive retains the compound and fills the grandchild initial path") and `test/interactions.test.ts` ("distinguishes a missing, departing and freshly installed parallel peer")',
            ],
            [
              "[mainEventLoop](https://www.w3.org/TR/scxml/#mainEventLoop) and [selectEventlessTransitions](https://www.w3.org/TR/scxml/#selectEventlessTransitions)",
              "Each external command runs to rest before the next one starts. Inside `drain()`, Motive exhausts enabled `always` edges first, reconciles open work families, and only then dequeues the next internal `.raise()` or non-root completion in FIFO order. Departed states are already absent when queued raises dispatch.",
              '`src/Kernel.ts` (`Fold.drain`, `Fold.step`) and `test/interactions.test.ts` ("runs always before raised events, with the departed state absent at dispatch") and `test/kernel.test.ts` ("queues regional completions and later entry raises in order before the Parallel completes")',
            ],
            [
              "History recording and [addDescendantStatesToEnter](https://www.w3.org/TR/scxml/#addDescendantStatesToEnter)",
              "`Fold.save` snapshots history before exit actions run, including on terminal exits. `State.ShallowHistory` restores direct children and follows their initial paths. `State.DeepHistory` restores every active descendant and its state data down to the leaves. Both work under `Compound` and `Parallel` owners. Missing records run `HistoryDefault` actions at the owner before entering the fallback target.",
              '`src/Kernel.ts` (`Fold.save`, `Fold.decide`) and `test/history.test.ts` ("orders fallback actions after owner entry and skips them on deep restoration" and "restores both parallel regions deeply or their direct roots shallowly")',
            ],
            [
              "Completion events (`done.state.*`)",
              "Entering a direct `State.Done` or `State.Error` child settles its `Compound` parent. A non-root parent queues `State.done(Parent)` or `State.error(Parent)` at the exact queue position where the leaf entered. A non-root `Parallel` parent queues `State.done(Parent)` once every region settles. Root settlement ends `drain()` immediately and retains the final configuration.",
              '`src/Kernel.ts` (`Fold.enter`, `Fold.completions`) and `test/kernel.test.ts` ("RootValue selects the actual final with void first and void last" and "SettledLeaves leaves the root Running when the inner compound handles completion")',
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Motive compiles the domains up front. `Kernel.ts` runs the step synchronously without waiting on a clock, a promise, or I/O. That is why `Simulator`, `StatechartEngine.layerMemory`, `BrowserStatechartEngine`, and `ClusterStatechartEngine` share identical transition semantics for the same compiled program.",
        },
      ],
    },
    {
      id: "divergences",
      heading: "Intentional divergences from SCXML",
      blocks: [
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "State-scoped Effect `Schema` data instead of XML or an open datamodel",
              detail:
                "Motive does not parse SCXML XML documents, evaluate ECMAScript expression strings, or claim formal W3C IRP certification. Every active state is a typed `Schema.TaggedClass` (`State.Atomic`, `State.Compound`, `State.Parallel`, `State.Done`, `State.Error`). Ordinary exit drops its fields once the microstep finishes, and re-entry constructs fresh instances unless history restores them. Strict reads inside `Query.gen` are checked statically against active topology, and a targetless sibling attempting to `.update()` a state exited in the same microstep fails the whole step with `UpdateTargetMustRemainActive`.",
            },
            {
              lead: "Internal targets and explicit `.reenter()`",
              detail:
                "Just as SCXML `findLCCA` skips `<parallel>`, `Compile.ts` skips `Parallel` nodes when looking for a common ancestor (enforced statically by `Topology.ts`). A self-target (even on `Parallel`) or `Compound`-to-descendant edge stays internal by default; add `.reenter()` to exit and re-enter the source and restart its mounted work. Targeting a `Compound` component from inside itself when it sits directly under a `Parallel` climbs out to the enclosing `Compound` ancestor, resetting peer regions as well.",
            },
            {
              lead: "256-microstep limit with an open-family member exemption",
              detail:
                "SCXML Appendix D does not cap internal microsteps. Motive bounds every macrostep at a 256-microstep limit (`microstepLimit = 256` in `Kernel.ts`), counting initial boot as microstep 1. Exceeding 256 throws `MicrostepLimitExceeded` and rolls back the entire macrostep so nothing publishes. Terminal exit cleanup appends a trace row without charging the counter. Handling `MemberAdded` or `MemberRemoved` on an open `.each` family is exempt (`member: true` in `Workset.ts`). The handler counts only if it adds or removes members itself; reconciliation passes that change membership still count toward the 256 limit, so a state machine can follow all 4,096 additions while an endless loop still hits the limit.",
            },
            {
              lead: "Explicit `accepts` boundary (private listeners by default)",
              detail:
                'In SCXML, `<transition event="...">` can match an external event without a separate public command list. In Motive, `Statechart.make(Root)` keeps every listener private unless its event schema or namespace reference is explicitly listed in `accepts`. Unlisted events still work for `.raise()` and Activity `sends`, while external sends to unlisted or unknown tags fail admission with `EventTagMustBelongToChartAlphabet`.',
            },
            {
              lead: "Typed `Error` leaves, `Exit` joins, and immediate `.escalate()`",
              detail:
                "SCXML models completion through `<final>` (generating `done.state.*` events) and queues execution or communication errors as ordinary internal events that can go unhandled. Motive distinguishes `State.Done` (success) from `State.Error` (modeled failure whose completion carries an Effect `Cause`). A `Parallel` state completes with a typed record of per-region Effect `Exit` values even when one or more regions entered `State.Error`. Any winning transition calling `.escalate()` aborts all other winners' actions and targets in that microstep and terminates the instance as `Escalated`.",
            },
            {
              lead: "Atomic commit plans for durable work and `Resource` boundaries",
              detail:
                'SCXML `<invoke>` and `<send delay="...">` describe abstract host hooks. Motive binds Activities and child machines (single, `.batch`, or `.each`), Timers, Retries, and `Resource` claims or publications to state lifetimes. The kernel never executes work handlers during a fold: it folds synchronously to rest, rolls back on any guard or schema defect, and emits a frozen `plan` of intents (`Start`, `Stop`, `Emit`, `Settle`) that a durable engine commits atomically with the snapshot.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "See [Events, Selection, and Refusal](/docs/understand/events-selection-and-refusal), [Macrosteps and Microsteps](/docs/understand/macrostep), [State Topology and History](/docs/understand/state-topology-and-history), and [Comparing Motive, Effect & XState](/docs/understand/honest-comparison).",
        },
      ],
    },
  ],
})
