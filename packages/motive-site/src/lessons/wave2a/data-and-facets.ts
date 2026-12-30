import { lifetimeLab, startupLab } from "../../demos/DataAndFacetsExplorable.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

export const dataAndFacets = defineLesson({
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
          text: "Most state machine bugs with data come from the same habit: sticking every field on a single root context object and making half of them nullable or optional. Before long, `rollbackReason` is sitting on a live deployment, `canaryPercent` is still `25` after you promoted to 100%, and every consumer has to remember which flags mean which fields are safe to read.",
        },
        {
          _tag: "Paragraph",
          text: "Motive splits an instance's data across the active states themselves. Each active state holds its own typed data object (a **facet**). When a state enters, its facet is constructed and validated. While that state stays active, its facet stays put across child transitions. The moment that state exits, its facet disappears from the snapshot automatically.",
        },
        {
          _tag: "Paragraph",
          text: "Everything on this page uses one machine: a **Deployment** rollout that moves through preflight checks, a parallel rollout phase (traffic shifting alongside telemetry), and either a live release or a rollback.",
        },
      ],
    },
    {
      id: "state-owns-the-lifetime",
      heading: "Choosing where a field belongs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Put a field on the narrowest state that stays active for the entire time that field should exist. If a value belongs to the whole machine, put it on the root. If it belongs to one phase or one region, put it on that state instead.",
        },
        { _tag: "Paragraph", text: "Take a deployment rollout with this shape:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Deployment` (`State.Compound`, root) owns `deploymentId`, `service`, and `commitSha`.",
            },
            { detail: "`Preflight` (`State.Atomic`) owns `requestedBy` and `checksPassed`." },
            {
              detail:
                "`Rollout` (`State.Parallel`) owns `channel` and `startedBy`, with two parallel regions:",
              points: [
                "`Traffic` (`State.Compound`, no fields) chooses between `Canary` (`minPercent`, `maxPercent`, `maxErrorBps`, `retries`) and `Full` (`promotedBy`).",
                "`Telemetry` (`State.Atomic`) owns `dashboardUrl` and `alertsMuted`.",
              ],
            },
            { detail: "`Live` (`State.Atomic`) owns `finishedBy`." },
            { detail: "`RolledBack` (`State.Atomic`) owns `reason`." },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Look at what that tree buys you without writing a single cleanup action:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Parent fields survive child transitions.",
              detail:
                "Moving from `Canary` to `Full` keeps `Deployment` (`service`, `commitSha`), `Rollout` (`channel`, `startedBy`), and the parallel peer `Telemetry` (`dashboardUrl`, `alertsMuted`) untouched.",
            },
            {
              lead: "Exiting states drop their data automatically.",
              detail:
                "Leaving `Preflight` drops `requestedBy` and `checksPassed`. Leaving `Canary` for `Full` drops the canary window and retry count. Triggering `Rollback` on `Rollout` exits `Rollout`, `Traffic`, `Canary` or `Full`, and `Telemetry` together, leaving only `Deployment` and `RolledBack.reason` on the snapshot.",
            },
            {
              lead: "Re-entry starts fresh.",
              detail:
                "If `RetryRollout` leaves `RolledBack` and enters `Rollout` again, `RolledBack.reason` is gone and `Canary.retries` and `Telemetry.alertsMuted` construct fresh from their defaults. Stale state from the failed attempt cannot leak into the retry.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "When you inspect a snapshot directly, `snapshot.at(StateClass)` returns `Option.Option<State.DataOf<typeof StateClass>>`: `Option.some(facet)` while that state is active, and `Option.none()` once it exits. There is no ambiguity between an absent canary phase (`Option.none()`) and a canary with `retries: 0`. (In [Queries](/docs/data-and-queries/queries), you will see how `Query.gen` and `chart.at(Canary).select(...)` turn that same ownership tree into strict, non-optional reads wherever activation is proven.)",
        },
        {
          _tag: "Code",
          filename: "deployment-rollout.ts",
          language: "ts",
          expand: false,
          code: sources.deployment,
        },
        { _tag: "Subheading", id: "state-scoped-lifetimes", text: "State-scoped lifetimes" },
        lifetimeLab,
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Prove parallel survival:",
              detail:
                "Start the rollout, mute alerts in `Telemetry`, then send `Promote`. Check that `Canary` is `None`, `Full` is active, and `Telemetry.alertsMuted` is still `true` alongside `Rollout.channel` and `Deployment.commitSha`.",
            },
            {
              lead: "Prove fresh re-entry:",
              detail:
                "Trigger `Rollback`, confirm `Rollout`, `Full`, and `Telemetry` are all `None` while `Deployment` survives, then send `RetryRollout`. Check that `RolledBack` is `None`, `Canary.retries` reset to `0`, and `Telemetry.alertsMuted` reset to `false`.",
            },
          ],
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
        { _tag: "Paragraph", text: "For the second argument, you have two choices:" },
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
        { _tag: "Paragraph", text: "Three Schema features show up constantly on real states:" },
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
          text: "When you write helper functions, producer factories, or UI props around a state class, reach for these two type helpers instead of re-declaring interfaces by hand:",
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
        { _tag: "Paragraph", text: "A few rules govern `init({ input, instanceId })`:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "It is pure and receives decoded `input`.",
              detail:
                "By the time `init` runs, Motive has already decoded the caller's startup payload through `input` and validated `instanceId`.",
            },
            {
              lead: "It returns a fixed tuple of concrete state instances.",
              detail:
                "Return `[new Deployment(...), new Preflight(...)]`, not a widened array like `State[]` (widening fails with `SeedTupleMustBeFixed`). Every element must be an instance of the exact state class mounted in this state machine (`SeedMustBelongToChart` otherwise).",
            },
            {
              lead: "It must cover every required state on the initial active path, including parallel regions.",
              detail:
                "If a `State.Parallel` state is active at startup, every region is entered on boot, so `init` has to seed every region (and initial descendant) that has required fields. Same if a `State.Compound` uses `States.make(..., { initial: () => Target })` to jump straight to a deeper descendant: every state along that initial path with required fields needs a seed.",
            },
            {
              lead: "States with defaults are optional in the tuple.",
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
          title: "Why `input` is not copied onto the snapshot automatically",
          text: "A Motive snapshot has no hidden `snapshot.input` bag. Once `init` finishes, any field from `input` that you did not place on an active state is gone (like `changeTicket` above if you only used it to derive something or never stored it). That is deliberate: startup payloads often carry bootstrap-only data (an intake ticket, an initial checklist, a requester) that should live on an initial child state and disappear when that phase finishes, rather than clinging to every checkpoint for the rest of the instance's life. If a startup fact needs to survive every transition, put it on the root state in `init`.",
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
          text: "Drop `new Telemetry(...)`, add `new RolledBack(...)`, or pass `new Canary(...)` twice, and TypeScript catches the mistake right at `Statechart.make` (and Motive checks actual constructors again at assembly and boot so casts cannot sneak broken seeds past it).",
        },
        {
          _tag: "Table",
          headers: ["Seed mistake in `init`", "Diagnostic"],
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
            ["Seed an instance from another state machine", "`SeedMustBelongToChart`"],
          ],
        },
        {
          _tag: "Subheading",
          id: "startup-seeding",
          text: "Startup seeding, parallel paths, and Schema checks",
        },
        startupLab,
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Start `billing-v19` and inspect boot `#1`:",
              detail:
                "Confirm all four required states (`Deployment`, `Rollout`, `Canary`, `Telemetry`) are populated in parallel at `#1`, `Traffic` has no fields to seed, and `changeTicket` does not appear on the snapshot.",
            },
            {
              lead: "Break `init`, then break `TrafficBand`:",
              detail:
                "Trigger `Drop Telemetry seed` to observe `InitiallyEnteredStatesNeedSeeds`, return to a valid preset, and trigger the inverted `80..20%` canary window to see the `Schema.Struct` filter reject the step without changing `seq`.",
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
          text: "When a transition enters one state that needs data, pass a producer function (or a `Query`) as the third argument:",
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
          text: "When a transition enters **more than one** state that needs data, pass a pair list `[[StateClass, producer], ...]` instead. This happens in two common cases:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Entering a `Compound` parent and its initial child together",
              detail: "(or targeting a deep leaf inside a compound parent).",
            },
            {
              lead: "Entering a `Parallel` state",
              detail:
                "(or targeting orthogonal regions `[Canary, Telemetry]` together), where the parent and multiple regions all enter in the same step.",
            },
          ],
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
        {
          _tag: "Paragraph",
          text: "Even with a single target, a pair list works whenever an enclosing parent or default child along the entry path needs fields too (`on(Start, Leaf, [[Parent, makeParent], [Leaf, makeLeaf]])`).",
        },
        { _tag: "Subheading", text: "One timing rule to keep in mind" },
        {
          _tag: "Paragraph",
          text: "All entry producers run **before** any target state enters. That means every producer in `[[Parent, makeParent], [Leaf, makeLeaf]]` reads from the **source** configuration (the states active before the transition) plus the triggering `event` and `meta`. The `Leaf` producer cannot read the newly constructed `Parent` yet.",
        },
        {
          _tag: "Paragraph",
          text: "If a leaf genuinely needs a value computed from the newly constructed parent, you have two clean options: compute that value once in a helper called from the event/source, or enter a default-constructible first child and take an `always` edge whose producer reads the now-active parent.",
        },
        { _tag: "Subheading", text: "Patching vs re-entering" },
        {
          _tag: "Paragraph",
          text: "Notice the difference between changing a state that stays active and entering it fresh:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`.update(StateClass, ({ target, event }) => patch)`",
              detail:
                "modifies a state that stays active across the transition. `target` is the current facet of `StateClass` (while `state` is the facet of the rule's owning state). You only return the fields you want to change; untouched fields survive, and the merged result is re-validated against the state's Schema.",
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
              "`EnteredStatesNeedProducers` (typecheck) / `TargetOfFieldedStateNeedsProducer` (assembly)",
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
