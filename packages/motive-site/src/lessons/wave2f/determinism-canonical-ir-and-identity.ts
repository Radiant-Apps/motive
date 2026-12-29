import { determinismExplorables } from "../../demos/DeterminismExplorables.js"
import { defineLesson } from "../authoring.js"

export const identity = defineLesson({
  id: "understand/determinism-canonical-ir-and-identity",
  title: "Determinism, Canonical Form, and Identity",
  pageLayout: "reference",
  examplePrefix: "determinism-canonical-ir-and-identity",
  deck: "What survives key reordering, renames, retried commands, and cross-runner recovery?",
  summary:
    "Canonical key sorting and SHA-256 digests, PrimaryKey receipt replay vs. Conflict and ReceiptExpired, durable IDs across renames and retries, and cross-runner checkpoint checks.",
  keywords: [
    "determinism",
    "canonical JSON",
    "identity",
    "PrimaryKey",
    "receipt",
    "Conflict",
    "ReceiptExpired",
    "stableId",
    "manifest",
    "ruleDigest",
    "CheckpointIncompatible",
  ],
  symbols: [
    "Statechart.id",
    "Statechart.named",
    "Migration.Manifest",
    "Migration.Lineage",
    "Migration.canonical",
    "Migration.versioned",
    "Namespace.make",
    "ResourceProtocol.canonical",
    "Identity.digest",
    "PrimaryKey.symbol",
    "ViewRpc.deriveEventPrimaryKey",
  ],
  diagnostics: [
    "InputMismatch",
    "Conflict",
    "ReceiptExpired",
    "MalformedEvent",
    "KeyTooLong",
    "InvalidStatechartIdentity",
    "StateIdentityConflict",
    "CheckpointIncompatible",
    "NamedRecursiveChartRequiresGroupRebinding",
    "InvalidMigrationIdentity",
    "ProviderIdentityHeaderViolation",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "reordering-and-canonical-json",
      heading: "Reordering object keys vs. reordering arrays and rules",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Reordering plain object keys breaks nothing at Motive's hash boundaries. Before the memory engine hashes startup input (`start`) or a keyed command payload (`PrimaryKey` or `messageId`), `ResourceProtocol.canonical` sorts object keys recursively. It uses JavaScript’s UTF-16 sort order, with integer index keys written in numeric order by `JSON.stringify`. Then `Identity.digest` feeds the UTF-8 bytes into synchronous SHA-256 (`@noble/hashes`). Node and browsers compute the same 64-character hex digest.",
        },
        {
          _tag: "Paragraph",
          text: 'Calling `start({ ticketId: "42", tags: ["urgent", "billing"] })` and then retrying `start({ tags: ["urgent", "billing"], ticketId: "42" })` produces the same `birthDigest` and returns `AlreadyStarted`.',
        },
        {
          _tag: "Paragraph",
          text: 'Arrays keep their element order. Swapping `["urgent", "billing"]` to `["billing", "urgent"]` changes the canonical string and triggers `InputMismatch` on `start` or `Conflict` when you retry a live keyed `send`. Resource keys use the canonical text directly, so the reordered array identifies a different key. Non-finite numbers (`NaN`, `Infinity`) are rejected before hashing.',
        },
        {
          _tag: "Paragraph",
          text: "Reordering declarations in a state machine can also change behavior. In `States.make(() => [...])`, tuple order picks a compound state's default initial child and sets document order for entry, exit, and parallel conflict tie-breaking. In `Rules.of(...)`, written order decides which matching guard wins first. Motive records a 16-character hexadecimal `ruleDigest` on new timeline steps (`row.rules`) from the ordered states, mounts, and rules so an inspector will not mislabel an older trace entry if you reorder rules later.",
        },
        {
          _tag: "Table",
          headers: ["What you reorder", "What changes?", "What actually happens"],
          rows: [
            [
              "Plain object keys in `start` input, keyed events, or Resource keys",
              "Same canonical text",
              "Repeated `start` returns `AlreadyStarted`. A live keyed `send` replays its `CommandReceipt`. Exclusive Resources match the same key.",
            ],
            [
              "Array elements inside a payload or Resource key",
              "Different canonical text",
              "Repeated `start` fails with `InputMismatch`. A live keyed `send` fails with `Conflict`.",
            ],
            [
              "Sibling order in `States.make(() => [...])`",
              "Manifest and `ruleDigest`",
              "Can change the compound initial child, entry/exit order, and parallel tie-breaking. Durable runners reject mismatched checkpoints with `CheckpointIncompatible`.",
            ],
            [
              "Rule order in `Rules.of(...)`",
              "`ruleDigest` for structurally distinct rules",
              "Changing guard order can change which rule wins. A matching manifest still passes the checkpoint comparison, but historical trace indices may have changed meaning.",
            ],
          ],
        },
      ],
    },
    {
      id: "keyed-commands-and-receipts",
      heading: "Resending a keyed event with edited fields",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Give an event class a `[PrimaryKey.symbol]()` method (or pass `messageId` to the raw engine) when a caller might retry after a dropped connection. On admission, the memory engine validates the event against its schema, checks that the key fits within the 1,100-byte JSON index limit (`KeyTooLong`), and hashes the canonical encoded payload into `contentDigest`. Only commands that actually succeed with `Handled` write a `CommandReceipt`. A `Refused` command does not burn the key, so retrying later when the state machine enters an accepting state still works.",
        },
        {
          _tag: "Paragraph",
          text: "While that receipt is live, resending the same `(address, key)` with identical canonical content (even with reordered object keys) short-circuits and returns the stored `Handled` position without advancing `seq` or re-running transitions, even if the state machine has moved on or ended. Edit another field and resend under the same key, and the `contentDigest` check fails with `Conflict` while leaving the snapshot untouched. If a caller supplies both `PrimaryKey` and a disagreeing `messageId`, admission fails immediately with `MalformedEvent` (or `ProviderIdentityHeaderViolation` over RPC if the `x-motive-event-primary-key` header disagrees).",
        },
        {
          _tag: "Paragraph",
          text: "Receipts are scoped by the full qualified event address. Inside a parallel state machine that mounts the same `Review` component twice as `Legal` and `Editorial`, `Legal/Approve` and `Editorial/Approve` share one `Approve` schema and can reuse the same `request` key without colliding.",
        },
        {
          _tag: "Paragraph",
          text: 'In memory the receipt index hashes `["Command/v1", address, key]`. In SQL storage the primary key is `(chart_name, instance_id, address, receipt_key)`. Over HTTP and RPC `ViewRpc.deriveEventPrimaryKey(address, key)` hashes the address and key with a separate `motive/keyed-send/v1` prefix for the header.',
        },
        {
          _tag: "Paragraph",
          text: "When a receipt ages out (`receiptLifetimeMillis` in memory or `receiptTtlMs` in SQL storage), Motive keeps a tombstone for that key. A late retry fails with `ReceiptExpired` instead of executing a duplicate transition. Inspect the current snapshot before minting a new key. With `{ discard: true }`, a send returns on admission before execution, so a conflicting event can be dropped even though admission succeeded.",
        },
        {
          _tag: "Code",
          filename: "keyed-approval.ts",
          language: "ts",
          code: `import { Namespace } from "@radiantops/motive"
import { PrimaryKey, Schema } from "effect"

export class Approve extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
  request: Schema.NonEmptyString,
  revision: Schema.Int,
  tags: Schema.Array(Schema.String),
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}

export const Legal = Namespace.make("Legal", [Approve])
export const Editorial = Namespace.make("Editorial", [Approve])

// Same key, identical canonical bytes even if JSON keys arrive in another order.
export const original = new Approve({
  request: "signoff-7", revision: 4, tags: ["urgent", "billing"],
})
// Same key, different contentDigest. Conflict while live, ReceiptExpired after expiry.
export const edited = new Approve({
  request: "signoff-7", revision: 5, tags: ["urgent", "billing"],
})`,
        },
        {
          _tag: "Table",
          headers: ["What arrives for `(address, key)`", "Engine outcome", "Sequence changes?"],
          rows: [
            [
              "First valid command while accepted",
              "`Handled`, writes `CommandReceipt` with `contentDigest`",
              "Yes (`seq + 1`)",
            ],
            ["First valid command while no rule matches", "`Refused`, no receipt recorded", "No"],
            [
              "Same `(address, key)`, same canonical JSON (even reordered object keys)",
              "Replays `CommandReceipt` (`Handled` at original `seq`)",
              "No",
            ],
            ["Same `(address, key)`, edited field or reordered array", "Fails with `Conflict`", "No"],
            [
              "Same `key` on sibling placement (`Editorial/Approve` after `Legal/Approve`)",
              "Separate receipt slot. Runs normally (`Handled`)",
              "Yes (`seq + 1`)",
            ],
            [
              "Same `(address, key)` after receipt TTL expires",
              "Fails with `ReceiptExpired` (tombstone retained)",
              "No",
            ],
            [
              "`PrimaryKey` disagrees with `messageId` or RPC header",
              "Fails with `MalformedEvent` or `ProviderIdentityHeaderViolation`",
              "No",
            ],
          ],
        },
        {
          _tag: "Explorable",
          ...determinismExplorables.canonicalReceipts,
          outcome:
            "Reordering object keys produces the exact same canonical JSON and SHA-256 digest (`AlreadyStarted` on `start` and `CommandReceipt` replay on keyed `send`), while reordering an array triggers `InputMismatch`, changing `revision` under the same key fails with `Conflict`, reusing the key on `Editorial/Approve` succeeds in its own address scope, and retrying after TTL fails with `ReceiptExpired`.",
        },
      ],
    },
    {
      id: "renames-and-durable-identity",
      heading: "Renaming a state, renaming a state machine, and derived identities",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Root instance IDs (`Statechart.id("desk-42")` or `Statechart.RootInstanceId`) must be non-empty, fit in 255 UTF-8 bytes (510 bytes as JSON excluding the quotes), contain no NUL, leading BOM, or lone surrogates, and never start with `"child-"`. State machine names follow the same Unicode rules up to 139 UTF-8 bytes (278 escaped). `Statechart.id` throws `InvalidStatechartIdentity` on invalid input.',
        },
        {
          _tag: "Paragraph",
          text: "Runtime keys (family keys, message IDs, Resource keys, request IDs) cap at 1,100 bytes as JSON and fixed place IDs cap at 700 bytes so PostgreSQL index rows stay within limits. Exceeding either raises `KeyTooLong` without disclosing the runtime key.",
        },
        {
          _tag: "Paragraph",
          text: 'By default, compiling a state machine builds each state\'s durable ID from the state machine name and its dot-path (`"state:" + join(chartName, path)`), and each mount\'s ID from its owning state ID, kind space, and site name (`"mount:" + join(stateId, space, siteName)`). Renaming `Waiting` to `Pending` without a `static stableId` changes that state\'s ID, changes the IDs of its mounts, and changes the compiled manifest. Existing checkpoints fail to load with `CheckpointIncompatible` until you migrate them.',
        },
        {
          _tag: "Paragraph",
          text: 'Adding `static stableId = "legal-waiting"` before the rename pins the state’s durable ID and keeps its mounts anchored to `"legal-waiting"`. Duplicate state IDs fail compilation with `StateIdentityConflict`. But `Migration.Manifest` still stores each state’s `path`. Renaming that state still changes the canonical manifest and requires an explicit migration.',
        },
        {
          _tag: "Paragraph",
          text: 'Renaming a state machine with `Statechart.named(DeskChart, "PartnerDesk")` creates a separate definition with a new `chartName` while keeping the root state tag `"Desk"`. Existing instances under `"Desk"` stay where they are. `"PartnerDesk"` starts a separate namespace with distinct default state IDs, occurrence refs, provider IDs, and derived child IDs. `Migration.make` refuses a name change with `InvalidMigrationIdentity`. Renaming one member of a recursive group fails with `NamedRecursiveChartRequiresGroupRebinding`.',
        },
        {
          _tag: "Paragraph",
          text: 'Work mounted on a state gets its identity from the decision that started it. Each arming gets an occurrence reference tuple `["Ref/v1", chartName, instanceId, mountId, key ?? null, revision, microstep, ordinal]` (plus a durable `startId` on persistent engines so purging and restarting the same root ID never collides). Including `microstep` and `ordinal` means exiting and re-entering a state inside one macrostep still produces two distinct refs. Motive uses that ref to derive three identities with different retry lifetimes.',
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Child instance ID",
              detail:
                '`"child-" + sha256(["Child/v1", member.ref, member.attempt])`. Retrying a failed child increments `attempt` and mints a fresh `child-...` ID, so a late reply from attempt 1 cannot complete attempt 2.',
            },
            {
              lead: "Activity `idempotencyKey`",
              detail:
                "`sha256(member.ref)` by default, so crash recovery and retries of the same invocation pass the same key to an external API. Registering `{ handler, includeAttempt: true }` switches the hash to `sha256([member.ref, member.attempt])` when each retry must look like a new external operation.",
            },
            {
              lead: "Resource grant ID",
              detail:
                '`sha256(["Grant/v1", member.ref, member.attempt, providerId, path ?? null])`. Each retry attempt acquires a distinct grant while crash recovery of a live attempt reacquires the same grant.',
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Same schema in two placements",
          text: "Two component placements (`Legal` and `Editorial`) get distinct state paths (`Legal.Waiting`, `Editorial.Waiting`), default state IDs, mount IDs, and event addresses (`Legal/Approve`, `Editorial/Approve`). A `static stableId` inside the shared definition does not carry over to the generated states. Pin it on a host state or give each placement its own unique ID.",
        },
      ],
    },
    {
      id: "cross-runner-checkpoint-replay",
      heading: "Replaying a checkpoint on another runner",
      blocks: [
        {
          _tag: "Paragraph",
          text: "To reproduce a decision, give Motive’s step kernel the same compiled program, prior `Frame`, stimulus, and `StepMeta` (including `receivedAt`). The kernel options and external inputs must agree too. For example, `ownerEpoch` determines whether a delivery is stale, and Resource admission depends on the ledger and authorization policy. Keep guards, producers, and actions free of wall-clock calls, `Math.random()`, and I/O. Relative timers resolve their absolute millisecond `deadline` once from `meta.receivedAt` before commit and store that instant in the checkpoint, so a second runner taking over after a crash keeps the original deadline instead of starting a fresh ten minutes.",
        },
        {
          _tag: "Paragraph",
          text: "Activity and child retries persist a `RetryJournal` (`policy`, `version`, `firstFailure`, every `{ at, error }` evaluation, and the committed `deadline`), allowing the next runner to replay the Effect `Schedule` to the exact same step.",
        },
        {
          _tag: "Paragraph",
          text: "When a registered Cluster runner loads an existing checkpoint, it compares the saved `lineage_json` (`ResourceProtocol.canonical(reg.manifest)`) against its own canonical manifest. The manifest v1 captures `formatVersion`, `name`, `lineage` (`{ release, build, readsMessagesFrom, providers }`), `slots`, `states` (IDs, paths, kinds, parents, initials, sorted field names, history targets), `mounts` (IDs, owners, kinds, modes, definitions, retry policy and version, resource uses, subscriptions), and sorted `accepts` and `emits`.",
        },
        {
          _tag: "Paragraph",
          text: 'If the canonical strings match, the runner proceeds to decode and validate the checkpoint. A different manifest fails that comparison with `CheckpointIncompatible` (`artifact: "ManifestMismatch"`, `phase: "Read"` or `"BeforeCommit"`).',
        },
        {
          _tag: "Paragraph",
          text: 'Two subtleties matter during rolling deploys. First, `CheckpointIncompatible` with `phase: "Reply"` can mean the step already committed and your caller could not decode the answer. Retry a keyed send with the original `PrimaryKey` and content. Listing prior releases in `readsMessagesFrom` on `Migration.Lineage` lets a newer runner recognize in-flight messages from an older release. Its codecs still need to read them.',
        },
        {
          _tag: "Paragraph",
          text: "Second, neither the manifest nor `ruleDigest` hashes opaque TypeScript function bodies because minification and build changes rewrite function text without changing behavior. Treat `{ release, build }` in `Migration.Lineage` as the explicit compatibility contract whenever you change guard logic, producers, or codec refinements.",
        },
        {
          _tag: "Paragraph",
          text: "Compare two builds of `Desk` below. The first rename changes `Legal.Waiting` to `Legal.Pending`. For the pinned rename, compare the host state `Intake` with `Triage`. Both declare the same `stableId`. The verdict compares the compiled manifests in your browser. Expand the values to inspect the full IDs and `Migration.canonical` output.",
        },
        {
          _tag: "Explorable",
          ...determinismExplorables.identityManifest,
          outcome:
            "Reordering rules changes `ruleDigest` without changing `Migration.Manifest`. Renaming a state without `static stableId` shifts state and mount IDs and triggers `CheckpointIncompatible` (`ManifestMismatch`). `static stableId` keeps state and mount IDs stable while path changes still require migration. `Statechart.named` moves default identities to a new state machine namespace. Retrying increments `attempt` and changes `child-...` and grant IDs while keeping default Activity `idempotencyKey` stable.",
        },
        {
          _tag: "Paragraph",
          text: "For the full migration protocol that upgrades checkpoints when a manifest changes, continue to [Migrations](/docs/versioning-and-migrations/migrations). For how durable runners handle crashes during Activity execution and Resource settlement, see [Persistence and Recovery](/docs/run-and-observe/persistence-and-recovery) and [Resource Boundaries](/docs/resource-boundaries/overview).",
        },
      ],
    },
  ],
})
