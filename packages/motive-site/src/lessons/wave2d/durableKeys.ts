import { aliasLab, projectionLab } from "../../demos/resourceInput/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as indexDocument } from "./charts/input01.js"
import { chart as indexDocuments } from "./charts/input02.js"
import { input01, input02 } from "./inputSources.js"

const reviewInput = `const ManuscriptMissing = Schema.TaggedStruct("ManuscriptMissing", {
  key: Schema.NonEmptyString,
})

export const Manuscript = Resource.make("Manuscript", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({
    title: Schema.NonEmptyString,
    body: Schema.String,
    embargoed: Schema.Boolean,
  }),
  acquisitionError: ManuscriptMissing,
})

export const ReviewInput = Schema.Struct({
  manuscript: Manuscript.Input,
  rubricVersion: Schema.Int,
})`

const reviewFailure = `const ReviewManuscript = Activity.make("ReviewManuscript", {
  input: Schema.Struct({ manuscript: Manuscript.Input }),
  success: Schema.Int,
})

const ReviewFailure = Schema.Union([
  ManuscriptMissing,
  Resource.Unavailable(Manuscript),
])`

const failureRule = `on(ReviewManuscript.Error, ({ match }) =>
  match
    .tag("ResourceUnavailable", (then) =>
      then(Blocked, ({ event: { error } }) => ({ reason: error.reason, failure: error })),
    )
    .tag("ManuscriptMissing", (then) =>
      then(Blocked, ({ event: { error } }) => ({ reason: "Missing", failure: error })),
    )
    .exhaustive(),
)`

const { lesson } = defineLesson({
  id: "resource-boundaries/durable-keys-and-resource-input",
  title: "Durable Keys and Resource.Input",
  pageLayout: "hub",
  examplePrefix: "durable-keys-and-resource-input",
  deck: "A review Activity needs the full manuscript. Its checkpoint only needs enough information to acquire it again. Declare that boundary once with `Resource.Input`.",
  summary:
    "See how one `Resource.Input` schema projects across producer, checkpoint, and handler boundaries, how canonical keys coalesce matching claims while rejecting conflicting options, and which diagnostics guard the boundary.",
  keywords: [
    "Resource.Input",
    "Resource.acquire",
    "ProducerSchemaOf",
    "DurableSchemaOf",
    "HandlerSchemaOf",
    "Resource.recursive",
    "Resource.wait",
    "canonical keys",
    "claim coalescing",
    "ResourceClaimConflict",
  ],
  symbols: [
    "Resource.make",
    "Manuscript.acquire",
    "Resource.wait",
    "Resource.recursive",
    "Resource.ProducerSchemaOf",
    "Resource.DurableSchemaOf",
    "Resource.HandlerSchemaOf",
    "Resource.Unavailable",
    "Resource.ServiceClass",
    "Activity.ActivityProducerInputOf",
    "Activity.ActivityDurableInputOf",
    "Activity.ActivityInputOf",
  ],
  diagnostics: [
    "ResourceClaimConflict",
    "ResourceMarkerWrongDirection",
    "ResourceConstructorDefaultRequiresProjectionSemantics",
    "OpaqueSchemaTransformCrossesResourceProjection",
    "SchemaCheckCrossesResourceProjectionWithoutSemantics",
    "ResourceMarkerInRecordKey",
    "AmbiguousResourceUnion",
    "RecursiveResourceNeedsBody",
    "MultipleWaitingResourceAuthorities",
    "MultipleWaitingResourceClaims",
    "KeyTooLong",
    "PositivePermitsRequired",
    "InvalidResourceKey",
    "NonFiniteResourceKey",
    "ResourceClaimRequired",
    "ResourceServiceClassRequired",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "why-one-input-schema",
      heading: "Why one Resource.Input schema exists",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An editor queues an embargoed manuscript for review. If the runner stops halfway through, its successor needs the same draft. Saving the entire body in every checkpoint would leave copies of confidential text in the timeline.",
        },
        {
          _tag: "Paragraph",
          text: "Give `Manuscript` a durable slug and a live value. Mark the field that needs the value with `Manuscript.Input`. The provider can report `ManuscriptMissing` if the draft is gone.",
        },
        { _tag: "Code", language: "ts", code: reviewInput },
        {
          _tag: "Paragraph",
          text: "The rule calls `Manuscript.acquire(key)` to make a claim without opening the draft. After admission the provider opens it for the handler. On recovery, a runner can use the saved key to acquire a fresh value under the same grant.",
        },
        {
          _tag: "Paragraph",
          text: "Keep the body out of ordinary state fields, results, and errors too. Anything you copy there can still reach storage.",
        },
      ],
    },
    {
      id: "input-boundary",
      heading: "How one Resource.Input field projects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Follow `manuscript` through a review. For an Activity named `A`, the schema helpers and Activity types describe the same field at each stage.",
        },
        {
          _tag: "Table",
          headers: ["Stage", "Schema helper and Activity type", "Value at `manuscript`"],
          rows: [
            [
              "Rule producer (`invoke`)",
              "`Resource.ProducerSchemaOf` `Activity.ActivityProducerInputOf<typeof A>`",
              '`{ _tag: "ResourceClaim", resource: "Manuscript", key, permits, serviceClass? }`',
            ],
            [
              "Durable checkpoint",
              "`Resource.DurableSchemaOf` `Activity.ActivityDurableInputOf<typeof A>`",
              '`{ key, permits, contention: "FailFast" | "Wait", serviceClass? }`',
            ],
            [
              "Activity handler (`A.of`)",
              "`Resource.HandlerSchemaOf` `Activity.ActivityInputOf<typeof A>`",
              "`{ title, body, embargoed }`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'The producer tags the claim so Motive can check the Resource. The checkpoint already knows which Resource owns that field. It drops `_tag` and `resource` and records the field’s contention mode, `"FailFast"` by default or `"Wait"` with `Resource.wait`. Classifying the Resource requires a `serviceClass` on each claim and preserves it in the checkpoint.',
        },
        {
          _tag: "Code",
          filename: "manuscript-input.ts",
          language: "ts",
          code: `import { Activity, Resource } from "@radiantops/motive"
import { Schema } from "effect"

${reviewInput}

export const ReviewVerdict = Schema.Struct({
  wordCount: Schema.Int,
  flaggedTerms: Schema.Array(Schema.String),
})

export const ReviewManuscript = Activity.make("ReviewManuscript", {
  input: ReviewInput,
  success: ReviewVerdict,
})

// Runtime codecs for each boundary (also usable as type operators)
export const ProducerSchema = Resource.ProducerSchemaOf(ReviewInput)
export const DurableSchema = Resource.DurableSchemaOf(ReviewInput)
export const HandlerSchema = Resource.HandlerSchemaOf(ReviewInput)

// Type-level views tied directly to the Activity definition
export type ProducerInput = Activity.ActivityProducerInputOf<typeof ReviewManuscript>
export type DurableInput = Activity.ActivityDurableInputOf<typeof ReviewManuscript>
export type HandlerInput = Activity.ActivityInputOf<typeof ReviewManuscript>`,
        },
        { _tag: "Subheading", id: "beat-1", text: "Inspect a claim before and after acquisition" },
        {
          _tag: "Paragraph",
          text: "Switch to `Wait` and acquire the manuscript. Compare the byte count for the encoded Activity input before and after acquisition. The lab checks the entire serialized snapshot for the sample body.",
        },
        {
          _tag: "Paragraph",
          text: "Clear the key to call `ResourceProtocol.keyId` directly. This check reports `InvalidResourceKey`. When Motive arms the Activity normally, the producer schema rejects the empty `Schema.NonEmptyString` before that check runs.",
        },
        projectionLab,
        {
          _tag: "Paragraph",
          text: "Try the [document indexer in the Playground](/playground?example=durable-keys-and-resource-input-01) to inspect the same projections in a smaller state machine.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Resource.ProducerSchemaOf(schema)`, `Resource.DurableSchemaOf(schema)`, and `Resource.HandlerSchemaOf(schema)` work both as runtime functions returning projected Effect codecs (`Projected<...>`) and as type helpers. Because projection rebuilds the schema AST, the returned codec intentionally omits reflection properties like `.fields` or `.members` that would describe the unprojected schema.",
            },
            {
              detail:
                "Codec service requirements (`DecodingServices` and `EncodingServices`) stay intact across all three projections. If your key or a sibling field uses an Effect service to encode or decode, the projections that contain that codec retain its requirements.",
            },
            {
              detail:
                "Non-Resource sibling fields like `rubricVersion` pass through unchanged, keeping their field checks, optionality, and constructor defaults.",
            },
          ],
        },
      ],
    },
    {
      id: "nesting-classes-and-recursion",
      heading: "Nesting, Schema.Class, unions, and Resource.recursive",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You do not have to keep `Resource.Input` at the top level of an Activity input. Motive walks and projects markers through these schemas.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail: "`Schema.Struct`, `Schema.StructWithRest`, and `Schema.Class`",
            },
            {
              detail: "`Schema.optional`, `Schema.optionalKey`, and `Schema.mutableKey`",
            },
            {
              detail:
                "`Schema.Array`, `Schema.NonEmptyArray`, `Schema.mutable`, `Schema.Tuple`, and `Schema.TupleWithRest`",
            },
            {
              detail: "`Schema.Record` values (never record keys)",
            },
            {
              detail: '`Schema.Union` (including exclusive `{ mode: "oneOf" }` unions)',
            },
            {
              detail: "Recursive structures declared with `Resource.recursive`",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two behaviors make complex inputs practical in real editorial pipelines.",
        },
        {
          _tag: "Paragraph",
          text: "First, `Schema.Class` prototypes survive on the handler boundary. In the producer and durable views, an `Input`-bearing `Schema.Class` projects to a plain struct of its fields so your rule can supply `Manuscript.acquire(...)` without trying to construct live class methods against inert claims. Once acquisition succeeds, Motive reconstructs the actual `Schema.Class` instance with its prototype and methods intact before calling your handler.",
        },
        {
          _tag: "Paragraph",
          text: "Second, recursive inputs need `Resource.recursive` instead of bare `Schema.suspend`. Plain `Schema.suspend` ties the TypeScript recursive knot before Motive can substitute `Input` markers differently across the three views. `Resource.recursive((self) => ...)` keeps the body parameterized by `self` so `ProducerSchemaOf`, `DurableSchemaOf`, and `HandlerSchemaOf` substitute the markers first and tie the knot second.",
        },
        {
          _tag: "Code",
          filename: "review-brief.ts",
          language: "ts",
          code: `import { Activity, Resource } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Manuscript = Resource.make("Manuscript", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ title: Schema.String, body: Schema.String }),
})

const Exhibit = Resource.make("Exhibit", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ mimeType: Schema.String, summary: Schema.String }),
})

const CitationTree = Resource.recursive((self) =>
  Schema.Struct({
    source: Manuscript.Input,
    children: Schema.Array(self),
  }),
)

const Attachment = Schema.Union([
  Schema.TaggedStruct("Primary", { doc: Manuscript.Input }),
  Schema.TaggedStruct("Exhibit", { file: Exhibit.Input }),
])

class ReviewBrief extends Schema.Class<ReviewBrief, { readonly brand: unique symbol }>("ReviewBrief")({
  primary: Manuscript.Input,
  citations: CitationTree,
  supplements: Schema.Record(Schema.String, Schema.Array(Attachment)),
  comparisonPair: Schema.Tuple([Manuscript.Input, Manuscript.Input]),
  fallback: Schema.optionalKey(Manuscript.Input),
  maxQuotes: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(5))),
}) {
  headline() {
    return \`\${this.primary.title} (max \${this.maxQuotes} quotes)\`
  }
}

export const FactCheckPacket = Activity.make("FactCheckPacket", {
  input: ReviewBrief,
  success: Schema.Int,
})`,
        },
        {
          _tag: "Paragraph",
          text: "Give each union arm a distinct enclosing tag with `Schema.TaggedStruct`. A durable claim loses its Resource tag. If two Resources use overlapping key encodings, Motive needs another way to tell which one owns the stored key. Even `Schema.String` and `Schema.BigInt` both encode as JSON strings. Without a distinguishing field, wire type, or contention mode, `Activity.make` can reject the union with `AmbiguousResourceUnion`.",
        },
      ],
    },
    {
      id: "key-equality-coalescing-and-conflicts",
      heading: "Key equality, claim coalescing, and ResourceClaimConflict",
      blocks: [
        {
          _tag: "Paragraph",
          text: "What happens when a single Activity input claims the same manuscript in two places, such as a primary draft and a citation reference that points back to the same revision?",
        },
        {
          _tag: "Paragraph",
          text: "Motive decides key equality by comparing each key's canonical encoding. Two separate JavaScript objects can name the same revision.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "For primitive keys with no codec transform (`Schema.String`, `Schema.Number`, `Schema.Boolean`, `Schema.Literal`), Motive canonicalizes the value directly.",
            },
            {
              detail:
                'For structured or transformed keys, Motive encodes the key with the Resource\'s `key` codec (using the chart\'s registered codec services) and serializes it canonically with object keys sorted lexicographically. So `{ slug: "embargo-42", revision: 3 }` and `{ revision: 3, slug: "embargo-42" }` produce the exact same key identity.',
            },
            {
              detail:
                "Non-finite numbers (`NaN`, `Infinity`) fail with `NonFiniteResourceKey`. Encoded canonical keys are capped at 1,100 UTF-8 bytes as JSON (`KeyTooLong`) so durable SQL index rows stay within PostgreSQL's 2,704-byte B-tree limit.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "During admission, Motive walks every occupied marker path in deterministic order (sorted object keys, ascending array indices) and pairs each claim with `[provider, canonicalKeyId]`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Compatible duplicate claims coalesce into one grant.",
              detail:
                "If two field paths target the same provider and canonical key with matching `permits`, `contention`, and `serviceClass`, Motive creates a single claim entry and requests one grant from the provider ledger. The first path becomes `claim.path` and additional paths are recorded in `claim.aliases`. When the Activity runs, `acquire` executes once for that grant, and Motive places the resulting value at both `claim.path` and every path in `claim.aliases` while reconstructing the handler input.",
            },
            {
              lead: "Disagreeing options fail with `ResourceClaimConflict`.",
              detail:
                'If two field paths target the same provider and canonical key, but disagree on `permits`, `contention` (`"FailFast"` vs `"Wait"`), or `serviceClass`, admission throws `ResourceClaimConflict` (naming the Resource tag). The step aborts before mutating the state machine or disturbing any previously committed grants.',
            },
            {
              lead: "Distinct claims acquire in canonical order.",
              detail:
                "When an Activity claims multiple distinct `[provider, canonicalKeyId]` pairs, Motive sorts the claims by `(provider, keyId)` before admission so multi-resource acquisitions always follow a deterministic order.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "compare-revisions.ts",
          language: "ts",
          code: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Priority = Resource.ServiceClass.make(["breaking", "standard"])

const RevisionKey = Schema.Struct({
  slug: Schema.NonEmptyString,
  revision: Schema.Int,
})

const Manuscript = Resource.make("Manuscript", {
  key: RevisionKey,
  resource: Schema.Struct({ title: Schema.String, body: Schema.String }),
}).classify(Priority)

const CompareInput = Schema.Struct({
  primary: Manuscript.Input.pipe(Resource.wait),
  references: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      source: Manuscript.Input.pipe(Resource.wait),
    }),
  ),
})

export const CompareRevisions = Activity.make("CompareRevisions", {
  input: CompareInput,
  success: Schema.Boolean,
})

const rules = Rules.of<typeof Comparing>()

class Comparing extends State.Atomic<Comparing>()("Comparing", {
  slug: Schema.NonEmptyString,
  revision: Schema.Int,
  referencePermits: Schema.Int,
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Manuscript, {
      capacity: 4,
      discipline: Resource.Discipline.strictPriority,
    }),
    invoke(CompareRevisions, ({ state }) => ({
      primary: Manuscript.acquire(
        { slug: state.slug, revision: state.revision },
        { permits: 1, serviceClass: "breaking" },
      ),
      references: [
        {
          label: "self-check",
          source: Manuscript.acquire(
            { revision: state.revision, slug: state.slug },
            { permits: state.referencePermits, serviceClass: "breaking" },
          ),
        },
      ],
    })),
    on(CompareRevisions.Done),
    on(CompareRevisions.Error),
  ])
}

export const CompareChart = Statechart.make(Comparing, {
  input: Schema.Struct({
    slug: Schema.NonEmptyString,
    revision: Schema.Int,
    referencePermits: Schema.Int,
  }),
  init: ({ input }) => [new Comparing(input)],
})`,
        },
        { _tag: "Subheading", id: "beat-2", text: "Compare claims across two fields" },
        {
          _tag: "Paragraph",
          text: "Compare the `Canonical alias` and `Permit mismatch` presets, then try `Two keys · Wait`.",
        },
        aliasLab,
        {
          _tag: "Paragraph",
          text: "The lab uses `Schema.Class` so both fields can hold the same instance. With a plain `Schema.Struct`, the handler can receive two copies even when the provider ran once. [Try matching keys in the Playground](/playground?example=durable-keys-and-resource-input-02).",
        },
      ],
    },
    {
      id: "authoring-diagnostics-and-error-channels",
      heading: "Authoring diagnostics, waiting rules, and the automatic error channel",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript catches some projection mistakes while you write `Activity.make`. Motive checks the schema at runtime when you construct the Activity. A smaller set depends on the concrete keys produced at admission time.",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "Trigger"],
          rows: [
            [
              "`ResourceMarkerWrongDirection`",
              "TypeScript and `Activity.make`",
              "Placing `R.Output` inside an Activity `input`, or `R.Input` inside `success` or `error`.",
            ],
            [
              "`ResourceConstructorDefaultRequiresProjectionSemantics`",
              "TypeScript and `Activity.make`",
              "Attaching `Schema.withConstructorDefault(...)` to an `Input`-marked field or a container wrapping one. A default live value cannot synthesize a durable claim or provider grant. Defaults on non-Resource sibling fields remain valid.",
            ],
            [
              "`OpaqueSchemaTransformCrossesResourceProjection`",
              "`Activity.make` / projection",
              "Wrapping a Resource marker (or a container holding one) in an opaque `Schema.decodeTo` transform. Projection needs structural visibility to swap claims, keys, and live values.",
            ],
            [
              "`SchemaCheckCrossesResourceProjectionWithoutSemantics`",
              "`Activity.make` / projection",
              "Adding `.check(...)` directly on a marker or on a parent struct/array spanning a marker. A predicate written for the live value cannot run on the producer claim or durable key shape. Keep checks inside `R`'s own `key`/`resource` schema or on non-Resource siblings.",
            ],
            [
              "`ResourceMarkerInRecordKey`",
              "`Activity.make` / projection",
              "Placing a Resource marker in the key position of `Schema.Record`.",
            ],
            [
              "`AmbiguousResourceUnion`",
              "`Activity.make` / projection",
              "A union whose marker-bearing arms cannot be told apart on the source, durable, or JSON wire side.",
            ],
            [
              "`RecursiveResourceNeedsBody`",
              "`Resource.recursive`",
              "Passing `(self) => self` without a concrete container body.",
            ],
            [
              "`MultipleWaitingResourceAuthorities`",
              "TypeScript and `Activity.make`",
              "Marking fields from **two distinct Resources** with `Resource.wait` in the same Activity input.",
            ],
            [
              "`MultipleWaitingResourceClaims`",
              "Admission",
              "One Activity waits on two distinct keys of the same Resource. The Activity uses one provider for that Resource. Matching claims can share a single wait.",
            ],
            [
              "`ResourceClaimConflict`",
              "Admission",
              "Two fields claim the same provider and canonical key with different `permits`, `contention`, or `serviceClass`.",
            ],
            [
              "`ResourceClaimRequired`",
              "Claim projection",
              'The value must be a record with `_tag: "ResourceClaim"`, a matching `resource` tag, and numeric `permits`. A correctly shaped literal passes. The producer schema can reject malformed input earlier.',
            ],
            [
              "`PositivePermitsRequired`",
              "`R.acquire`",
              "The permit count must be a positive safe integer.",
            ],
            [
              "`ResourceServiceClassRequired`",
              "`R.acquire`",
              "A classified Resource needs a declared `serviceClass`. An unclassified Resource rejects a class name.",
            ],
          ],
        },
        {
          _tag: "Subheading",
          text: "How `Resource.Unavailable(R)` joins `Activity.Error`",
        },
        {
          _tag: "Paragraph",
          text: "Declaring any `R.Input` in an Activity's `input` automatically widens that Activity's `Error` channel, even if `Activity.make` omits the `error` option completely. Each `R.Input` contributes these failures.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                '`Resource.Unavailable(R)` is a tagged struct with `_tag: "ResourceUnavailable"` and `{ resource, key, permits, path, reason }`, where `reason` is `"Busy" | "ExceedsCapacity" | "Expired" | "Unauthorized" | "Closed"`.',
            },
            {
              detail: "`R`'s declared `acquisitionError`, if the Resource defines one.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because admission and the provider's `acquire` hook produce those failures before your handler ever starts, your `Activity.of` handler does not declare or return them. Your state machine rules still need to cover `on(A.Error)`, even if you attach `.retry(...)` to the invocation. The `match.tag(...)` exhaustiveness check includes both kinds of failure.",
        },
        {
          _tag: "Paragraph",
          text: "Here `ReviewManuscript` declares only success. The state machine can still receive either failure in `ReviewManuscript.Error`.",
        },
        { _tag: "Code", language: "ts", code: reviewFailure },
        {
          _tag: "Paragraph",
          text: "Send both failures to `Blocked`. The first carries a reason from admission. For the second, the rule records that the draft is missing.",
        },
        { _tag: "Code", language: "ts", code: failureRule },
        {
          _tag: "Code",
          filename: "review-failure.ts",
          language: "ts",
          code: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const ManuscriptMissing = Schema.TaggedStruct("ManuscriptMissing", {
  key: Schema.NonEmptyString,
})

const Manuscript = Resource.make("Manuscript", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ title: Schema.NonEmptyString, body: Schema.String }),
  acquisitionError: ManuscriptMissing,
})

${reviewFailure}

const rules = Rules.of<typeof Desk>()

class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Reviewing, Scored, Blocked])
  static rules = rules(this, ({ provide }) => [provide(Manuscript, { capacity: 2 })])
}

class Reviewing extends State.Atomic<Reviewing>()("Reviewing", {
  key: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewManuscript, ({ state }) => ({
      manuscript: Manuscript.acquire(state.key),
    })),
    on(ReviewManuscript.Done, Scored, ({ event }) => ({ wordCount: event.value })),
    ${failureRule.replaceAll("\n", "\n    ")},
  ])
}

class Scored extends State.Done<Scored>()("Scored", Schema.Struct({ wordCount: Schema.Int })) {}

class Blocked extends State.Atomic<Blocked>()("Blocked", {
  reason: Schema.String,
  failure: ReviewFailure,
}) {}

export const DeskChart = Statechart.make(Desk, {
  input: Schema.NonEmptyString,
  init: ({ input }) => [new Reviewing({ key: input })],
})

// The handler's own error channel stays empty. Admission and acquire()
// supply ResourceUnavailable and ManuscriptMissing before this runs.
export const reviewHandler = ReviewManuscript.of(({ input }) =>
  Effect.succeed(input.manuscript.body.match(/\\S+/gu)?.length ?? 0),
)`,
        },
        {
          _tag: "Paragraph",
          text: "Handle both `ResourceUnavailable` and `ManuscriptMissing`. If you leave either tag out of the match, TypeScript flags the uncovered branch at `.exhaustive()`.",
        },
      ],
    },
  ],
})

// Keep the original Playground URLs independent of the two interactive labs.
export const durableKeys: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "durable-keys-and-resource-input-01",
      lessonId: lesson.id,
      title: lesson.title + " · Inspect producer, checkpoint, and handler shapes",
      summary: "Follow one document claim through all three projections.",
      filename: "durable-keys-and-resource-input.ts",
      mode: "browser",
      chart: indexDocument,
      sourceCode: input01,
    },
    {
      id: "durable-keys-and-resource-input-02",
      lessonId: lesson.id,
      title: lesson.title + " · Coalescing matching keys and rejecting permit conflicts",
      summary: "Change the permit count for the second copy of a document key.",
      filename: "durable-keys-and-resource-input.ts",
      mode: "browser",
      chart: indexDocuments,
      sourceCode: input02,
    },
  ],
}
