import { breakIdentifier, type SiteView } from "../../components/Html.js"
import { DualOccurrenceLab, OccurrenceProbeLab } from "../../demos/NamedOccurrencesExplorables.js"
import { defineLesson } from "../authoring.js"

function renderCode<Msg>(h: SiteView<Msg>, code: string) {
  return h.code.class("ms-inline-code").children(code.length > 14 ? breakIdentifier(h, code, true) : code)
}

const aliases = `const Hero = RenderAsset.as("Hero")
const Thumbnail = RenderAsset.as("Thumbnail")`

export const namedOccurrences = defineLesson({
  id: "multiplicity/named-occurrences",
  title: "Named Occurrences with .as",
  pageLayout: "reference",
  examplePrefix: "named-occurrences",
  deck: "Mount one Activity, child state machine, Timer, or Resource provider more than once with .as(name) so each site gets its own inputs, channels, and lifecycle while sharing one handler binding.",
  summary:
    "You declare the Activity once, call .as(...) for each named site you want to mount, and still implement the Effect handler only once in chart.toLayer(...).",
  keywords: ["Hero", "Thumbnail", "singular", "alias", "namespace", "retry", "RenderAsset"],
  symbols: [
    "RenderAsset.as",
    ".as",
    ".batch",
    ".each",
    "invoke",
    "spawn",
    "arm",
    "provide",
    "Thumbnail.Done",
    "Hero.Error",
    ".reenter",
    "occurrence",
    "Statechart.make",
  ],
  diagnostics: [
    "InvalidOccurrenceName",
    "OccurrenceNameReserved",
    "ResourceNameReserved",
    "InvalidResourceName",
    "DuplicateOccurrence",
    "OccurrenceMountsAtMostOnce",
    "InvalidOccurrence",
    "ResourceSiteRequired",
    "ConflictingDefinition",
    "WorkOutcomeNeedsHandler",
    "AmbiguousInjection",
    "AmbiguousResourceProvider",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "two-mounts-one-handler",
      heading: "Running the same Activity twice in one state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you need to run the same Activity twice while a single state is active, reach for `.as(name)`. You declare the Activity once, call `.as(...)` for each named site you want to mount, and still implement the Effect handler only once in `chart.toLayer(...)`.",
        },
        { _tag: "Code", language: "ts", expand: true, code: aliases },
        {
          _tag: "Paragraph",
          text: "Say a `Rendering` state needs to produce both a 1600px hero banner and a 320px thumbnail from the same `RenderAsset` Activity. You want different inputs, separate retry budgets, and independent `Done` and `Error` transitions so a thumbnail failure can degrade gracefully while the hero render keeps running. You do not want to duplicate `RenderAsset` or copy-paste its Effect handler.",
        },
        {
          _tag: "Code",
          filename: "asset-release.ts",
          language: "ts",
          expand: false,
          code: `import {
  Activity,
  Retry,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { Effect, Layer, Option, Schedule, Schema } from "effect"

const RenderFailed = Schema.TaggedStruct("RenderFailed", {
  reason: Schema.String,
})

const RenderAsset = Activity.make("RenderAsset", {
  input: Schema.Struct({ variant: Schema.String, width: Schema.Int }),
  success: Schema.String,
  error: RenderFailed,
})

${aliases}

const RetryRender = Retry.make("RetryRender", {
  input: Schema.Struct({ maxRetries: Schema.Int }),
})

const rules = Rules.of<typeof AssetRelease>()

class AssetRelease extends State.Compound<AssetRelease>()("AssetRelease") {
  static states = States.make(() => [Rendering, Ready, Failed])
}

class Rendering extends State.Atomic<Rendering>()("Rendering", {
  heroFile: Schema.Option(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(Option.none())),
  ),
  thumbnailFile: Schema.Option(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(Option.none())),
  ),
  thumbnailWarning: Schema.Option(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(Option.none())),
  ),
}) {
  static rules = rules(this, ({ always, invoke, on }) => [
    invoke(Hero, () => ({ variant: "hero", width: 1600 })).retry(RetryRender, () => ({
      maxRetries: 2,
    })),
    invoke(Thumbnail, () => ({ variant: "thumbnail", width: 320 })).retry(RetryRender, () => ({
      maxRetries: 1,
    })),

    on(Hero.Done).update(Rendering, ({ event }) => ({
      heroFile: Option.some(event.value),
    })),
    on(Hero.Error, Failed, ({ event }) => ({ reason: event.error.reason })),

    on(Thumbnail.Done).update(Rendering, ({ event }) => ({
      thumbnailFile: Option.some(event.value),
    })),
    on(Thumbnail.Error).update(Rendering, ({ event }) => ({
      thumbnailWarning: Option.some(event.error.reason),
    })),

    always(Ready, ({ state }) => ({
      heroFile: Option.getOrThrow(state.heroFile),
      thumbnailFile: state.thumbnailFile,
      thumbnailWarning: state.thumbnailWarning,
    })).when(
      ({ state }) =>
        Option.isSome(state.heroFile) &&
        (Option.isSome(state.thumbnailFile) || Option.isSome(state.thumbnailWarning)),
    ),
  ])
}

class Ready extends State.Atomic<Ready>()("Ready", {
  heroFile: Schema.String,
  thumbnailFile: Schema.Option(Schema.String),
  thumbnailWarning: Schema.Option(Schema.String),
}) {}

class Failed extends State.Atomic<Failed>()("Failed", {
  reason: Schema.String,
}) {}

export const AssetReleaseChart = Statechart.make(AssetRelease)

export const AssetReleaseLive = AssetReleaseChart.toLayer({
  activities: {
    RenderAsset: RenderAsset.of(({ address, input }) =>
      Effect.logInfo(\`Rendering \${address.occurrence} at \${address.statePath}\`).pipe(
        Effect.as(\`\${input.variant}-\${input.width}.webp\`),
      ),
    ),
  },
  retries: {
    RetryRender: ({ input }) => Schedule.recurs(input.maxRetries),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`,
        },
        DualOccurrenceLab,
        { _tag: "Paragraph", text: "Notice what happens in `AssetReleaseChart.toLayer(...)`:" },
        {
          _tag: "List",
          items: [
            {
              detail:
                "There is **no** `activities.Hero` or `activities.Thumbnail` key. Both mounts route through `activities.RenderAsset`, keyed by the base definition tag.",
            },
            {
              detail:
                'Inside that single handler, `address.occurrence` tells you which mount is running (`"Hero"` or `"Thumbnail"`), and `address.statePath` tells you which state owns it (`"Rendering"`).',
            },
            {
              detail:
                "`Hero.Done` and `Thumbnail.Done` never cross-talk. If `Thumbnail` fails once, `RetryRender` retries only `Thumbnail` (up to 1 retry) without touching `Hero`'s attempt count or in-flight execution. If `Thumbnail` exhausts its budget, `Thumbnail.Error` records `thumbnailWarning` on `Rendering` and `Hero` keeps running.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "You can also mount the base definition directly alongside an alias (for example, `invoke(RenderAsset, ...)` plus `invoke(Thumbnail, ...)`). Every definition doubles as its own default singular occurrence whose name equals its base tag. Giving both sites explicit `.as(...)` names just makes the rules read symmetrically when neither mount is special.",
        },
      ],
    },
    {
      id: "site-identity",
      heading: "What .as() isolates vs. what it shares",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Calling `.as(name)` does not create a second definition. It creates a frozen occurrence handle tied back to the original definition. Everything that belongs to **how the work is implemented** stays shared; everything that belongs to **a specific mounted slot in the state machine** is isolated.",
        },
        {
          _tag: "Table",
          renderCode,
          headers: ["Concern", "Shared with base definition", "Isolated per `.as()` occurrence"],
          rows: [
            [
              "Handler / registration",
              "One binding in `chart.toLayer(...)` (`activities`, `timers`, `Resource.toLayer`, `Port.toLayer`, or one child state machine registration)",
              "Handler receives the alias in `address.occurrence` and owner path in `address.statePath`",
            ],
            [
              "Schema contract",
              "Same `input`, `success`/`output`, `error`, `sends`, `emits`, or Resource key/value/profile schemas",
              "Each mount supplies its own `input` producer (or Resource `profile`, `capacity`, `discipline`, `exclusive`)",
            ],
            [
              "Identity and durability",
              "Same base `tag` (or child chart name)",
              "Distinct compiled mount ID (`mount:<stateId>/<space>/<name>`), runtime `ref`, and durable `idempotencyKey`",
            ],
            [
              "Outcome and control channels",
              "Same channel shapes",
              "Separate `.Done`, `.Error`, `.Defect`; separate `Child.events.*` and `Child.emits.*`; separate Timer `.restart()` and `.cancel()`",
            ],
            [
              "Retries, deadlines, and capacity",
              "One `retries` handler tag if shared",
              "Independent `.retry(...)` policy, input, and attempt budget; independent Timer deadline; independent Resource capacity pool and ledger",
            ],
          ],
        },
        { _tag: "Paragraph", text: "That same rule applies across all four mountable primitives:" },
        {
          _tag: "List",
          items: [
            {
              lead: "Activities (including Port Activities):",
              detail:
                '`RenderAsset.as("Hero")` and `Gateway.authorize.as("Deposit")` share the single Activity or Port Layer binding while isolating inputs, retries, `idempotencyKey`, and `Done`/`Error`/`Defect` channels.',
            },
            {
              lead: "Child state machines and forward contracts:",
              detail:
                '`ReviewChart.as("Legal")` and `ReviewChart.as("Editorial")` spawn separate child instances of the same registered child state machine. `Legal.events.Approve` sends mail only to the `Legal` child, and `Legal.emits.Progress` tracks only `Legal`\'s emission cursor (`childThrough`).',
            },
            {
              lead: "Timers:",
              detail:
                '`Deadline.as("SoftWarning")` and `Deadline.as("HardTimeout")` share one `timers.Deadline` binding (reading `input` or `address.occurrence` to pick a duration), arm independent deadlines, and let `.cancel(SoftWarning)` or `.restart(SoftWarning)` operate without disturbing `HardTimeout`.',
            },
            {
              lead: "Resource providers:",
              detail:
                '`Pool.as("Fast")` and `Pool.as("Bulk")` share one `Pool.toLayer(...)` hook recipe, while each `provide(Fast, ...)` and `provide(Bulk, ...)` owns its own capacity, exclusivity flag, scheduling discipline, profile, and `Chart.resource(Fast).ledger` projection. If both providers are active at the same time, use `Pool.slot(...)` with `.using(slot)` or `.bind(Child.Pool, Fast)` so consumers do not hit `AmbiguousResourceProvider`.',
            },
          ],
        },
        { _tag: "Subheading", text: "Watch out for reentry scope" },
        {
          _tag: "Paragraph",
          text: "Mounting two `.as()` occurrences on the **same state** means they share that state's lifetime. Entering `Rendering` starts both; leaving or calling `.reenter()` on `Rendering` cancels and restarts both. If you need to restart `Thumbnail` on its own without cancelling or throwing away `Hero`, place them in sibling regions of a `State.Parallel`, wrapping each side in its own `State.Compound` so `.reenter()` stays local to that side instead of reentering the parallel parent. (For Timers, you do not need separate states just to reset a deadline because `.restart(SoftWarning)` and `.cancel(SoftWarning)` work in place.)",
        },
      ],
    },
    {
      id: "choosing-as-batch-each",
      heading: "When to use .as() vs. .batch() vs. .each()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "All three share the same single handler binding in `chart.toLayer(...)`. The difference is how many occurrences you have and whether you know their names when you write the state machine:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Use `.as(name)`",
              detail:
                "when you have a small, statically known set of distinct roles (`Hero` and `Thumbnail`, `SoftWarning` and `HardTimeout`, `Fast` and `Bulk` pools) and you want dedicated rules, retry budgets, or child mail targets for each one. Works on Activities, child state machines, Timers, and Resource providers.",
            },
            {
              lead: "Use `.batch(name)`",
              detail:
                "when the roster comes from runtime data, you want to freeze that roster once on state entry, and you want one aggregate `Done` barrier carrying `Readonly<Record<string, Exit>>`. Works on Activities and child state machines (not Timers or Resources).",
            },
            {
              lead: "Use `.each(name)`",
              detail:
                "when the keyed roster changes while the state stays active and Motive should reconcile additions, removals, and per-key `.restart()` / `.cancel()` continuously. Works on Activities, child state machines, and Timers (not Resources).",
            },
          ],
        },
      ],
    },
    {
      id: "namespaces-and-diagnostics",
      heading: "Naming rules, namespaces, and diagnostics",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive checks occurrence names and mounts across three stages: **compile time** (TypeScript types at `.as()` and `Statechart.make`), **declaration runtime** (the `.as()` call itself), and **assembly** (synchronous graph validation inside `Statechart.make`).",
        },
        { _tag: "Subheading", text: "Namespaces on a single state" },
        {
          _tag: "Paragraph",
          text: "Every mount gets a compiled identity of `mount:<stateId>/<space>/<occurrenceName>`. On a single state:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Activities and child state machines share one namespace",
              detail:
                '(`Activity`). Mounting an Activity named `"Audit"` and a child state machine named `"Audit"` on the same state fails assembly with `DuplicateOccurrence`.',
            },
            {
              lead: "Timers have their own namespace",
              detail:
                '(`Timer`). A Timer named `"Audit"` can live on the same state as an Activity or child named `"Audit"`.',
            },
            {
              lead: "Resource providers have their own namespace",
              detail:
                '(`Provider`). A Resource provider named `"Audit"` can live alongside an Activity, child, or Timer named `"Audit"` on the same state.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Across **different states**, the state ID differs, so two states can each mount a separate `.as("Check")` object with the same string name. What you cannot do is mount the **same** occurrence object reference twice in one placement scope: `on(Alias.Done)` and `Simulator.resolve(Alias, ...)` identify a mount by object identity, so reusing one alias on two states fails assembly with `OccurrenceMountsAtMostOnce`. (Inside a `Component`, each placement gets its own projected copy of the component\'s mounts, so two placements of the same component work cleanly; qualify references from outside with `Left.activities.<Name>` or `Left.timers.<Name>` to avoid `AmbiguousInjection`.)',
        },
        OccurrenceProbeLab,
        { _tag: "Subheading", text: "Complete diagnostic reference" },
        {
          _tag: "Table",
          renderCode,
          headers: ["Trigger / mistake", "Stage in `0.1.3`", "Diagnostic", "How to fix it"],
          rows: [
            [
              '`RenderAsset.as("RenderAsset")` (reusing base tag on Activity, child, or Timer)',
              "Compile time and runtime",
              "`InvalidOccurrenceName` at compile time and `OccurrenceNameReserved` at runtime",
              "Pick an alias that differs from the base definition's tag. The base definition itself is already the default occurrence.",
            ],
            [
              'Empty string `""` or dotted name `"hero.thumb"` on Activity, child, or Timer `.as()`',
              "Compile time (literals) and runtime (dynamic strings / casts)",
              "`InvalidOccurrenceName`",
              "Use a nonempty, dot-free name.",
            ],
            [
              '`Pool.as("Pool")` on a Resource',
              "Runtime (`.as()` call)",
              "`ResourceNameReserved`",
              "Pick a provider alias that differs from `Pool.tag`, or mount `Pool` directly as the default provider.",
            ],
            [
              '`Pool.as("")` or `Pool.as("fast.pool")` on a Resource',
              "Runtime (`.as()` call)",
              "`InvalidResourceName`",
              "Use a nonempty, dot-free provider name.",
            ],
            [
              "Two mounts on the same state resolving to the same `(state, space, name)`, including an Activity and child sharing a name",
              "Assembly (`Statechart.make` / component placement)",
              "`DuplicateOccurrence`",
              "Give one of the mounts a distinct `.as(name)`. Remember Activities and children share one namespace on a state; Timers and Resources have their own.",
            ],
            [
              "Mounting the same occurrence object (base definition or one `.as()` object) on two states in the same scope",
              "Assembly (`Statechart.make`)",
              "`OccurrenceMountsAtMostOnce`",
              "Create a separate `.as(...)` call for each state that mounts the work.",
            ],
            [
              "Spreading an Activity, Timer, or child occurrence (`const copy = { ...Hero }`)",
              "Assembly (`Statechart.make`)",
              "`InvalidOccurrence`",
              "Pass the original definition or `.as()` return value. Motive tracks valid sites internally (`Activity.isActivity`, `Occurrence.isSite`) and rejects copies.",
            ],
            [
              "Spreading a Resource provider (`const copy = { ...Fast }`)",
              "Assembly (`Statechart.make`)",
              "`ResourceSiteRequired`",
              "Pass the original `Resource` or `Resource.as(...)` value (`Resource.isSite`).",
            ],
            [
              "Two different Activity, Timer, or Retry definitions with the same base tag mounted in one state machine",
              "Assembly (`Statechart.make`)",
              "`ConflictingDefinition`",
              "Reuse one definition with `.as(...)` instead of declaring two definitions with the same tag, or give distinct definitions distinct tags.",
            ],
            [
              "Mounting `Thumbnail` without unconditional `on(Thumbnail.Done)` (or `on(Thumbnail.Error)` when it can fail)",
              "Compile time and assembly (`Statechart.make`)",
              "`WorkOutcomeNeedsHandler`",
              "Handle each alias's own outcome channels; a listener on `RenderAsset.Done` does not cover `Thumbnail.Done`.",
            ],
            [
              "Referencing an unqualified component mount when multiple placements of that component exist",
              "Assembly (`Statechart.make`) or Simulation (`Simulator.resolve` / `fireTimer`)",
              "`AmbiguousInjection`",
              "Qualify the occurrence through its placement (`Left.activities.Render`, `Left.timers.Reminder`, `Left.children.Worker`, `Left.resources.Pool`).",
            ],
            [
              "Mounting two guaranteed-active `Resource.as()` providers of the same Resource visible to an unqualified consumer",
              "Assembly (`Statechart.make`)",
              "`AmbiguousResourceProvider`",
              "Introduce a `Resource.slot(...)` and bind each consumer explicitly with `.using(slot)` or `.bind(Child.Slot, Fast)`, or scope each provider to a separate branch.",
            ],
          ],
        },
      ],
    },
  ],
})
