import { bench, inspector } from "../../demos/identity/panels.js"
import identity01 from "./charts/identity01.js"
import identity02 from "./charts/identity02.js"
import identity03 from "./charts/identity03.js"
import identity04 from "./charts/identity04.js"
import { sources } from "./sources.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { deploymentSource, rolloutSource } from "./identitySources.js"

const prefix = "parameterization-safety-and-identity"
const rebuild = `import { Migration } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { assembleDeployment, standardCanonical, standardDeployment } from "./release-gate-factory.js"

const freshDeployment = assembleDeployment("standard")

export const sameRootReference = freshDeployment.root === standardDeployment.root // false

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
  deck: "Compare two builds of a deployment gate and fix naming conflicts when the same gate appears twice.",
  summary:
    "Choose factory parameters, compare canonical manifests and rule digests, declare release compatibility and repair placement collisions.",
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
    "Two servers build the same deployment gate. Each creates fresh JavaScript classes. Can one server resume a deployment that the other started?",
    "Motive compares the compiled manifests, then tries to decode the saved data. Inside a single machine, a different question matters. Can two gates share a definition while keeping their approvals separate?",
    'A `"standard"` gate needs one approval. An `"escalated"` gate also needs confirmation. We’ll start with one gate in `Deployment`, then place two in parallel in `Rollout`.',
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
                "like `changeId` and `approver` belong in `input` and `init` or in typed state fields. Putting a change ID in a placement tag would give every deployment a different manifest.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(deploymentSource, "export function signoffGate", "export const DeploymentInput"),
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
          text: "Define `Approve`, `Confirm`, `AssignApprover` and `RecordSignoff` once at module scope so each gate can reuse them.",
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
          _tag: "Paragraph",
          text: "The manifest records the format version, machine name, release lineage, states, work mounts, Resource slots and event addresses. By default, a state ID comes from its path and a mount ID includes its owner. `Migration.canonical` sorts object keys and preserves array order.",
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Keeping fresh factory builds deterministic",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Call `assembleDeployment("standard")` twice. Each call creates fresh classes, but the paths and mount IDs stay the same.',
        },
        { _tag: "Code", language: "ts", code: excerpt(rebuild, "const freshDeployment") },
        {
          _tag: "Code",
          language: "ts",
          filename: "deterministic-rebuild.ts",
          expand: false,
          code: rebuild,
        },
        { _tag: "Paragraph", text: "If the manifests differ, check these inputs." },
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
          text: "[Rebuild an Order from fresh classes in the Playground](/playground?example=parameterization-safety-and-identity-02)",
        },
      ],
    },
    {
      id: "beat-3",
      heading: "Semantic changes and benign rebuilds",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A Cluster runner or resident browser worker checks both the manifest and the saved data.",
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
          text: "Try **Reorder rules**, then **Escalated v2**. Watch the digest and the two directions of message compatibility. **Counter in tag** renames the second build’s placement to `ReleaseApproval2`.",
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
          text: "The manifest records field names. The 16-character `ruleDigest` helps interpret rule numbers in a trace. Neither records function bodies or full field codecs.",
        },
        { _tag: "Subheading", text: "Stamping releases with Migration.versioned" },
        {
          _tag: "Paragraph",
          text: "If live instances can’t safely mix transition semantics or persisted codecs, stamp the release explicitly. Pass `{ lineage }` as the second argument to `chart.register`, `chart.toLayer` or `chart.registration`. In a release check, call `Migration.versioned` directly.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(lineage, "export const v2Manifest", "export const addedStates"),
        },
        { _tag: "Code", language: "ts", filename: "release-lineage.ts", expand: false, code: lineage },
        {
          _tag: "List",
          items: [
            { lead: "Release and build.", detail: "`Migration.Lineage` requires two non-empty strings." },
            {
              lead: "Messages.",
              detail:
                "`readsMessagesFrom` declares which other builds your decoders understand. Motive tries decoding first. An unlisted sender can still deliver a decodable message. A failed decode from an unlisted versioned sender can defer delivery.",
            },
            {
              lead: "Providers.",
              detail:
                "`providers` maps Resource provider mount IDs to non-empty contract versions. A compatible replacement definition can retain a provider ledger during migration.",
            },
          ],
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
          code: excerpt(rolloutSource, "const Gate = gate", "const accepts"),
        },
        { _tag: "Code", language: "ts", filename: "rollout.ts", expand: false, code: rolloutSource },
        {
          _tag: "Paragraph",
          text: "[Try a shared Approve event in the Reviews Playground](/playground?example=parameterization-safety-and-identity-04)",
        },
      ],
    },
    {
      id: "beat-4",
      heading: "Isolate and repair a placement collision",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Choose a fault and compare the broken line with its replacement. **Apply fix** assembles the corrected machine. **Inject fault** restores the same error.",
        },
        bench,
        { _tag: "Subheading", text: "State identity across branches" },
        {
          _tag: "Paragraph",
          text: "Assembly checks actual constructors. Mounting `Security.Pending` again at the root gives one class two paths. Reuse the gate definition and let each placement create its own `Pending`.",
        },
        {
          _tag: "Paragraph",
          text: "TypeScript also compares `State.IdentityOf<S>` within a placement scope. It checks the state kind, decoded tagged fields and optional identity. Plain cousins with identical shapes can use distinct brands. Siblings still need distinct tags.",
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
        { _tag: "Subheading", text: "Sharing work and routing commands" },
        {
          _tag: "Paragraph",
          text: "Bind one handler for `RecordSignoff` in `rollout.toLayer`. Each placement gets its own mount ID. The same distinction between definition and occurrence applies to timers and retries.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "bind-signoff.ts",
          expand: false,
          code: `import { Effect } from "effect"
import { rollout } from "./rollout.js"

export const Live = rollout.toLayer({
  activities: {
    RecordSignoff: ({ address }) => Effect.log("Signoff requested", address),
  },
})`,
        },
        {
          _tag: "Paragraph",
          text: "A host rule on `Platform` runs before the component’s own root rule. Handling `Platform.events.Approve` there without a guard would swallow the approval. Give the host its own `Reset` command.",
        },
        { _tag: "Subheading", text: "Other identity boundaries" },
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
          headers: ["Diagnostic", "Stage", "What to change"],
          rows: [
            [
              "`SchemaError`",
              "Before assembly",
              "Decode the mode against `GateMode` and handle unsupported values.",
            ],
            [
              "`SiblingTagsMustBeDistinct`",
              "Types and assembly",
              "Give each child of the same parent a distinct tag in `States.make`.",
            ],
            [
              "`StateMountsAtMostOnce`",
              "Types and assembly",
              "Place each class once. Brand identical plain cousins for TypeScript.",
            ],
            [
              "`EventAddressConflict`",
              "Assembly",
              "Share one schema per wire address or separate commands with `namespace`.",
            ],
            [
              "`ConflictingDefinition`",
              "Assembly",
              "Reuse one Activity, Timer or Retry definition per tag within its kind.",
            ],
            [
              "`HostArmMustNotShadowDefinitionArm`",
              "Assembly",
              "Guard the host rule with `.when(...)` or give it another event.",
            ],
            [
              "`OccurrenceMountsAtMostOnce`",
              "Assembly",
              'Use `.as("SecondSignoff")` to mount work again in the same scope.',
            ],
            [
              "`DuplicateOccurrence`",
              "Placement or compilation",
              "Rename one of the occurrences sharing a name in the same mount space.",
            ],
            [
              "`ReservedPlacementMember`",
              "Placement discovery",
              "Rename a child that collides with a placement property.",
            ],
            ["`StateIdentityConflict`", "Compilation", "Give each state a unique `stableId`."],
            [
              "`InvalidReleaseLineage`",
              "Versioning",
              "Remove duplicate senders and the current build from `readsMessagesFrom`.",
            ],
            ["`UnknownProvider`", "Versioning", "Key `lineage.providers` by the ID of a `Provider` mount."],
            [
              "`CheckpointIncompatible`",
              "Durable load",
              "For `ManifestMismatch` or `Head`, check the saved manifest and codecs. Migrate incompatible data.",
            ],
            [
              "`CheckpointIncompatible`",
              "Message delivery",
              "If decoding fails for an unlisted sender, the artifact names its release and build (`Cannot decode message from release …`). Check the payload and deploy a compatible decoder.",
            ],
          ],
        },
      ],
    },
  ],
})
const programs = [
  ["Inspect the canonical manifest", sources.identity01, identity01],
  ["Deterministic manifests across fresh factory calls", sources.identity02, identity02],
  ["Track release changes with Migration.versioned", sources.identity03, identity03],
  ["Isolate and repair placement conflicts", sources.identity04, identity04],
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
