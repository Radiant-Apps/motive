import { bench, inspector } from "../../demos/identity/panels.js"
import { assembleDeployment, standardDeployment } from "../../demos/identity/deployment.js"
import { rollout } from "../../demos/identity/rollout.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { deploymentSource, rolloutSource, collisionsSource } from "./identitySources.js"

const prefix = "parameterization-safety-and-identity"
const rebuild = `import { Migration } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { assembleDeployment, standardCanonical, standardDeployment } from "./release-gate-factory.js"

const freshDeployment = assembleDeployment("standard")

// Different JS class constructors in memory:
export const sameRootReference = freshDeployment.root === standardDeployment.root // false

// Identical canonical manifest across fresh builds:
export const sameCanonicalManifest =
  Migration.canonical(compile(freshDeployment).manifest) === standardCanonical // true`
const lineage = `import { Migration } from "@radiantops/motive"
import { compile, ruleDigest } from "@radiantops/motive/driver"
import { assembleDeployment, standardDeployment } from "./release-gate-factory.js"

const v1Stamp = { release: "1", build: "gate-1" } as const
const v2Stamp = { release: "2", build: "gate-2" } as const

const v1Program = compile(standardDeployment)
const escalatedDeployment = assembleDeployment("escalated")
const v2Program = compile(escalatedDeployment)

export const v1Manifest = Migration.versioned(v1Program.manifest, v1Stamp)

export const v2Manifest = Migration.versioned(v2Program.manifest, {
  ...v2Stamp,
  // Declare that V2's decoders can still read in-flight messages sent by V1 runners.
  readsMessagesFrom: [v1Stamp],
})

export const addedStates = v2Manifest.states
  .filter((s) => !v1Manifest.states.some((prev) => prev.id === s.id))
  .map((s) => s.path) // ["ReleaseApproval.Escalated"]

export const addedAccepts = v2Manifest.accepts.filter(
  (addr) => !v1Manifest.accepts.includes(addr),
) // ["Confirm"]

export const v2ReadsV1Messages = Migration.readsMessages(v2Manifest, v1Stamp) // true
export const v1ReadsV2Messages = Migration.readsMessages(v1Manifest, v2Stamp) // false
export const digestsDiffer = ruleDigest(v1Program) !== ruleDigest(v2Program) // true`
const { lesson } = defineLesson({
  id: "components/parameterization-safety-and-identity",
  title: "Parameterization Safety and Identity",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "Keep component factories pure so fresh builds emit identical canonical manifests, mark semantic releases with `Migration.versioned`, and isolate the placement collisions Motive rejects at assembly.",
  summary:
    "Separate structural factory parameters from per-instance state fields, verify deterministic canonical manifests across fresh builds with compile(machine).manifest and Migration.canonical, distinguish manifest changes from ruleDigest and codec changes with Migration.versioned, and reproduce and fix each placement collision in a dual-gate rollout state machine.",
  keywords: [
    "parameterization",
    "factory",
    "determinism",
    "canonical manifest",
    "Migration.canonical",
    "Migration.versioned",
    "Migration.Lineage",
    "ruleDigest",
    "placement collision",
    "identity boundary",
    "Component.make",
  ],
  symbols: [
    "Component.make",
    "Rules.of",
    "Statechart.make",
    "compile",
    "ruleDigest",
    "Migration.formatVersion",
    "Migration.Manifest",
    "Migration.canonical",
    "Migration.versioned",
    "Migration.readsMessages",
    "Migration.Lineage",
    "Namespace.make",
    "Brand.Brand",
  ],
  diagnostics: [
    "SiblingTagsMustBeDistinct",
    "StateMountsAtMostOnce",
    "EventAddressConflict",
    "ConflictingDefinition",
    "HostArmMustNotShadowDefinitionArm",
    "OccurrenceMountsAtMostOnce",
    "DuplicateOccurrence",
    "ReservedPlacementMember",
    "StateIdentityConflict",
    "InvalidReleaseLineage",
    "UnknownProvider",
    "CheckpointIncompatible",
    "SchemaError",
  ],
  beats: [],
  exercises: [],
  opening: [
    "Once you start generating reusable state machine components from TypeScript factory functions, two practical questions show up almost immediately. If two servers each run your factory and mint fresh classes in memory, will Motive agree they built the same durable state machine? When a host mounts two placements side by side, which shared names are safe and which ones collide?",
    "Across builds and restarts, Motive compares the compiled canonical manifest and checks that the new release can decode the saved data. The JavaScript classes can be different objects. Within one assembled state machine, TypeScript and runtime assembly check which state paths, wire event addresses and mounted work bindings each placement claims.",
    'We’ll use a deployment signoff gate throughout. In `"standard"` mode, one approval is enough. In `"escalated"` mode, you also need confirmation. We’ll put one gate in `Deployment`, then place `Security` and `Platform` side by side in `Rollout`.',
  ],
  proseSections: [
    {
      id: "beat-1",
      heading: "Structural parameters and per-instance state",
      blocks: [
        {
          _tag: "List",
          items: [
            {
              lead: "Structural parameters",
              detail:
                'pick between a small, finite set of topologies, event vocabularies or work sites. Decode the mode with an Effect `Schema` before calling `Statechart.make`. Literal overloads let TypeScript know that `Escalated` exists only in `"escalated"` mode.',
            },
            {
              lead: "Per-instance values",
              detail:
                "like `changeId`, `approver` and `ticketUrl` belong in `input` and `init` or in typed state fields. Putting a change ID in a placement tag would give every deployment a different manifest.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(deploymentSource, "function signoffGate", "const DeploymentInput"),
        },
        {
          _tag: "Paragraph",
          text: "Notice where `AssignApprover` writes the name. It stays on `Deployment` while the gate moves from `Pending` to `Escalated`. Changing the approver doesn’t rebuild the gate.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(
            deploymentSource,
            '  class Deployment extends State.Compound<Deployment>()("Deployment", {\n    changeId',
            "  class ReleaseApproval extends",
          ),
        },
        {
          _tag: "Paragraph",
          text: "The factory hoists `Approve`, `Confirm`, `AssignApprover` and `RecordSignoff` to module scope. We’ll see why when we mount two gates. The optional `edit` argument reproduces two changes you can try below.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "release-gate-factory.ts",
          expand: false,
          code: deploymentSource,
        },
        {
          _tag: "Paragraph",
          text: "To inspect the durable manifest, import `compile` from `@radiantops/motive/driver` and pass `compile(machine).manifest` to `Migration.canonical`.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(deploymentSource, "export const standardDeployment"),
        },
        {
          _tag: "Table",
          headers: ["Field", "What it captures"],
          rows: [
            ["`formatVersion`", "`1` (`Migration.formatVersion`)."],
            ["`name`", "Durable state machine name from the root state tag (or `Statechart.named`)."],
            [
              "`lineage`",
              "`null` for an unversioned build, or the `Migration.Lineage` stamp applied via `Migration.versioned` / registration options.",
            ],
            [
              "`states`",
              "Every state in document order, with its `id`, `path`, `kind`, `parent`, `initial` targets, sorted field names and any history depth and target. A `static stableId` overrides the default ID derived from name and path.",
            ],
            [
              "`mounts`",
              "Every Timer, Activity, Child and Resource provider. Each records `id`, `owner`, `kind`, `mode`, `name`, `definition`, `retry`, `retryVersion`, sorted `resources` and `subscriptions`. The default ID combines owner ID, mount space and occurrence name.",
            ],
            [
              "`slots`, `accepts`, `emits`",
              "Sorted Resource slot names, sorted accepted event addresses, and sorted published event addresses.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "`Migration.canonical` stringifies the manifest with recursively sorted object keys. The compiler sorts the field names, slots and event addresses. Array order survives serialization.",
        },
        {
          _tag: "Paragraph",
          text: "[Open Deployment in the Playground](/playground?example=parameterization-safety-and-identity-01)",
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Keeping fresh factory builds deterministic",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Call `assembleDeployment("standard")` twice. Each call executes inside a fresh function scope and allocates completely distinct JavaScript classes for `Deployment`, `ReleaseApproval`, `Pending`, and `Approved`.',
        },
        { _tag: "Code", language: "ts", filename: "deterministic-rebuild.ts", expand: true, code: rebuild },
        { _tag: "Paragraph", text: "If those manifests differ, check three places first." },
        {
          _tag: "List",
          items: [
            {
              lead: "Dynamic tags and IDs.",
              detail:
                "A timestamp, random UUID or module counter in a placement tag changes descendant paths and their mount IDs. A changing `stableId` also changes the IDs of work owned by that state.",
            },
            {
              lead: "Child and mount order.",
              detail:
                "The `states` and `mounts` arrays stay in document order. The first child in `States.make` usually becomes the initial child of a Compound state. Order also breaks ties between conflicting parallel transitions.",
            },
            {
              lead: "Environment toggles.",
              detail:
                "Reading `process.env` or a remote feature flag inside the factory can give runners different topologies under one name. Decode the choice explicitly and stamp structural releases.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "[Try a fresh rebuild in the Playground](/playground?example=parameterization-safety-and-identity-02)",
        },
      ],
    },
    {
      id: "beat-3",
      heading: "Semantic changes and benign rebuilds",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a Cluster runner on SQLite or PostgreSQL, or a resident browser worker on IndexedDB, opens a saved checkpoint, it has two questions to answer.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Does the canonical manifest match?",
              detail:
                "The comparison includes `lineage`. A mismatch gives `CheckpointIncompatible` with artifact `ManifestMismatch` on Cluster or `Head` on IndexedDB. The phase is `Read` or `BeforeCommit`.",
            },
            {
              lead: "Can the registered codecs decode the checkpoint?",
              detail:
                "That includes active state fields, history bookmarks, mounted work, Resource ledgers and the resume plan.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Try **Reorder rules**, then **Escalated v2**. The browser assembles both machines, compiles their manifests and checks message compatibility in both directions. **Counter in tag** models the second build by naming the placement `ReleaseApproval2`. The lab predicts the Cluster manifest check. It doesn’t open storage or decode a checkpoint.",
        },
        inspector,
        {
          _tag: "Table",
          headers: ["Change", "Canonical manifest", "`ruleDigest`", "Direct load of old data"],
          rows: [
            ["Rebuild the same factory and lineage", "Identical", "Identical", "Succeeds"],
            [
              "Edit only a guard body, producer callback or Activity handler",
              "Identical",
              "Identical",
              "Succeeds if codecs still agree. Behavior can change.",
            ],
            [
              "Reorder distinct rules or change a target without changing topology or events",
              "Identical",
              "Changes",
              "Succeeds. Historical traces keep their original digest.",
            ],
            [
              "Change `Schema.Int` to `Schema.String` under the same field name",
              "Identical",
              "Identical",
              "An old integer fails to decode (`CheckpointIncompatible`, `Head`).",
            ],
            ["Switch from standard to escalated", "Changes", "Changes", "Manifest mismatch"],
            ["Change only the lineage stamp", "Changes", "Identical", "Manifest mismatch"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Benign rebuilds don’t need migrations. But equal manifests tell you only that the recorded structure matches. The manifest stores field names. The 16-character `ruleDigest` helps a trace reader interpret rule numbers. Neither hashes function text or records the full field codecs.",
        },
        { _tag: "Subheading", text: "Stamping releases with Migration.versioned" },
        {
          _tag: "Paragraph",
          text: "If live instances can’t safely mix transition semantics or persisted codecs, stamp the release explicitly. Pass `{ lineage }` as the second argument to `chart.register`, `chart.toLayer` or `chart.registration`. In a release check, call `Migration.versioned` directly.",
        },
        { _tag: "Code", language: "ts", filename: "release-lineage.ts", expand: true, code: lineage },
        {
          _tag: "List",
          items: [
            { lead: "Release and build.", detail: "`Migration.Lineage` requires two non-empty strings." },
            {
              lead: "Messages.",
              detail:
                "`readsMessagesFrom` is sorted by release and build. Repeating a sender or listing yourself throws `InvalidReleaseLineage`. Listing v1 says your current decoders already understand v1 messages. It installs no decoders. A failed decode from an unlisted versioned sender can defer delivery with `CheckpointIncompatible` before commit.",
            },
            {
              lead: "Providers.",
              detail:
                "`providers` maps Resource provider mount IDs to non-empty contract versions. A compatible replacement definition can retain a provider ledger during migration. A key outside the manifest’s `Provider` mounts throws `UnknownProvider`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "[Open the escalated release in the Playground](/playground?example=parameterization-safety-and-identity-03)",
        },
        {
          _tag: "Paragraph",
          text: "For `Migration.make`, `StatechartMigration.migrateTree` and rolling upgrades, see [Versioning & Migrations](/docs/versioning-and-migrations/overview).",
        },
      ],
    },
    {
      id: "identity-boundary",
      heading: "Placement collisions and identity boundaries",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Now move from one gate to two. A production `Rollout` requires both `Security` and `Platform` signoffs in parallel before shipping.",
        },
        {
          _tag: "Paragraph",
          text: "You can reuse one `Component.make` definition or call the factory twice. Both definitions can call their internal root `Approval`. Each call to `.as` gives the placement its own tag, paths and mount IDs.",
        },
        {
          _tag: "Paragraph",
          text: "Separate commands take one more step. In this version of the gate, `namespace([Approve])` gives each placement its own address. A bare `Approve` shared by both regions could approve both in a single step.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(rolloutSource, "function gate", "export type Construction"),
        },
        { _tag: "Code", language: "ts", filename: "rollout.ts", expand: false, code: rolloutSource },
        {
          _tag: "Paragraph",
          text: "[Try Security/Approve and Platform/Approve in the Playground](/playground?example=parameterization-safety-and-identity-04)",
        },
      ],
    },
    {
      id: "beat-4",
      heading: "Isolate and repair a placement collision",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Choose a fault, then **Apply fix**. Each choice runs `Statechart.make` in your browser. When assembly fails, the tree stays on the last accepted construction. The two hierarchy probes deliberately cross the TypeScript boundary so you can see the runtime checks.",
        },
        bench,
        { _tag: "Subheading", text: "1. Duplicate sibling tags" },
        {
          _tag: "Paragraph",
          text: "Two direct children of one parent cannot share a tag. TypeScript reports `SiblingTagsMustBeDistinct` at `States.make`. Assembly checks again. Give the second placement its own tag.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(collisionsSource, "  class Security extends Gate.as", "  if (duplicate)"),
        },
        { _tag: "Subheading", text: "2. Mounting one class twice" },
        {
          _tag: "Paragraph",
          text: "Put the exact same `Security` class under `Left` and `Right` and assembly rejects both paths with `StateMountsAtMostOnce`. Call `.as` separately for each placement and use distinct tags.",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript also compares `State.IdentityOf<S>` within a placement scope. It’s `{ kind, slot } & Identity`, where `slot` is the decoded tagged field shape. Two placements called `Primary` in separate branches can still have indistinguishable roots and descendants. The type check catches them even without a query.",
        },
        {
          _tag: "Paragraph",
          text: "Plain state cousins that intentionally share a tag can use distinct brands. Brands don’t make duplicate sibling tags legal.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "waiting-cousins.ts",
          expand: true,
          code: `import { State } from "@radiantops/motive"
import type { Brand } from "effect"

export class SecurityWaiting extends State.Atomic<
  SecurityWaiting,
  Brand.Brand<"Security">
>()("Waiting") {}
export class PlatformWaiting extends State.Atomic<
  PlatformWaiting,
  Brand.Brand<"Platform">
>()("Waiting") {}`,
        },
        { _tag: "Subheading", text: "3. Two schemas claiming one event address" },
        {
          _tag: "Paragraph",
          text: 'If each call creates a new `Schema.TaggedStruct("Approve", {})` for the bare address `Approve`, you’ll see `EventAddressConflict` even when the fields match. Hoist one shared schema for a broadcast, or use `namespace` for independent commands.',
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(collisionsSource, "  const first = gate()", "  class Rollout"),
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "placement-collisions.ts",
          expand: false,
          code: collisionsSource,
        },
        { _tag: "Subheading", text: "4. Two work definitions with the same tag" },
        {
          _tag: "Paragraph",
          text: 'When you bind handlers in `rollout.toLayer`, Motive keys bindings by definition tag across the whole machine. Two calls to `Activity.make("RecordSignoff", ...)` produce distinct definitions and trigger `ConflictingDefinition`. The same rule applies to `Timer.relative`, `Timer.absolute` and `Retry.make`.',
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(rolloutSource, "  const first = gate()", "  const host"),
        },
        {
          _tag: "Paragraph",
          text: "Hoist the definition once. `Security.Pending.activities.RecordSignoff` and `Platform.Pending.activities.RecordSignoff` still have separate mount IDs and share one handler.",
        },
        {
          _tag: "Paragraph",
          text: 'Mounting the same occurrence twice in one scope gives `OccurrenceMountsAtMostOnce`. Two occurrences with the same name in one state’s mount space give `DuplicateOccurrence`. Use `.as("SecondSignoff")` for another site.',
        },
        { _tag: "Subheading", text: "5. Shadowing a component’s root rule" },
        {
          _tag: "Paragraph",
          text: "A host can add rules to `Platform`. Its arms run before the component’s own root arms. An unguarded host arm for the same event would swallow the root rule, so Motive reports `HostArmMustNotShadowDefinitionArm`. Give the host a distinct `Reset` event or guard the host arm with `.when(...)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(rolloutSource, "  class Platform extends second.as", "  return Statechart.make"),
        },
        { _tag: "Subheading", text: "Three smaller identity boundaries" },
        {
          _tag: "List",
          items: [
            {
              lead: "Reserved placement members.",
              detail:
                "Child tags like `events`, `children`, `resources`, `timers` and `activities` collide with placement properties. `Timers` is fine.",
            },
            {
              lead: "Dots and slashes.",
              detail:
                "A dot separates state paths and a slash separates event namespaces and placement scopes. `State.AuthoredTag` rejects both in literal tags. Dynamic tags can throw `AuthoredTagsMustNotContainDot` or `AuthoredTagsMustNotContainSlash`.",
            },
            {
              lead: "Stable IDs.",
              detail:
                "A shared definition’s `static stableId` doesn’t copy onto each placed state. Pin it on the individual placement or host class. Repeating an ID gives `StateIdentityConflict`.",
            },
          ],
        },
      ],
    },
    {
      id: "diagnostic-reference",
      heading: "Diagnostic reference",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "Cause", "Fix"],
          rows: [
            [
              "`SchemaError`",
              "Before assembly",
              "Invalid structural parameter passed to `Schema.decodeUnknownSync(GateMode)`",
              "Decode against a finite `Schema.Literals` / `Schema.Union` before calling `Statechart.make`",
            ],
            [
              "`SiblingTagsMustBeDistinct`",
              "TypeScript (`States.make`) and runtime assembly",
              "Two sibling states or placements share a tag under the same parent",
              "Give each sibling placement a distinct literal tag",
            ],
            [
              "`StateMountsAtMostOnce`",
              "TypeScript (`Statechart.make`) and runtime assembly",
              "One class used twice, or structurally identical cousins in one scope (TypeScript only for distinct constructors)",
              'Call `.as<...>()` once per placement with distinct placement tags, or add `Brand.Brand<"...">` to plain state cousins',
            ],
            [
              "`EventAddressConflict`",
              "Runtime assembly (`Statechart.make`)",
              "Two distinct `Schema` objects claim the same wire event address",
              "Hoist one shared event schema, or isolate addresses with `namespace(...)` inside `Component.make`",
            ],
            [
              "`ConflictingDefinition`",
              "Runtime assembly (`Statechart.make`)",
              "Two separate `Activity`, `Timer`, or `Retry` definition objects share one tag",
              "Hoist `Activity.make`, `Timer.relative`/`absolute`, and `Retry.make` to module scope",
            ],
            [
              "`HostArmMustNotShadowDefinitionArm`",
              "Runtime assembly (`Statechart.make`)",
              "Unguarded host rule on a placement handles an event already handled at the component root",
              "Use a distinct host event or add a `.when(...)` guard on the host arm",
            ],
            [
              "`OccurrenceMountsAtMostOnce`",
              "Runtime assembly (`Statechart.make`)",
              "Same work occurrence mounted twice within one chart or placement scope",
              'Use `.as("Alias")` for a second occurrence, or move the mount inside a `Component` placed twice',
            ],
            [
              "`DuplicateOccurrence`",
              "Component placement or compilation",
              "Two mounts in the same kind space share a name on the same state",
              "Rename one occurrence with `.as(...)`",
            ],
            [
              "`ReservedPlacementMember`",
              "Placement discovery",
              "A component child tag is `events`, `children`, `resources`, `timers`, or `activities`",
              "Rename the child state tag (PascalCase like `Timers` is allowed)",
            ],
            [
              "`StateIdentityConflict`",
              "Compilation (`compile`)",
              "Two states in the same state machine resolve to the same `id` (usually duplicate `static stableId`)",
              "Give every pinned state a unique `stableId`",
            ],
            [
              "`InvalidReleaseLineage`",
              "`Migration.versioned` / registration",
              "`readsMessagesFrom` duplicates a `{ release, build }` entry or includes the current release",
              "Deduplicate `readsMessagesFrom` and omit the release's own stamp",
            ],
            [
              "`UnknownProvider`",
              "`Migration.versioned` / registration",
              "A key in `lineage.providers` does not match any `Provider` mount ID in the manifest",
              'Use `manifest.mounts.filter((m) => m.kind === "Provider").map((m) => m.id)` for valid keys',
            ],
            [
              "`CheckpointIncompatible`",
              "Durable load / rolling message delivery",
              "Stored canonical manifest or codecs disagree with the registered release (`ManifestMismatch` or `Head`)",
              "Keep benign rebuilds deterministic. Stamp breaking changes and migrate saved instances.",
            ],
          ],
        },
      ],
    },
  ],
})
const programs = [
  [
    "Inspect the canonical manifest",
    deploymentSource + "\nexport default standardDeployment",
    standardDeployment,
  ],
  [
    "Deterministic manifests across fresh factory calls",
    deploymentSource +
      "\n\n" +
      excerpt(rebuild, "const freshDeployment") +
      "\nexport default freshDeployment",
    standardDeployment,
  ],
  [
    "Track release changes with Migration.versioned",
    deploymentSource +
      '\nimport { ruleDigest } from "@radiantops/motive/driver"\n' +
      excerpt(lineage, "const v1Stamp") +
      "\nexport default escalatedDeployment",
    assembleDeployment("escalated"),
  ],
  ["Isolate and repair placement conflicts", rolloutSource, rollout],
] as const
export const parameterization: PublishedLesson = {
  lesson,
  examples: programs.map(([title, sourceCode, chart], i) => ({
    id: prefix + "-0" + (i + 1),
    lessonId: lesson.id,
    title: lesson.title + " · " + title,
    summary: title,
    filename: prefix + ".ts",
    mode: "browser",
    sourceCode,
    chart,
  })),
}
