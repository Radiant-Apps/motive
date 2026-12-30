import { expirationLab, settlementWire } from "../../demos/expiration/lab.js"
import { venueSource, storeSource } from "../../demos/expiration/source.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as first } from "./charts/expiry01.js"
import { chart as detached } from "./charts/expiry02.js"
import { chart as acknowledgement } from "./charts/expiry03.js"
import { chart as late } from "./charts/expiry04.js"
import { sources } from "./sources.js"

const prefix = "expiration-and-acknowledgement"
const { lesson } = defineLesson({
  id: "capacity-and-settlement/expiration-and-acknowledgement",
  title: "Expiration and Acknowledgement",
  examplePrefix: prefix,
  pageLayout: "reference",
  deck: "Once you add `Resource.expires`, a reader can get `Expired` for a key that nobody has published yet.",
  summary:
    "Follow one venue code past its deadline, acknowledge it at the gate or consume it on success. Deliver settlements out of order to see why a store keeps a deletion watermark.",
  keywords: [
    "deadline",
    "expiration",
    "acknowledgement",
    "generation",
    "stale alarm",
    "soft expiry",
    "tombstone",
    "commit.id",
    "watermark",
    "Venue",
  ],
  symbols: [
    "Resource.expires",
    "Timer.relative",
    "Timer.absolute",
    "Resource.eraseOnAcknowledged",
    ".acknowledge",
    "Resource.consumeOnSuccess",
    "Resource.Unavailable",
    "Resource.Settlement",
    "Resource.SettlementCell",
    "Resource.orderedSettlement",
  ],
  diagnostics: [
    "ExpiryRequiresTimerFamily",
    "ExpiryTimerNeedsResourceKey",
    "EraseOnAcknowledgedRequired",
    "ActionRequiresAncestorMount",
    "AcknowledgementPolicyRequired",
    "InvalidSettlementOrder",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "expiry-boundary",
      headingAlias: "beat-1",
      heading: "When can a reader get a code?",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'The first read came back `Expired`. Now that `"code-1"` is published, try again.',
        },
        expirationLab,
        {
          _tag: "Code",
          filename: "venue.ts",
          language: "ts",
          code: venueSource,
          foldLabel: "See the rules",
        },
        {
          _tag: "Paragraph",
          text: 'Without an expiry policy an Activity can ask for a key from outside the state machine, like a draft ID on an HTTP command. Once you add `Resource.expires(Expirations)`, Motive checks the provider’s retention table. Is there a live entry for `"code-1"`?',
        },
        {
          _tag: "Paragraph",
          text: 'Before publication, there isn’t. `Venue` enters `Reading`, but `Check.Error` gets a modeled `ResourceUnavailable` with `reason: "Expired"`. You can match it with `Resource.Unavailable(AccessCode)`. Neither the provider’s `acquire` hook nor the Activity handler runs.',
        },
        { _tag: "Subheading", text: "Why the deadline stays at 100 ms" },
        {
          _tag: "Paragraph",
          text: 'Publishing `"code-1"` at 0 ms opens a **generation** and commits `Publish`. The timer handler gets the canonical key as `input`. With a duration of 100 ms, Motive records a deadline of `receivedAt + 100` when the generation opens.',
        },
        {
          _tag: "Paragraph",
          text: "Republishing at 40 ms gives the store fresh material under the same key. The deadline stays at **100 ms** because the generation is still live. A reader arriving at exactly 100 ms gets `Expired` even if the alarm is still waiting to run. Admission checks `deadline <= now`.",
        },
        {
          _tag: "Paragraph",
          text: 'Use a timer family such as `Timer.relative(...).each("Expirations")` or `Timer.absolute(...).each("Expirations")`. A singular timer fails the family check (`ExpiryRequiresTimerFamily`). TypeScript also checks that the timer input type matches the Resource key type (`ExpiryTimerNeedsResourceKey`). Bind `Retention` under `timers` in `VenueChart.toLayer(...)` even if the only rule that needs it is `provide(Codes)`.',
        },
        { _tag: "Subheading", headingAlias: "beat-2", text: "What survives exit and interruption?" },
        {
          _tag: "Paragraph",
          text: "In **Republish and exit**, `Venue` leaves `Open` at 60 ms. The `Codes` provider closes. Independent waiters get `Closed`, and the alarm detaches from the state that armed it.",
        },
        {
          _tag: "Paragraph",
          text: "Re-entering `Open` reopens the provider. The alarm stays detached. Even if you interrupt `Venue`, Motive commits `Expire` at 100 ms. On the memory engine, a scoped provider stays alive until that detached expiry settles. Then its finalizers run.",
        },
        {
          _tag: "Paragraph",
          text: "Recovery keeps the committed deadline. If you fork with `Simulator.fromSnapshot`, the simulator resolves virtual timers again. A relative 100 ms timer gets a full 100 ms from `startAt`.",
        },
        {
          _tag: "Paragraph",
          text: 'A reader admitted at 80 ms can still finish after the 100 ms deadline. This is **soft expiry**. `Expire` blocks new readers while the current one keeps its handle. If it finishes normally, the provider gets a scoped `release` and a durable `releaseGrant` with disposition `"Succeeded"`. Exiting the state that owns the reader would cancel that local Activity.',
        },
        { _tag: "Subheading", headingAlias: "beat-3", text: "Acknowledging a scan at gate A" },
        {
          _tag: "Paragraph",
          text: 'Suppose a guest arrives at 40 ms. Your app sends `CodeAdmitted.make({ key: "code-1", evidence: { gate: "A" } })`. The rule on `Open` calls `.acknowledge(Codes, ...)`. Motive validates the evidence against `AdmissionReceipt`, removes the entry, cancels the alarm and commits `Acknowledge` with the receipt.',
        },
        {
          _tag: "Paragraph",
          text: "What does `Resource.eraseOnAcknowledged(AdmissionReceipt)` prove? Only that the evidence has the shape `{ gate: string }`. Your host authenticates the command and your rules decide who may acknowledge a code. Without the policy, the rule fails `EraseOnAcknowledgedRequired`. The rule must also sit on the provider’s state or a descendant. Even a parallel sibling that is always present fails `ActionRequiresAncestorMount`.",
        },
        {
          _tag: "Paragraph",
          text: "Keep deletion in `settle`. A reader can release its grant because it failed or got interrupted. Neither `release` nor `releaseGrant` tells you the guest got in. Once the acknowledgement commits, cleanup can retry after a crash using the same decision.",
        },
        {
          _tag: "Paragraph",
          text: "You can use `Resource.eraseOnAcknowledged` on its own, too. For example, acknowledge a staged recording once a transcript revision commits. Without `Resource.expires`, there is no retention entry to check, so the rule commits `Acknowledge` directly.",
        },
        { _tag: "Subheading", text: "Which decision closes a generation?" },
        {
          _tag: "Paragraph",
          text: "With `Resource.consumeOnSuccess`, a successful read commits `Consume` and cancels the alarm if the entry is still live. Whichever of `Consume`, `Acknowledge` and `Expire` commits first removes the entry. The other two have nothing left to settle.",
        },
        {
          _tag: "Paragraph",
          text: "After expiry, `Open` can handle a late scan without emitting another settlement. Publishing again opens a fresh generation. In **Ack vs. old alarm**, the kernel compares the old alarm’s generation with the live entry and returns `Stale` even at the replacement deadline. The old alarm leaves the replacement entry unchanged.",
        },
        {
          _tag: "Paragraph",
          text: "For the default `Resource.retain` policy and the grant lifecycle, see [Resource Settlement and Retention](/docs/capacity-and-settlement/resource-settlement-and-retention).",
        },
      ],
    },
    {
      id: "settlement-order",
      headingAlias: "beat-4",
      heading: "What if the store gets the calls out of order?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A stale alarm and a late `settle` call are different problems. Motive can reject an old alarm. Once it commits a real `Expire`, that call might spend a while in flight.",
        },
        {
          _tag: "Paragraph",
          text: "In **Late Expire**, the store saw `Publish #1`. At 100 ms the code expired, but `Expire #2` stalled. By 120 ms, `Publish #3` had written version 2. Deliver the pending call to both stores.",
        },
        settlementWire,
        {
          _tag: "Paragraph",
          text: "Why did the first store delete the new code? It had never seen that `commit.id`. The ID catches an exact retry. It tells you nothing about whether another decision has already replaced this one.",
        },
        {
          _tag: "Paragraph",
          text: "**Late Publish** runs the race the other way round. `Acknowledge #2` gets there first. Deliver `Publish #1` and the first store brings the erased code back. The second store remembers order 2 even after deletion.",
        },
        { _tag: "Subheading", text: "Reading the order on a settlement" },
        {
          _tag: "Paragraph",
          text: "Every `Resource.Settlement` passed to `settle` carries an `order`. It’s a positive safe integer scoped to the provider instance. Later decisions on that provider get strictly higher numbers, whichever runner made them. Retries keep the same number. Ledger requests share the counter, so a reader can leave a gap. Orders from different providers aren’t comparable.",
        },
        {
          _tag: "Paragraph",
          text: "Motive keeps the counter across recovery, migration and even closing and reopening the provider. Purging an instance or losing its storage starts the count back at 1. Use a fresh instance ID, or carry a fresh store namespace in `profile` and include it in every write.",
        },
        { _tag: "Subheading", text: "Keeping one cell per provider and key" },
        {
          _tag: "Paragraph",
          text: "Inside one transaction, read the current `Resource.SettlementCell<A>` for `(provider, key)`, or `undefined` on the first call. Pass it to `Resource.orderedSettlement(current, operation, loadMaterial)` and save the returned cell. The helper only needs `_tag` and `order` from the operation.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "It checks the incoming order first. Zero, negative, fractional and unsafe values throw `InvalidSettlementOrder`.",
            },
            {
              detail:
                "If `current.order >= operation.order`, it returns the **same cell by reference**. Replay a packet and watch the `loadMaterial` count stay put.",
            },
            {
              detail:
                'A newer `Publish` calls `loadMaterial()` and returns a frozen `{ _tag: "Published", order, value }` cell. A newer `Consume`, `Acknowledge` or `Expire` skips the load and returns a frozen `{ _tag: "Deleted", order }` tombstone.',
            },
          ],
        },
        {
          _tag: "Code",
          filename: "code-store.ts",
          language: "ts",
          code: storeSource,
          foldLabel: "See the ordered store",
        },
        {
          _tag: "Paragraph",
          text: "Keep the `Deleted` cell so a late publication can’t bring the code back. Even when `Publish` skips the load, reclaim the staged material for that `(grant.id, path)` only. Other outputs on the grant may still need their copies. If preparation fails or the attempt is cancelled before commit, `abandon` receives an empty path and clears every preparation for that grant.",
        },
        { _tag: "Subheading", text: "Which writes need a watermark?" },
        {
          _tag: "Table",
          headers: ["Write pattern", "Required check", "Example"],
          rows: [
            [
              "Overwrite or re-create a key",
              "Store `order` alongside the row and update only when incoming `order` is higher. Retain a tombstone row with `order` after deletion.",
              "Active code or latest receipt",
            ],
            [
              "Append-only history",
              "Key each row by `commit.id` so retries stay idempotent and late rows still record cleanly.",
              "Receipt audit log",
            ],
            [
              "Counters or balances",
              "Insert `commit.id` and apply the delta in the same transaction only when the insert is new.",
              "Admission totals",
            ],
            [
              "One-time deletion",
              "No order check needed when a key can never return.",
              "Staged drafts or single-use vouchers",
            ],
          ],
        },

        {
          _tag: "Paragraph",
          text: "If you keep both the active code and the latest admission receipt, give each its own `last` in the same SQL transaction. A later update to the code might already have arrived while the receipt is still missing.",
        },
        {
          _tag: "Code",
          filename: "settle-code.ts",
          language: "ts",
          foldLabel: "See the SQL transaction",
          code: `import { type Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// A code and its latest receipt are two values, so each has its own \`last\`.
// A deleted code keeps its row and its \`last\`, and its text becomes NULL.
// codes    (provider TEXT, key TEXT, text TEXT, last BIGINT, PRIMARY KEY (provider, key))
// receipts (provider TEXT, key TEXT, receipt TEXT, last BIGINT, PRIMARY KEY (provider, key))
// staged   (grant_id TEXT, path TEXT, text TEXT, PRIMARY KEY (grant_id, path))
type Settlement = Resource.Settlement<Resource.Base>
type Call = Pick<Settlement, "_tag" | "provider" | "order" | "grant" | "path"> & {
  readonly key: string
  readonly evidence?: unknown
}
export const settle = ({ _tag, provider, key, order, grant, path, evidence }: Call) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const drafts =
          _tag === "Publish"
            ? yield* sql<{ text: string }>\`DELETE FROM staged
                WHERE grant_id = \${grant.id} AND path = \${JSON.stringify(path)} RETURNING text\`
            : []
        const text = drafts[0]?.text ?? null
        const [newer] = yield* sql\`INSERT INTO codes (provider, key, text, last)
          VALUES (\${provider}, \${key}, \${text}, \${order})
          ON CONFLICT (provider, key) DO UPDATE SET text = excluded.text, last = excluded.last
          WHERE codes.last < excluded.last RETURNING last\`
        if (_tag === "Publish" && newer && text === null)
          return yield* Effect.die(new Error("Nothing was staged for " + key))
        if (_tag === "Acknowledge")
          yield* sql\`INSERT INTO receipts (provider, key, receipt, last)
            VALUES (\${provider}, \${key}, \${JSON.stringify(evidence) ?? null}, \${order})
            ON CONFLICT (provider, key) DO UPDATE
            SET receipt = excluded.receipt, last = excluded.last
            WHERE receipts.last < excluded.last\`
      }),
    )
  }).pipe(Effect.orDie)`,
        },
        {
          _tag: "Paragraph",
          text: "A deletion keeps the row with `text = NULL` and its `last`. If a newer publication finds no staged text, the transaction rolls back for retry. Only an acknowledgement writes to `receipts`, so a late expiry can’t wipe the gate’s receipt.",
        },
        {
          _tag: "Paragraph",
          text: "Open in Playground · [Per-key deadline](/playground?example=expiration-and-acknowledgement-01) · [Detached expiry](/playground?example=expiration-and-acknowledgement-02) · [Acknowledgement](/playground?example=expiration-and-acknowledgement-03) · [Late delivery](/playground?example=expiration-and-acknowledgement-04)",
        },
      ],
    },
  ],
})

export const expiry: PublishedLesson = {
  lesson,
  examples: [
    { chart: first, sourceCode: sources.expiry01, title: "Arm a per-key expiration deadline" },
    {
      chart: detached,
      sourceCode: sources.expiry02,
      title: "Detached expiry outlives the publishing state",
    },
    {
      chart: acknowledgement,
      sourceCode: sources.expiry03,
      title: "Acknowledge early and fence stale alarms",
    },
    { chart: late, sourceCode: sources.expiry04, title: "Ignore an Expire that arrives late" },
  ].map((example, index) => ({
    ...example,
    id: prefix + "-0" + (index + 1),
    lessonId: lesson.id,
    lessonAnchor: index === 3 ? "settlement-order" : "expiry-boundary",
    title: lesson.title + " · " + example.title,
    filename: prefix + ".ts",
    summary: "Resolve Issue with a code and advance 100 ms. Check the step trace for the expiration.",
    mode: "browser",
  })),
}
