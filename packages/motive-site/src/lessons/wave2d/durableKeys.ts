import { aliasLab, projectionLab } from "../../demos/resourceInput/labs.js"
import { defineLesson } from "../authoring.js"

export const durableKeys = defineLesson({
  id: "resource-boundaries/durable-keys-and-resource-input",
  title: "Durable Keys and Resource.Input",
  pageLayout: "hub",
  examplePrefix: "durable-keys-and-resource-input",
  deck: "Declare a `Resource.Input` field once in an Activity's input schema. Motive projects that single declaration into three distinct types and runtime schemas. You get an inert claim from the rule producer, a canonical key record in the durable checkpoint, and the live acquired value in the Activity handler.",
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
          text: "Suppose you are building an editorial review desk for embargoed manuscripts. A state machine tracks which stage a manuscript is in, who owns the review, and when a review Activity should run or retry.",
        },
        {
          _tag: "Paragraph",
          text: "You do not want the raw manuscript body sitting in your state machine checkpoints, timeline rows, or cluster messages. It may be confidential, it may be several megabytes of text or attachments, or it may represent a live handle that cannot be serialized at all. At the same time, you do not want to hand-maintain three parallel TypeScript definitions and three Effect schemas for every Activity. You need one shape for the rule that starts the work, a second shape for what gets persisted in the checkpoint, and a third shape for what the Activity handler actually reads.",
        },
        {
          _tag: "Paragraph",
          text: "`Resource.Input` solves that by acting as a typed marker inside one Effect schema. You define the `Resource` once with its durable `key` schema and its live `resource` schema, then put `R.Input` wherever an Activity needs that value. Motive derives all three views from that single declaration.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Your transition or state rule constructs an inert claim with `R.acquire(key, options?)`. Calling `acquire` does not open a file, hit a database, or allocate a handle.",
            },
            {
              detail:
                "When the step commits, the checkpoint stores only the durable claim metadata (canonical key, permit count, contention mode, and optional service class). The live value stays out of that record. Anything you copy into ordinary state fields, results, or errors can still reach storage.",
            },
            {
              detail:
                "When a runner executes the Activity, the provider's `acquire` hook opens the live value for that grant and substitutes it back into the exact field path before your handler runs. If the process crashes mid-run, the next runner re-reads the durable key record from the checkpoint and acquires a fresh value under the same grant identity.",
            },
          ],
        },
      ],
    },
    {
      id: "input-boundary",
      heading: "Three projections of a single Resource.Input field",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Take a `Manuscript` resource whose durable key is a non-empty string slug and whose live value is the manuscript's title, body, and embargo flag. Putting `Manuscript.Input` inside `ReviewManuscript`'s input schema produces three distinct projections.",
        },
        {
          _tag: "Table",
          headers: [
            "Stage",
            "Runtime / type helper",
            "Activity helper",
            "Shape at the `Manuscript.Input` field",
          ],
          rows: [
            [
              "Rule producer (`invoke`)",
              "`Resource.ProducerSchemaOf`",
              "`Activity.ActivityProducerInputOf<typeof A>`",
              '`{ _tag: "ResourceClaim", resource: "Manuscript", key, permits, serviceClass? }`',
            ],
            [
              "Durable checkpoint",
              "`Resource.DurableSchemaOf`",
              "`Activity.ActivityDurableInputOf<typeof A>`",
              '`{ key, permits, contention: "FailFast" | "Wait", serviceClass? }`',
            ],
            [
              "Activity handler (`A.of`)",
              "`Resource.HandlerSchemaOf`",
              "`Activity.ActivityInputOf<typeof A>`",
              "Decoded `resource` value (`{ title, body, embargoed }`)",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Notice the subtle difference between the producer shape and the durable shape. The producer passes a tagged `ResourceClaim` created by `Manuscript.acquire(key, options?)`, which carries `_tag: "ResourceClaim"` and `resource: "Manuscript"` so Motive can verify that the claim matches the declared Resource. Once admitted, the checkpoint drops `_tag` and `resource` (the compiled mount already knows which Resource and provider own that path) and records `contention` (`"FailFast"` by default, or `"Wait"` when the field is marked with `Resource.wait`). If the Resource is classified with `Manuscript.classify(Resource.ServiceClass.make([...]))`, `serviceClass` is required on `acquire` and preserved in both the producer and durable shapes.',
        },
        {
          _tag: "Code",
          filename: "manuscript-input.ts",
          language: "ts",
          code: `import { Activity, Resource } from "@radiantops/motive"
import { Schema } from "effect"

const ManuscriptMissing = Schema.TaggedStruct("ManuscriptMissing", {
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
})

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
        {
          _tag: "Paragraph",
          text: "Try switching to `Wait`, then acquire the manuscript. The byte count measures the encoded Activity input. The scan looks for the sample body in the entire serialized snapshot.",
        },
        projectionLab,
        {
          _tag: "Paragraph",
          text: "A few details about those projected schemas are worth keeping in mind.",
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
          text: 'Notice why `Attachment` wraps each union arm in `Schema.TaggedStruct`. In durable storage, a claim drops `_tag: "ResourceClaim"` and `resource`. If two branches of a union both hold Resource markers whose durable shapes (and JSON wire encodings) overlap, Motive cannot tell which Resource owns the stored key after recovery. For example, `Schema.Union([Manuscript.Input, Exhibit.Input])` fails immediately in `Activity.make` with `AmbiguousResourceUnion`, even if one key is `Schema.String` and the other is `Schema.BigInt` (because both encode to JSON strings on the wire). Distinguishing branches with an enclosing tag, a distinct wire key type (`Schema.String` vs `Schema.Finite`), or distinct contention (`FailFast` vs `Wait`) resolves the ambiguity.',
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
                "Non-finite numbers (`NaN`, `Infinity`) fail with `NonFiniteResourceKey`. Keys that fail the key schema fail with `InvalidResourceKey`. Encoded canonical keys are capped at 1,100 UTF-8 bytes as JSON (`KeyTooLong`) so durable SQL index rows stay within PostgreSQL's 2,704-byte B-tree limit.",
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
        {
          _tag: "Paragraph",
          text: "Try starting `CompareChart` with two different permit counts.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                'Start it with `{ slug: "embargo-42", revision: 3, referencePermits: 1 }`. Even though `references[0].source` lists `revision` before `slug`, both keys canonicalize to the same identity, and `permits` (`1`), `contention` (`"Wait"`), and `serviceClass` (`"breaking"`) all match. Motive coalesces them into **1 grant** with `path: ["primary"]` and `aliases: [["references", 0, "source"]]`. Because they share one grant, this also satisfies the single-waiting-claim rule.',
            },
            {
              detail:
                'Start it with `{ slug: "embargo-42", revision: 3, referencePermits: 2 }`. Both paths still hit the same canonical key, but `permits` disagree (`1` vs `2`). Admission rejects the step with `ResourceClaimConflict`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "To see what the handler receives, try switching between `primary` and `references[0].source` below. The provider here returns a `Schema.Class` instance called `LiveRevision`, so you can check whether both fields hold the same object. With a plain `Schema.Struct` like the one in the example, you can get two copies of the value even when the provider ran only once.",
        },
        aliasLab,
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
              "Waiting on **two distinct canonical keys** (or providers) of the same Resource in one Activity invocation. Two `Resource.wait` fields on the same Resource are allowed at declaration time only so they can coalesce when they resolve to one key.",
            ],
            [
              "`ResourceClaimConflict`",
              "Admission",
              "Two fields claim the same provider and canonical key with different `permits`, `contention`, or `serviceClass`.",
            ],
            [
              "`ResourceClaimRequired` / `PositivePermitsRequired` / `ResourceServiceClassRequired`",
              "`acquire()` or admission",
              "Bypassing `R.acquire(...)`, passing non-positive or non-integer permits, or omitting/mismatched `serviceClass` on a classified Resource.",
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

const ReviewManuscript = Activity.make("ReviewManuscript", {
  input: Schema.Struct({ manuscript: Manuscript.Input }),
  success: Schema.Int,
})

const ReviewFailure = Schema.Union([
  ManuscriptMissing,
  Resource.Unavailable(Manuscript),
])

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
    on(ReviewManuscript.Error, ({ match }) =>
      match
        .tag("ResourceUnavailable", (then) =>
          then(Blocked, ({ event }) => ({
            reason: event.error.reason,
            failure: event.error,
          })),
        )
        .tag("ManuscriptMissing", (then) =>
          then(Blocked, ({ event }) => ({
            reason: "Missing",
            failure: event.error,
          })),
        )
        .exhaustive(),
    ),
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
          text: 'Notice that `ReviewManuscript` has no `error` field in `Activity.make`, yet `match.tag("ResourceUnavailable", ...).tag("ManuscriptMissing", ...).exhaustive()` compiles and passes `Statechart.make` assembly checks. Drop either tag and TypeScript flags the uncovered branch immediately.',
        },
      ],
    },
  ],
})
