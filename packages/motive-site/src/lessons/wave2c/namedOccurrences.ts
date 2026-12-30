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
  deck: "Use `.as(name)` to mount an Activity, child state machine, Timer, or Resource provider in more than one place.",
  summary:
    "Hero and Thumbnail use one RenderAsset handler. Each has its own input, retry budget, and outcome.",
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
          text: "A `Rendering` state needs a hero banner and a thumbnail. Give each render a name so the chart can handle their results separately.",
        },
        {
          _tag: "Code",
          filename: "render-aliases.ts",
          language: "ts",
          expand: true,
          code: `import { Activity } from "@radiantops/motive"
import { Schema } from "effect"

const RenderAsset = Activity.make("RenderAsset", {
  success: Schema.String,
})

${aliases}`,
        },
        {
          _tag: "Paragraph",
          text: "The full example adds inputs and a modeled failure. `Hero` gets two retries at 1600px. `Thumbnail` gets one at 320px. Fail the thumbnail twice, then resolve the hero. The release reaches `Ready` with a warning and the hero file.",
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
        {
          _tag: "Paragraph",
          text: 'Bind both renders once under `activities.RenderAsset` in `AssetReleaseChart.toLayer(...)`. The handler sees `"Rendering"` in `address.statePath` and either `"Hero"` or `"Thumbnail"` in `address.occurrence`.',
        },
        {
          _tag: "Paragraph",
          text: "A retry keeps the same work reference and advances only that render’s attempt count. If `Thumbnail` exhausts its budget, `Thumbnail.Error` records `thumbnailWarning` on `Rendering` and `Hero` keeps running.",
        },
        {
          _tag: "Paragraph",
          text: "The definition itself is the default occurrence. You can pair `invoke(RenderAsset, ...)` with `invoke(Thumbnail, ...)` if only the second render needs an alias.",
        },
      ],
    },
    {
      id: "site-identity",
      heading: "What .as() isolates vs. what it shares",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each `.as(name)` call creates a frozen handle for one mount. The definition supplies the schemas and the implementation stays shared. Provide Port and Resource Layers alongside chart registration, outside `chart.toLayer(...)`.",
        },
        {
          _tag: "Table",
          renderCode,
          headers: ["Primitive", "Shared binding", "Per occurrence"],
          rows: [
            [
              "Activity or Port Activity",
              "`chart.toLayer(...)` binds `activities`. A Port supplies its own Layer.",
              "The handler gets `address.occurrence`, `address.statePath`, `subject.ref`, and a distinct `idempotencyKey`. Each invocation has its own input and retry budget.",
            ],
            [
              "Child state machine",
              "One registration for the child chart",
              "Each site spawns its own instance with separate input, messages, outcomes, and retries.",
            ],
            [
              "Timer",
              "`chart.toLayer(...)` binds `timers`.",
              "Each deadline has its own `subject.ref`. The binding gets `address.occurrence` and `address.statePath`, with no `idempotencyKey`.",
            ],
            [
              "Resource provider",
              "`Pool.toLayer(...)` supplies the hooks.",
              "Each provider owns its capacity and ledger. Hooks receive `provider`, `owner`, `profile`, and `grant`. They have no `address.occurrence` or work member `ref`.",
            ],
          ],
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Activities.",
              detail:
                'Use `RenderAsset.as("Hero")` or `Gateway.authorize.as("Deposit")` for a Port member. Listen for `Hero.Done` or `Deposit.Done` on the alias.',
            },
            {
              lead: "Children.",
              detail:
                'With `ReviewChart.as("Legal")` and `ReviewChart.as("Editorial")`, use `Legal.events.Approve` to send to Legal and `Legal.emits.Progress` to hear only its updates. Forward contracts support the same syntax.',
            },
            {
              lead: "Timers.",
              detail:
                'Arm `Deadline.as("SoftWarning")` and `Deadline.as("HardTimeout")` together. Both `.restart(SoftWarning)` and `.cancel(SoftWarning)` leave `HardTimeout` alone.',
            },
            {
              lead: "Resources.",
              detail:
                'Mount `Pool.as("Fast")` and `Pool.as("Bulk")` with `provide`. On the consumer, `.using(slot)` declares an open requirement. The parent selects a provider with `spawn(Child).bind(Child.Slot, Fast)`. Across roots, bind the destination in `slots` at registration.',
            },
          ],
        },
        { _tag: "Subheading", text: "When both renders restart" },
        {
          _tag: "Paragraph",
          text: "Leaving `Rendering` cancels any outstanding work. Entering it again starts both renders fresh. A self-transition with `.reenter()` does both in one step.",
        },
        {
          _tag: "Paragraph",
          text: "To restart just `Thumbnail`, put the renders in sibling regions of a `State.Parallel`. Give each region its own `State.Compound` and reenter only the state that owns the thumbnail.",
        },
      ],
    },
    {
      id: "choosing-as-batch-each",
      heading: "When to use .as() vs. .batch() vs. .each()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Do you know the roles when you write the chart? If the keys arrive at runtime, can they change while the state stays active?",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Use `.as(name)`",
              detail:
                "for roles you can name in advance, like `Hero` and `Thumbnail`. Activities, children, Timers, and Resource providers all support aliases.",
            },
            {
              lead: "Use `.batch(name)`",
              detail:
                "for a set of Activities or children fixed at state entry. The aggregate `Done` carries an `Exit` for each key.",
            },
            {
              lead: "Use `.each(name)`",
              detail:
                "when keys come and go. Activity, child, and Timer families reconcile additions and removals. Only Activity and Timer families support per-key `.restart()` and `.cancel()`. Remove a key to stop its child.",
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
          text: "TypeScript checks literal names and chart rules. At runtime, `.as()` validates names and `Statechart.make` checks the assembled mounts. The probe runs both runtime checks.",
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
          text: 'Two states can each call `.as("Check")`. They get distinct handles with the same name at different paths. Mount the same alias object twice in one scope and `on(Alias.Done)` fails first with `AmbiguousInjection`. Without an ambiguous listener, assembly reports `OccurrenceMountsAtMostOnce`.',
        },
        {
          _tag: "Paragraph",
          text: "Each Component placement has its own mounts. From outside, use a qualified handle like `Left.activities.Render` to pick the placement.",
        },
        OccurrenceProbeLab,
        { _tag: "Subheading", text: "Complete diagnostic reference" },
        {
          _tag: "Table",
          renderCode,
          headers: ["Diagnostic", "Stage", "Trigger", "How to fix it"],
          rows: [
            [
              "`InvalidOccurrenceName`",
              "Compile + runtime",
              "An Activity, child, or Timer alias is empty or contains a dot.",
              "Use a nonempty, dot-free name. TypeScript checks literals and `.as()` checks dynamic strings.",
            ],
            [
              "`OccurrenceNameReserved`",
              "Runtime",
              'An Activity, child, or Timer alias repeats its base name, as in `RenderAsset.as("RenderAsset")`.',
              "Use the definition directly or choose another name. A literal gives `InvalidOccurrenceName` at compile time.",
            ],
            [
              "`ResourceNameReserved`",
              "Runtime",
              '`Pool.as("Pool")` repeats the Resource tag.',
              "Mount `Pool` directly or choose an alias different from `Pool.tag`.",
            ],
            [
              "`InvalidResourceName`",
              "Runtime",
              '`Pool.as("")` or `Pool.as("fast.pool")`',
              "Use a nonempty, dot-free provider name.",
            ],
            [
              "`DuplicateOccurrence`",
              "Assembly",
              "Two mounts share a name and namespace on one state.",
              "Rename one mount. Activities and children share a namespace.",
            ],
            [
              "`AmbiguousInjection`",
              "Assembly / Simulation",
              "A listener or simulator call matches several mounts.",
              "Use a separate alias per state or qualify the placement, as in `Left.timers.Reminder`.",
            ],
            [
              "`OccurrenceMountsAtMostOnce`",
              "Assembly",
              "Two states mount the same occurrence object in one scope without an ambiguous listener.",
              "Call `.as(...)` separately for each state. You can keep the same name.",
            ],
            [
              "`InvalidOccurrence`",
              "Assembly",
              "An Activity, Timer, or child is a spread copy like `{ ...Hero }`.",
              "Pass the original definition or alias.",
            ],
            [
              "`ResourceSiteRequired`",
              "Assembly",
              "A provider is a spread copy like `{ ...Fast }`.",
              "Pass the original Resource or provider alias.",
            ],
            [
              "`ConflictingDefinition`",
              "Assembly",
              "Two definitions of the same kind share an Activity, Timer, or Retry name.",
              "Use aliases of one Activity or Timer. Reuse the same `Retry` object or give distinct policies distinct names.",
            ],
            [
              "`WorkOutcomeNeedsHandler`",
              "Compile + assembly",
              "A required outcome such as `Thumbnail.Done` lacks an unconditional handler.",
              "Handle each alias’s own outcomes, including `Thumbnail.Error` when failure is possible.",
            ],
            [
              "`AmbiguousResourceProvider`",
              "Assembly",
              "Two providers are guaranteed active for one unqualified use.",
              "Declare an open slot with `.using(slot)`. Bind it on the parent spawn with `.bind(Child.Slot, Fast)` or set a cross-root destination in `slots` at registration.",
            ],
          ],
        },
      ],
    },
  ],
})
