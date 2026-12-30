import { lifetimeLab, startupLab } from "../../demos/DataAndFacetsExplorable.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { PackingListChart } from "./charts/facets.js"
import { PackingListChart as SeededPackingListChart } from "./charts/facetsSeeded.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "data-and-queries/data-and-facets",
  title: "Data & Facets",
  examplePrefix: "data-and-facets",
  pageLayout: "reference",
  deck: "Put each field on the narrowest state that owns its lifetime, validate it with Effect Schema, and seed active paths with `init` and transition producers.",
  summary: "Each active state holds its own typed data object (a facet).",
  keywords: [
    "Deployment",
    "Preflight",
    "Rollout",
    "Canary",
    "Telemetry",
    "TrafficBand",
    "initialization",
    "seed",
    "re-entry",
  ],
  symbols: [
    "State.PropsOf",
    "State.DataOf",
    "Schema.withConstructorDefault",
    "Schema.FiniteFromString",
    "Schema.makeFilter",
    "snapshot.at",
    "Statechart.make",
    "init",
  ],
  diagnostics: [
    "MissingSelf",
    "InitiallyEnteredStatesNeedSeeds",
    "SeedMustBeInitiallyEntered",
    "DuplicateSeed",
    "InitRequiresInput",
    "SeedTupleMustBeFixed",
    "SeedMustBelongToChart",
    "EnteredStatesNeedProducers",
    "TargetOfFieldedStateNeedsProducer",
    "TransitionPropsTargetMustBeEntered",
    "DuplicateEntryProducer",
    "ExactConstructorInputRequired",
    "ParallelTargetsNeedProducerPairs",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "state-scoped-data",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You promote a canary release to full traffic. The dashboard still shows a 25% cap. If the cap lives on the deployment, every path out of the canary phase has to remember to clear it.",
        },
        {
          _tag: "Paragraph",
          text: "In Motive, each active state owns a typed data object called a **facet**. Put the cap on `Canary` and an ordinary transition to `Full` drops it. The deployment ID stays on `Deployment` through both phases.",
        },
      ],
    },
    {
      id: "state-owns-the-lifetime",
      headingAlias: "beat-1",
      heading: "Choosing where a field belongs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "After `Preflight`, this deployment state machine enters `Rollout`. Its two regions run in parallel. `Traffic` chooses between `Canary` and `Full`, while `Telemetry` keeps the dashboard URL and alert settings. A rollback leaves both regions together.",
        },
        {
          _tag: "Code",
          filename: "deployment-rollout.ts",
          language: "ts",
          expand: false,
          code: sources.deployment,
        },
        {
          _tag: "Subheading",
          id: "state-scoped-lifetimes",
          headingAlias: "beat-2",
          text: "State-scoped lifetimes",
        },
        lifetimeLab,
        {
          _tag: "List",
          items: [
            {
              detail:
                "Try `StartRollout`, `BumpCanary`, then `MuteAlerts`. When you send `Promote`, what happens to `Canary.retries`? Why are the alerts still muted?",
            },
            {
              detail:
                "Send `Rollback`, then `RetryRollout`. The deployment ID stays the same. The new `Canary` and `Telemetry` start with their defaults again.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "`snapshot.at(Canary)` returns `Option.some(facet)` if `Canary` belongs to the snapshot's configuration and `Option.none()` otherwise. A canary with zero retries is still present. Motive retains the final configuration through terminal exit, including interruption, so a facet can still be present after the state machine stops.",
        },
        {
          _tag: "Paragraph",
          text: "See [Queries](/docs/data-and-queries/queries) for how to read a facet directly when TypeScript can prove the state is present.",
        },
      ],
    },
    {
      id: "schemas-defaults-and-types",
      heading: "Schemas, defaults, transforms, and types",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`State.Atomic`, `State.Compound`, and `State.Parallel` all build Effect `Schema.TaggedClass` constructors with the same signature:",
        },
        {
          _tag: "Code",
          filename: "state-fields.ts",
          language: "ts",
          expand: true,
          code: `import { State } from "@radiantops/motive"
import { Schema } from "effect"

const fieldsOrStruct = { channel: Schema.NonEmptyString }
export class MyState extends State.Atomic<MyState>()("MyState", fieldsOrStruct) {}`,
        },
        {
          _tag: "Paragraph",
          text: 'Pass the class itself as the first type argument (`Self`), or TypeScript reports `MissingSelf`. The tag must not contain `/` or `.`, and `_tag` is reserved by the class itself. (If two cousins in different branches need the same tag name, you can pass a brand as the second type argument `State.Atomic<MyState, Brand>()("Waiting")`, just like `Schema.TaggedClass`.)',
        },
        { _tag: "Paragraph", text: "The second argument describes the fields." },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "A plain fields record",
              detail:
                "(`{ channel: Schema.NonEmptyString, startedBy: Schema.NonEmptyString }`) when each field stands on its own.",
            },
            {
              lead: "A whole `Schema.Struct`",
              detail: "when you need struct-level refinements that span multiple fields.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Passing the `Schema.Struct` directly matters. If you spread `TrafficBand.fields` into a plain record instead of passing `TrafficBand` itself, you drop any `.check(...)` filter attached to the struct. Passing the struct preserves the cross-field check at construction, during `.update(...)`, and when decoding snapshots or checkpoints.",
        },
        {
          _tag: "Code",
          filename: "traffic-band.ts",
          language: "ts",
          expand: true,
          code: `import { State } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const TrafficBand = Schema.Struct({
  minPercent: Schema.Int,
  maxPercent: Schema.Int,
  maxErrorBps: Schema.FiniteFromString,
  retries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}).check(
  Schema.makeFilter(({ minPercent, maxPercent }) =>
    minPercent >= 0 && maxPercent <= 100 && minPercent <= maxPercent
      ? undefined
      : { path: ["maxPercent"], issue: "must stay within 0..100 and be >= minPercent" },
  ),
)

export class Canary extends State.Atomic<Canary>()("Canary", TrafficBand) {
  get span(): number {
    return this.maxPercent - this.minPercent
  }
}

export type CanaryInput = State.PropsOf<typeof Canary>
export type CanaryFacet = State.DataOf<typeof Canary>

const props: CanaryInput = { minPercent: 10, maxPercent: 50, maxErrorBps: 25 }
export const canary: CanaryFacet = new Canary(props)
export const encoded = Schema.encodeSync(Canary)(canary)`,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Constructor defaults (`Schema.withConstructorDefault`).",
              detail:
                "Wrap a constant default in `Effect.succeed(...)` (or `Effect.sync(...)` if you want a fresh value computed on each entry). Omitting that field when constructing the state or returning from a producer fills in the default automatically. If every field on a state is optional or defaulted, you do not need to seed that state in `init` or supply a producer when entering it.",
            },
            {
              lead: "Transforms (like `Schema.FiniteFromString`).",
              detail:
                'In TypeScript, constructors (`new Canary(...)`), transition producers, and `.update(...)` all work with the decoded constructor-input side (`maxErrorBps: 25`, a `number`), while durable checkpoints and wire payloads encode and decode the string form (`"25"`).',
            },
            {
              lead: "Refinements (`.check(Schema.makeFilter(...))`).",
              detail:
                "Checked whenever the state is constructed (at boot, on transition entry, or after `.update(...)` merges a patch) and whenever a snapshot is validated or decoded. If `BumpCanary` tries to patch `{ minPercent: 80, maxPercent: 20 }`, the schema rejects it before commit and the previous snapshot stays intact.",
            },
          ],
        },
        { _tag: "Subheading", text: "`State.PropsOf` vs `State.DataOf`" },
        {
          _tag: "Paragraph",
          text: "Use `State.PropsOf` for what you pass to the constructor and `State.DataOf` for what you read back.",
        },
        {
          _tag: "Table",
          headers: ["Type helper", "Underlying type", "What it includes", "Where you use it"],
          rows: [
            [
              "`State.PropsOf<typeof Canary>`",
              "`Schema.Struct.MakeIn<Fields>`",
              "Constructor input fields only. Defaulted and optional fields are optional, transforms take their decoded input type (`number` for `FiniteFromString`), no `_tag`, no class methods.",
              "Typing `new Canary(props)` arguments, transition producer return values, and helper builders.",
            ],
            [
              "`State.DataOf<typeof Canary>`",
              "`Canary` (the `Self` class instance)",
              'Concrete class instance with `_tag: "Canary"`, every field resolved to its decoded `Type` (defaults already populated), plus any methods or getters like `canary.span`.',
              "Typing values read from `snapshot.at(Canary)`, `Query.gen` (`yield* Canary`), and UI view components.",
            ],
          ],
        },
      ],
    },
    {
      id: "initialization-covers-the-active-path",
      heading: "Cover the initial configuration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When every state entered at startup has no fields (or only defaulted/optional fields), you can call `Statechart.make(Root)` with no `input` and no `init`. The moment any initially entered state has a required field, Motive requires you to declare an `input` schema and an `init` function:",
        },
        {
          _tag: "Code",
          filename: "deployment-init.ts",
          language: "ts",
          expand: true,
          code: `import { State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const DeploymentInput = Schema.Struct({
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
  requestedBy: Schema.NonEmptyString,
  changeTicket: Schema.NonEmptyString,
})

export class Deployment extends State.Compound<Deployment>()("Deployment", {
  deploymentId: Schema.NonEmptyString,
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Preflight])
}
export class Preflight extends State.Atomic<Preflight>()("Preflight", {
  requestedBy: Schema.NonEmptyString,
  checksPassed: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {}

export const DeploymentChart = Statechart.make(Deployment, {
  input: DeploymentInput,
  init: ({ input, instanceId }) => [
    new Deployment({
      deploymentId: instanceId,
      service: input.service,
      commitSha: input.commitSha,
    }),
    new Preflight({ requestedBy: input.requestedBy }),
  ],
})`,
        },
        { _tag: "Paragraph", text: "Here’s how `init({ input, instanceId })` works." },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "It is pure and receives decoded `input`.",
              detail:
                "The client and engine validate root IDs on admission. `Simulator.make` passes the supplied `name` straight through as `instanceId`.",
            },
            {
              lead: "It returns a fixed tuple of concrete state instances.",
              detail:
                "Return `[new Deployment(...), new Preflight(...)]`. Widening the tuple to an array fails with `SeedTupleMustBeFixed`. TypeScript checks whether each instance is structurally assignable to a state in the chart. A different class with the same tag and instance shape can pass that check. At boot, Motive compares constructors and rejects the foreign instance with `SeedMustBeInitiallyEntered`.",
            },
            {
              lead: "It must cover every required state on the initial active path, including parallel regions.",
              detail:
                "If a `State.Parallel` state is active at startup, every region is entered on boot, so `init` has to seed every region (and initial descendant) that has required fields. Same if a `State.Compound` uses `States.make(..., { initial: () => Target })` to jump straight to a deeper descendant: every state along that initial path with required fields needs a seed.",
            },
            {
              lead: "You can omit states with no required fields.",
              detail:
                "Above, `Preflight.checksPassed` has a constructor default (`0`), so `new Preflight({ requestedBy: input.requestedBy })` omits it. If `Preflight` had only defaulted fields, you could omit `new Preflight(...)` completely and Motive would still construct it with its defaults (or include it to override a default at startup).",
            },
            {
              lead: "`init` always requires an `input` schema.",
              detail:
                "Passing `init` without `input` fails with `InitRequiresInput`. If callers do not pass any startup payload and you only want to seed from `instanceId` or fixed values, declare `input: Schema.Void`.",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Which input fields reach the snapshot?",
          text: "The snapshot keeps the fields you put on states. Here `changeTicket` stays out of the snapshot, `requestedBy` lasts through preflight, and `commitSha` stays on the root throughout the deployment.",
        },
        { _tag: "Subheading", text: "Parallel initial paths" },
        {
          _tag: "Paragraph",
          text: "Suppose a second workflow starts directly in `Rollout` (with `Rollout` first in `Deployment.states`). Its initial active path is `Deployment -> Rollout -> [Traffic -> Canary, Telemetry]`. `Traffic` has no fields, so `init` returns a 4-tuple covering the four required states across both regions:",
        },
        {
          _tag: "Code",
          filename: "parallel-init.ts",
          language: "ts",
          expand: true,
          code: `import { State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const release = { service: Schema.NonEmptyString, commitSha: Schema.NonEmptyString }
const rollout = { channel: Schema.NonEmptyString, startedBy: Schema.NonEmptyString }
const window = { minPercent: Schema.Int, maxPercent: Schema.Int }
const metrics = { dashboardUrl: Schema.NonEmptyString }
const ParallelInput = Schema.Struct({
  ...release, ...rollout, ...window, ...metrics,
  maxErrorBps: Schema.Finite, changeTicket: Schema.NonEmptyString,
})

export class Deployment extends State.Compound<Deployment>()("Deployment", {
  deploymentId: Schema.NonEmptyString, ...release,
}) {
  static states = States.make(() => [Rollout, Live, RolledBack])
}
export class Rollout extends State.Parallel<Rollout>()("Rollout", rollout) {
  static states = States.make(() => [Traffic, Telemetry])
}
export class Traffic extends State.Compound<Traffic>()("Traffic") {
  static states = States.make(() => [Canary, Full])
}
export class Canary extends State.Atomic<Canary>()("Canary", {
  ...window, maxErrorBps: Schema.FiniteFromString,
}) {}
export class Full extends State.Atomic<Full>()("Full", { promotedBy: Schema.NonEmptyString }) {}
export class Telemetry extends State.Atomic<Telemetry>()("Telemetry", metrics) {}
export class Live extends State.Atomic<Live>()("Live", { finishedBy: Schema.NonEmptyString }) {}
export class RolledBack extends State.Atomic<RolledBack>()("RolledBack", { reason: Schema.String }) {}

export const DeploymentChart = Statechart.make(Deployment, {
  input: ParallelInput,
  init: ({ input, instanceId }) => [
    new Deployment({ deploymentId: instanceId, service: input.service, commitSha: input.commitSha }),
    new Rollout({ channel: input.channel, startedBy: input.startedBy }),
    new Canary({
      minPercent: input.minPercent,
      maxPercent: input.maxPercent,
      maxErrorBps: input.maxErrorBps,
    }),
    new Telemetry({ dashboardUrl: input.dashboardUrl }),
  ],
})`,
        },
        {
          _tag: "Paragraph",
          text: "TypeScript checks the tuple at `Statechart.make`. During assembly, Motive reports `InitiallyEnteredStatesNeedSeeds` if you omit `init` when seeds are required. At boot, Motive calls `init` and checks the constructors of the returned instances.",
        },
        {
          _tag: "Table",
          headers: ["Seed mistake in `init`", "TypeScript diagnostic or boot result"],
          rows: [
            [
              "Omit a required initially active state (including a parallel region)",
              "`InitiallyEnteredStatesNeedSeeds`",
            ],
            [
              "Seed a state not on the initial path (such as `Full` or `RolledBack`)",
              "`SeedMustBeInitiallyEntered`",
            ],
            ["Seed the same state twice", "`DuplicateSeed`"],
            ["Return a widened array instead of a fixed tuple", "`SeedTupleMustBeFixed`"],
            ["Pass `init` without declaring `input`", "`InitRequiresInput`"],
            ["Return an instance whose type matches no state in the chart", "`SeedMustBelongToChart`"],
            [
              "Substitute a different class with the same tag and instance shape",
              "Can pass TypeScript. Boot rejects the constructor with `SeedMustBeInitiallyEntered`.",
            ],
          ],
        },
        {
          _tag: "Subheading",
          id: "startup-seeding",
          headingAlias: "beat-3",
          text: "Startup seeding, parallel paths, and Schema checks",
        },
        startupLab,
        {
          _tag: "List",
          items: [
            {
              detail:
                "Try `billing-v19`. Where did `changeTicket` go? Compare `maxErrorBps` in the constructor input and the encoded JSON.",
            },
            {
              detail:
                "Compare `Omit init` with `Drop Telemetry seed`. The incomplete tuple gets past assembly in this lab because it bypasses TypeScript. At boot, constructing `Telemetry` without `dashboardUrl` fails with `SimulatorDefect`.",
            },
            {
              detail:
                "Choose `Reset` and try `80..20%`. The filter rejects the patch at `maxPercent`, so the snapshot number stays put.",
            },
          ],
        },
      ],
    },
    {
      id: "supplying-data-on-transitions",
      heading: "Supplying data on later transitions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Once the instance is running, new states enter through transitions (`on` and `always`), while states that stay active change through `.update(...)`.",
        },
        { _tag: "Subheading", text: "Single target vs multi-state pair lists" },
        {
          _tag: "Paragraph",
          text: "A positional producer (a function or a `Query`) supplies the explicit target. Pass it as the third argument of `on` or the second argument of `always`. Here the target is `Full`.",
        },
        {
          _tag: "Code",
          filename: "promote-canary.ts",
          language: "ts",
          expand: true,
          code: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Promote = Schema.TaggedStruct("Promote", { promotedBy: Schema.NonEmptyString })
const rules = Rules.of<typeof Traffic>()

export class Traffic extends State.Compound<Traffic>()("Traffic") {
  static states = States.make(() => [Canary, Full])
}
export class Canary extends State.Atomic<Canary>()("Canary") {
  static rules = rules(this, ({ on }) => [
    on(Promote, Full, ({ event }) => ({ promotedBy: event.promotedBy })),
  ])
}
export class Full extends State.Atomic<Full>()("Full", { promotedBy: Schema.NonEmptyString }) {}

export const TrafficChart = Statechart.make(Traffic, { accepts: [Promote] })`,
        },
        {
          _tag: "Paragraph",
          text: "Use a pair list `[[StateClass, producer], ...]` when several states need data, or when the only state needing data is an ancestor or a default child of the target. For example, `on(Start, Leaf, [[Parent, makeParent]])` supplies just the parent.",
        },
        {
          _tag: "Paragraph",
          text: "Here `FastTrack` targets `Full` directly, while `StartRollout` targets `Rollout` and enters `Canary` by default. Both paths also enter `Telemetry`.",
        },
        {
          _tag: "Code",
          filename: "rollout-producers.ts",
          language: "ts",
          expand: false,
          code: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const destination = {
  channel: Schema.NonEmptyString,
  startedBy: Schema.NonEmptyString,
  dashboardUrl: Schema.NonEmptyString,
}
const FastTrack = Schema.TaggedStruct("FastTrack", destination)
const StartRollout = Schema.TaggedStruct("StartRollout", {
  ...destination, minPercent: Schema.Int, maxPercent: Schema.Int, maxErrorBps: Schema.Finite,
})
const rules = Rules.of<typeof Deployment>()

export class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Preflight, Rollout])
}
export class Preflight extends State.Atomic<Preflight>()("Preflight") {
  static rules = rules(this, ({ on }) => [
    on(FastTrack, Full, [
      [Rollout, ({ event }) => ({ channel: event.channel, startedBy: event.startedBy })],
      [Full, ({ event }) => ({ promotedBy: event.startedBy })],
      [Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],
    ]),
    on(StartRollout, Rollout, [
      [Rollout, ({ event }) => ({ channel: event.channel, startedBy: event.startedBy })],
      [
        Canary,
        ({ event }) => ({
          minPercent: event.minPercent,
          maxPercent: event.maxPercent,
          maxErrorBps: event.maxErrorBps,
        }),
      ],
      [Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],
    ]),
  ])
}
export class Rollout extends State.Parallel<Rollout>()("Rollout", {
  channel: Schema.NonEmptyString, startedBy: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Traffic, Telemetry])
}
export class Traffic extends State.Compound<Traffic>()("Traffic") {
  static states = States.make(() => [Canary, Full])
}
export class Canary extends State.Atomic<Canary>()("Canary", {
  minPercent: Schema.Int, maxPercent: Schema.Int, maxErrorBps: Schema.FiniteFromString,
}) {}
export class Full extends State.Atomic<Full>()("Full", { promotedBy: Schema.NonEmptyString }) {}
export class Telemetry extends State.Atomic<Telemetry>()("Telemetry", {
  dashboardUrl: Schema.NonEmptyString,
}) {}

export const DeploymentChart = Statechart.make(Deployment, { accepts: [FastTrack, StartRollout] })`,
        },
        { _tag: "Subheading", text: "When producers run" },
        {
          _tag: "Paragraph",
          text: "All entry producers run **before** any target state enters. That means every producer in `[[Parent, makeParent], [Leaf, makeLeaf]]` reads from the **source** configuration (the states active before the transition) plus `meta` and, for `on`, the triggering `event`. The `Leaf` producer cannot read the newly constructed `Parent` yet.",
        },
        {
          _tag: "Paragraph",
          text: "If the leaf needs a value from that new parent, enter a first child with no required fields. Its `always` transition can then read the parent and supply the leaf.",
        },
        { _tag: "Subheading", text: "Patching vs re-entering" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`.update(Canary, ({ target, event }) => patch)`",
              detail:
                "patches `Canary` while it stays active. `target` is the current `Canary` facet. `state` is the facet of the state that owns the rule. Return just the fields you want to change. Motive validates the merged result against the state's Schema.",
            },
            {
              lead: "`.reenter()`",
              detail:
                "on a self-target or descendant target exits the state, constructs a fresh facet (resetting defaults), and runs entry again. Trying to supply entry props for a state that is retained without `.reenter()` fails with `TransitionPropsTargetMustBeEntered`.",
            },
          ],
        },
        { _tag: "Subheading", text: "Entry producer diagnostics" },
        {
          _tag: "Table",
          headers: ["Transition producer mistake", "Diagnostic"],
          rows: [
            [
              "Missing a required state anywhere on the entry path (parent, leaf, or parallel region)",
              "`EnteredStatesNeedProducers` (TypeScript) or `TargetOfFieldedStateNeedsProducer` (assembly)",
            ],
            [
              "Supplying entry props for a state that is not entered (or retained without `.reenter()`)",
              "`TransitionPropsTargetMustBeEntered`",
            ],
            ["Listing the same state twice in a pair list", "`DuplicateEntryProducer`"],
            ["Returning missing, mistyped, or extra fields", "`ExactConstructorInputRequired`"],
            [
              "Targeting multiple parallel regions `[A, B]` with a single positional producer instead of a pair list",
              "`ParallelTargetsNeedProducerPairs`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Try the pair list in [State-scoped lifetimes](#state-scoped-lifetimes). Send `StartRollout` and watch `Rollout`, `Canary`, and `Telemetry` enter in one step.",
        },
      ],
    },
  ],
})

// Keep published PackingList URLs runnable independently of the reference page’s labs.
const program = {
  lessonId: lesson.id,
  filename: "data-and-facets.ts",
  mode: "browser",
} as const
export const dataAndFacets: PublishedLesson = {
  lesson,
  examples: [
    {
      ...program,
      id: "data-and-facets-01",
      title: "Data & Facets · Inspect state-scoped fields",
      summary: "Inspect the default order ID on PackingList and the items on Collecting.",
      chart: PackingListChart,
      sourceCode: excerpt(sources.facets, "import", "export const finish")
        .replace("Simulator, ", "")
        .replace("Result, ", ""),
    },
    {
      ...program,
      id: "data-and-facets-02",
      title: "Data & Facets · Leave Collecting to clear items",
      summary: "Send FinishPacking and check which facet survives in Diff.",
      chart: PackingListChart,
      sourceCode: sources.facets,
    },
    {
      ...program,
      id: "data-and-facets-03",
      title: "Data & Facets · Seed startup states from input",
      summary: "Edit the order and run it again to see how init seeds PackingList and Collecting.",
      chart: SeededPackingListChart,
      sourceCode: sources.facetsSeeded,
    },
  ],
}
