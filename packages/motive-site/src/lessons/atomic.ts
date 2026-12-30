import { signalExplorable, interlockingExplorable } from "../demos/AtomicStatesExplorable.js"
import { defineLesson } from "./authoring.js"

export const atomic = defineLesson({
  id: "state-modeling/atomic-states",
  title: "Atomic States",
  examplePrefix: "signal",
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "An atomic state is a live leaf in your state machine: it has no child states, stays running until a rule moves it, and owns typed data, rules, and scoped work. Reach for `State.Compound` when a mode owns exclusive sub-states, and `State.Done` or `State.Error` when entering a leaf should settle the state machine.",
  summary:
    "An atomic state is a live leaf in your state machine: it has no child states, stays running until a rule moves it, and owns typed data, rules, and scoped work.",
  keywords: ["Signal", "Stop", "Proceed", "leaf", "terminal", "Waiting", "brand", "ClearanceExpiry"],
  symbols: [
    "State.Atomic",
    "State.Compound",
    "State.Done",
    "State.Error",
    "States.make",
    "State.IdentityOf",
    "Timer.relative",
  ],
  diagnostics: [
    "MissingSelf",
    "StateMountsAtMostOnce",
    "SiblingTagsMustBeDistinct",
    "InertStateCannotDeclareRules",
    "LeafHasNoChildren",
    "EnteredStatesNeedProducers",
    "TransitionPropsTargetMustBeEntered",
  ],
  proseSections: [
    {
      id: "when-to-use-atomic",
      heading: "Start with a leaf, split when modes diverge",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Think of `State.Atomic` as the default building block for any mode that does not subdivide further. You do not even need a compound parent on day one. A single `State.Atomic` class is a valid root when there are no mutually exclusive phases to distinguish yet:",
        },
        {
          _tag: "Code",
          filename: "signal-root.ts",
          language: "ts",
          expand: true,
          code: `import { State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export class Signal extends State.Atomic<Signal>()("Signal", {
  blockId: Schema.NonEmptyString,
}) {}

export const SignalChart = Statechart.make(Signal, {
  input: Schema.Struct({ blockId: Schema.NonEmptyString }),
  init: ({ input }) => [new Signal(input)],
})`,
        },
        {
          _tag: "Paragraph",
          text: 'Passing the class itself as the first type argument (`State.Atomic<Signal>()`) is mandatory across `State.Atomic`, `State.Compound`, `State.Parallel`, `State.Done`, and `State.Error` (history states take no `Self` type), or TypeScript rejects the class with `MissingSelf`. The tag string becomes `_tag` on the decoded instance, and for non-root states it becomes the snapshot path segment (the root itself mounts at `""`), so slashes and dots are rejected at compile time.',
        },
        {
          _tag: "Paragraph",
          text: "The moment that rail block signal needs mutually exclusive aspects, say `Stop` and `Proceed`, promote `Signal` to `State.Compound` and make the aspects `State.Atomic` leaves:",
        },
        {
          _tag: "Code",
          filename: "signal-aspects.ts",
          language: "ts",
          expand: true,
          code: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ClearSignal = Schema.TaggedStruct("ClearSignal", {
  trainId: Schema.NonEmptyString,
})
export const StopSignal = Schema.TaggedStruct("StopSignal", {})

const rules = Rules.of<typeof Signal>()

export class Signal extends State.Compound<Signal>()("Signal", {
  blockId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Stop, Proceed])
}

export class Stop extends State.Atomic<Stop>()("Stop") {
  static rules = rules(this, ({ on }) => [
    on(ClearSignal, Proceed, ({ event }) => ({ trainId: event.trainId })),
  ])
}

export class Proceed extends State.Atomic<Proceed>()("Proceed", {
  trainId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(StopSignal, Stop)])
}

export const SignalChart = Statechart.make(Signal, {
  input: Schema.Struct({ blockId: Schema.NonEmptyString }),
  init: ({ input }) => [new Signal(input)],
  accepts: [ClearSignal, StopSignal],
})`,
        },
        {
          _tag: "Paragraph",
          text: "Notice what belongs where. `Signal` stays active for the life of the instance, so `blockId` lives on `Signal` and survives every aspect flip. `trainId` only exists while a train holds clearance, so it lives on `Proceed`.",
        },
        {
          _tag: "Paragraph",
          text: 'On birth, `Signal` enters its first child `Stop` (`configuration` is `["", "Stop"]`), so `init` only supplies `Signal`. Leaving `Proceed` drops `trainId` automatically with no `trainId?: string` bag on `Signal` to forget to clear, and any transition into `Proceed` that omits its `trainId` producer fails typechecking. Trying to hang `static states` on an atomic leaf fails both TypeScript and runtime assembly.',
        },
      ],
    },
    {
      id: "what-atomic-owns",
      heading: "What an atomic state can own",
      blocks: [
        {
          _tag: "Paragraph",
          text: '"Atomic" only means no child states. An atomic class is still a full Effect `Schema.TaggedClass`, a `Query` token you can `yield*` inside `Query.gen`, and a scoped owner for rules and side-effectful work.',
        },
        { _tag: "Paragraph", text: "Specifically, an atomic leaf can declare:" },
        {
          _tag: "List",
          items: [
            {
              lead: "Validated data and methods:",
              detail:
                "field maps or a full `Schema.Struct` with refinements, constructor defaults, and class methods.",
            },
            {
              lead: "Event rules and lifecycle hooks:",
              detail: "`on(...)`, `always(...)`, `entry()`, `exit()`, and actions inside `static rules`.",
            },
            {
              lead: "Scoped work tied to residency:",
              detail:
                "timers (`arm`), activities (`invoke`), child state machines (`spawn`), and resource providers (`provide`) that start on entry and tear down on exit.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Suppose a clearance should automatically drop back to `Stop` if the train has not cleared the block within 30 seconds. Mount that timer directly on `Proceed` and supply its duration when registering the state machine:",
        },
        {
          _tag: "Code",
          filename: "signal-timer.ts",
          language: "ts",
          expand: true,
          code: `import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const ClearSignal = Schema.TaggedStruct("ClearSignal", {
  trainId: Schema.NonEmptyString,
})
export const StopSignal = Schema.TaggedStruct("StopSignal", {})

export const ClearanceExpiry = Timer.relative("ClearanceExpiry")

const rules = Rules.of<typeof Signal>()

export class Signal extends State.Compound<Signal>()("Signal", {
  blockId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Stop, Proceed])
}

export class Stop extends State.Atomic<Stop>()("Stop") {
  static rules = rules(this, ({ on }) => [
    on(ClearSignal, Proceed, ({ event }) => ({ trainId: event.trainId })),
  ])
}

export class Proceed extends State.Atomic<Proceed>()("Proceed", {
  trainId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on, arm }) => [
    arm(ClearanceExpiry),
    on(ClearanceExpiry.Done, Stop),
    on(StopSignal, Stop),
    // Re-clearing in place: .reenter() exits Proceed, constructs fresh fields,
    // and arms a fresh 30-second ClearanceExpiry.
    on(ClearSignal, Proceed, ({ event }) => ({ trainId: event.trainId })).reenter(),
  ])
}

export const SignalChart = Statechart.make(Signal, {
  input: Schema.Struct({ blockId: Schema.NonEmptyString }),
  init: ({ input }) => [new Signal(input)],
  accepts: [ClearSignal, StopSignal],
})

// Supply the 30-second delay when registering the state machine:
export const SignalLive = SignalChart.toLayer({
  timers: { ClearanceExpiry: () => "30 seconds" },
})`,
        },
        {
          _tag: "Paragraph",
          text: "Putting `arm(ClearanceExpiry)` on `Proceed` binds the deadline to that leaf's lifetime. Entering `Proceed` arms the timer; sending `StopSignal` exits `Proceed` and cancels the timer automatically. Put that same timer on `Signal` instead and it would keep ticking across `Stop` and `Proceed`.",
        },
        {
          _tag: "Paragraph",
          text: "The self-transition on `Proceed` also highlights a subtle rule worth knowing early: targeting `Proceed` from `Proceed` retains the state by default, so passing a constructor producer without `.reenter()` is rejected. You choose explicitly between two behaviors:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "`on(ClearSignal).update(Proceed, ({ event }) => ({ trainId: event.trainId }))` keeps `Proceed` active and leaves the original `ClearanceExpiry` deadline running.",
            },
            {
              detail:
                "`on(ClearSignal, Proceed, ({ event }) => ({ trainId: event.trainId })).reenter()` exits `Proceed`, constructs fresh data, runs entry, and arms a fresh timer.",
            },
          ],
        },
      ],
    },
    {
      id: "leaf-or-outcome",
      heading: "Atomic states vs. terminal states",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A common misconception when coming from ad-hoc reducers or workflows is thinking a leaf with no outgoing edges means the state machine is finished. In Motive, it does not.",
        },
        {
          _tag: "Paragraph",
          text: 'Take an atomic leaf `ManualHold` with no `static rules` at all. When the instance enters `ManualHold`, `snapshot._tag` is still `"Running"`. The instance is alive, its parent rules can still fire, and sending an unhandled event like `ClearSignal` returns `{ outcome: "Refused" }` with `seq` unchanged. Nothing has completed.',
        },
        {
          _tag: "Paragraph",
          text: "Reach for `State.Done` or `State.Error` when entering the leaf should actually settle the enclosing compound state, or end the entire state machine when it is a direct child of the root:",
        },
        {
          _tag: "Code",
          filename: "signal-leaves.ts",
          language: "ts",
          expand: true,
          code: `import { State } from "@radiantops/motive"
import { Schema } from "effect"

export class ManualHold extends State.Atomic<ManualHold>()("ManualHold", {
  note: Schema.NonEmptyString,
}) {}

export class Decommissioned extends State.Done<Decommissioned>()(
  "Decommissioned",
  Schema.Struct({ retiredBy: Schema.NonEmptyString }),
) {}

export class SignalFault extends State.Error<SignalFault>()(
  "SignalFault",
  Schema.Struct({ code: Schema.NonEmptyString }),
) {}`,
        },
        signalExplorable,
        {
          _tag: "Paragraph",
          text: "Here is how the three kinds compare when they sit directly under the root `Signal`:",
        },
        {
          _tag: "Table",
          headers: ["Leaf kind", "Status", "Payload", "Rules?", "Next send"],
          rows: [
            ["`State.Atomic`", '`"Running"`', "`snapshot.at(ManualHold)`", "Yes", "`Refused` or `Handled`"],
            ["`State.Done`", '`"Done"`', "`snapshot.value`", "No", '`InstanceEnded ("done")`'],
            ["`State.Error`", '`"Error"`', "`snapshot.cause`", "No", '`InstanceEnded ("error")`'],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Both `State.Done` and `State.Error` are inert leaves whose single field (`value` or `error`) defaults to `Schema.Void` if you omit the schema, and TypeScript rejects `static rules` on them. For handling `State.Done` and `State.Error` inside nested compound states via `State.done(Parent)` and `State.error(Parent)`, see [Done](/docs/completion-and-history/done) and [Error](/docs/completion-and-history/error).",
        },
      ],
    },
    {
      id: "same-name-atomic-states",
      heading: "Two atomic states with the same name",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Sometimes two branches of one state machine genuinely want the same leaf tag, like `"Waiting"`. What Motive allows depends on where those two leaves sit.',
        },
        {
          _tag: "Paragraph",
          text: '**Siblings under the same parent can never share a tag.** Putting two classes both tagged `"Waiting"` inside one `States.make` tuple fails immediately on the tuple (and fails runtime assembly even through a cast). Brands cannot bypass this because both states would map to the same dot path (`Parent.Waiting`).',
        },
        {
          _tag: "Paragraph",
          text: '**Cousins under different parents can share a tag, as long as their types carry distinct identities.** Suppose a double-track interlocking runs `Northbound` and `Southbound` in parallel, and each track starts in a leaf tagged `"Waiting"`. If you write two plain classes:',
        },
        {
          _tag: "Code",
          filename: "waiting-collision.ts",
          language: "ts",
          expand: true,
          code: `import { State } from "@radiantops/motive"

// Fails at Statechart.make with StateMountsAtMostOnce:
// "Interlocking.Northbound.Waiting" and "Interlocking.Southbound.Waiting" collide.
export class NorthboundWaiting extends State.Atomic<NorthboundWaiting>()("Waiting") {}
export class SouthboundWaiting extends State.Atomic<SouthboundWaiting>()("Waiting") {}`,
        },
        {
          _tag: "Paragraph",
          text: "TypeScript rejects `Statechart.make(Interlocking)` with `StateMountsAtMostOnce`, naming both paths, even if you never query either state. Motive compares a state's kind, tag, and decoded field schema, so adding a class method or a different default value will not separate two unbranded cousins.",
        },
        {
          _tag: "Paragraph",
          text: 'To let both cousins coexist, pass a brand as the second type parameter on `State.Atomic<Self, Identity>()`, using Effect\'s `Brand.Brand<"...">` (or a `{ readonly brand: unique symbol }` type):',
        },
        {
          _tag: "Code",
          filename: "interlocking.ts",
          language: "ts",
          expand: true,
          code: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { type Brand, Schema } from "effect"

export const ClearNorth = Schema.TaggedStruct("ClearNorth", {})
export const ClearSouth = Schema.TaggedStruct("ClearSouth", {})

const rules = Rules.of<typeof Interlocking>()

export class Interlocking extends State.Parallel<Interlocking>()("Interlocking") {
  static states = States.make(() => [Northbound, Southbound])
}

export class Northbound extends State.Compound<Northbound>()("Northbound") {
  static states = States.make(() => [NorthboundWaiting, NorthboundProceed])
}

export class NorthboundWaiting extends State.Atomic<
  NorthboundWaiting,
  Brand.Brand<"Northbound">
>()("Waiting") {
  static rules = rules(this, ({ on }) => [on(ClearNorth, NorthboundProceed)])
}

export class NorthboundProceed extends State.Atomic<NorthboundProceed>()("NorthboundProceed") {}

export class Southbound extends State.Compound<Southbound>()("Southbound") {
  static states = States.make(() => [SouthboundWaiting, SouthboundProceed])
}

export class SouthboundWaiting extends State.Atomic<
  SouthboundWaiting,
  Brand.Brand<"Southbound">
>()("Waiting") {
  static rules = rules(this, ({ on }) => [on(ClearSouth, SouthboundProceed)])
}

export class SouthboundProceed extends State.Atomic<SouthboundProceed>()("SouthboundProceed") {}

export const InterlockingChart = Statechart.make(Interlocking, {
  accepts: [ClearNorth, ClearSouth],
})

export const bothWaiting = InterlockingChart.at(NorthboundWaiting).select(
  Query.gen(function* () {
    return {
      north: yield* NorthboundWaiting,
      south: yield* Query.option(SouthboundWaiting),
    }
  }),
)`,
        },
        interlockingExplorable,
        {
          _tag: "Paragraph",
          text: 'Both `NorthboundWaiting` and `SouthboundWaiting` can be active on the same snapshot, both serialize to the exact same wire JSON (`{"_tag":"Waiting"}`), and their enclosing paths (`"Northbound.Waiting"` and `"Southbound.Waiting"`) plus their constructor identities keep them completely separate in `snapshot.at(...)` and `Query.gen`. `motive-lint` also exempts branded states from its class-name-matches-tag lint check, because the brand signals that the class name is intentionally scoped.',
        },
        {
          _tag: "Paragraph",
          text: "One important boundary to keep in mind: state brands separate **state identity**, not **event routing**. In the example above, `NorthboundWaiting` and `SouthboundWaiting` listen to separate events (`ClearNorth` and `ClearSouth`). If both branches had listened to one shared `Clear` event, a single `Clear` send would advance both regions at once. When you want to reuse the same subtree, rules, timers, and namespaced events (`Northbound/Clear` vs `Southbound/Clear`) twice in one state machine, reach for `Component.make` and `.as` instead of hand-branding cousins (see [Component Definitions and Placements](/docs/components/component-definitions-and-placements)).",
        },
        {
          _tag: "Paragraph",
          text: "Next, see how parent states share rules and data across leaves in [Compound States](/docs/state-modeling/compound-states), run orthogonal leaves at the same time in [Parallel States](/docs/state-modeling/parallel-states), or dig into terminal outcomes in [Done](/docs/completion-and-history/done) and [Error](/docs/completion-and-history/error).",
        },
      ],
    },
  ],
})
