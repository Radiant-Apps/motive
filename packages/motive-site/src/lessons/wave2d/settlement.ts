import { cellLab, redemptionLab } from "../../demos/SettlementExplorables.js"
import { cell, checkout, voucher, wallet } from "../../demos/settlement/source.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as retain } from "./charts/voucher01.js"
import { chart as consume } from "./charts/voucher02.js"
import { chart as reject } from "./charts/voucher03.js"
import { sources } from "./sources.js"

const prefix = "resource-settlement-and-retention"
const { lesson } = defineLesson({
  id: "capacity-and-settlement/resource-settlement-and-retention",
  title: "Resource Settlement and Retention",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "Separate releasing an Activity's grant from spending a voucher. Use `Resource.retain` or `Resource.consumeOnSuccess` to choose what happens on success, then keep `settle` safe to repeat.",
  summary:
    "Follow one checkout voucher through a delayed receipt, failure, cancellation and replay. Use Resource.orderedSettlement when a key can be issued again.",
  keywords: [
    "voucher",
    "retention",
    "consumption",
    "receipt",
    "cancellation",
    "idempotency",
    "releaseGrant",
    "settle",
    "orderedSettlement",
    "SettlementCell",
  ],
  symbols: [
    "Resource.retain",
    "Resource.consumeOnSuccess",
    "Resource.orderedSettlement",
    "Resource.SettlementCell",
    "releaseGrant",
    "settle",
  ],
  diagnostics: ["MissingResourceHooks", "MigrationResourceProviderMismatch"],
  beats: [],
  exercises: [],
  opening: [
    "Suppose a checkout state machine redeems `voucher-1`, worth 25 credits. The `Redeem` Activity also publishes a receipt through `Receipt.Output`.",
    "When `Redeem` finishes or gets interrupted, can another attempt take its permit? That's the **grant** question. Should the voucher store mark `voucher-1` spent? That's the **retention** question.",
  ],
  proseSections: [
    { id: "beat-1", heading: "", blocks: [] },
    {
      id: "voucher-boundary",
      heading: "Grant release vs. key consumption",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive keeps those decisions separate. When an Activity claims a Resource through its `Input` field, three hooks can run over the life of that claim.",
        },
        {
          _tag: "Table",
          headers: ["Hook", "When it runs", "What the provider gets"],
          rows: [
            [
              "`release`",
              "The handler succeeds, fails or is interrupted and its Effect scope closes.",
              "The live `value` and its `exit`. Close the local handle here. A hard crash can skip this hook.",
            ],
            [
              "`releaseGrant`",
              "The state machine commits the release of a granted claim.",
              "The `grant`, `disposition` and `commit`. Release any external hold. Make that safe to repeat.",
            ],
            [
              "`settle` with `Consume`",
              "The state machine commits success for a granted input with consumption enabled.",
              "The `key`, `grant`, `order` and `commit`. The store can now mark the voucher spent.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "By default, `Resource.make` retains the key after success. Piping `Resource.retain` makes that explicit or resets an earlier `Resource.consumeOnSuccess`. Here are the two policies for the same voucher.",
        },
        { _tag: "Code", filename: "voucher.ts", language: "ts", code: voucher },
        {
          _tag: "Paragraph",
          text: "For an input-only `RetainedVoucher`, supply `acquire`, `release` and `releaseGrant`. A later attempt can ask for `voucher-1` under a fresh `grant.id`. For `Voucher`, TypeScript adds `settle` to the required hooks. If a child state machine borrows the voucher through a parent provider or a bound slot, the provider that granted it receives the settlement.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Closing a grant never deletes the key",
          text: 'Keep the delete out of `release` and `releaseGrant`. Both can run on a failed attempt. Only `settle` with `_tag: "Consume"` authorizes spending this voucher.',
        },
      ],
    },
    { id: "beat-2", heading: "", blocks: [] },
    {
      id: "consume-before-done",
      heading: "Why Consume commits before Done delivers",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Without an output to publish, a successful attempt can release the grant, commit `Consume` and handle `Redeem.Done` in one step. Add `receipt: Receipt.Output` and there's a wait in the middle.",
        },
        {
          _tag: "Code",
          filename: "checkout.ts",
          language: "ts",
          code: checkout,
          expand: false,
          foldLabel: "See the checkout state machine",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Acquire and run.",
              detail:
                "`acquire` loads `{ credit: 25 }` for `voucher-1`. The handler returns the credit and receipt text. Its scope closes and `release` runs locally.",
            },
            {
              lead: "Stage the receipt.",
              detail:
                "`Receipt`'s `prepare` hook stages the text privately and returns `receipt-1`. If `prepare` returns the declared `ReceiptUnavailable` error, `abandon` cleans up the staging and the voucher stays intact.",
            },
            {
              lead: "Commit the publication manifest.",
              detail:
                "In one commit, Motive removes the grant from the ledger, schedules `releaseGrant` with `Succeeded` and records `Publish` for `receipt-1`. Under `Resource.consumeOnSuccess` it also records `Consume` for `voucher-1`. The provider can still owe the actual write.",
            },
            {
              lead: "Wait for confirmation.",
              detail:
                "Checkout stays in `Redeeming` with the Activity in `Publishing`. Try cancelling here. Checkout stops waiting, but the provider still owes any committed work, including publication of the receipt.",
            },
            {
              lead: "Confirm the receipt.",
              detail:
                'If the attempt is still live, `Published` delivers `Redeem.Done`. Checkout enters `Redeemed` with 25 credits and `receiptKey: "receipt-1"`. Confirmation neither releases the grant nor consumes the voucher a second time.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Redeem the voucher, then replay `Consume` before confirming the receipt. Switching policies starts a fresh checkout.",
        },
        redemptionLab,
        {
          _tag: "Paragraph",
          text: "Open the smaller Playground examples for [retention](/playground?example=resource-settlement-and-retention-01), [consumption with a receipt](/playground?example=resource-settlement-and-retention-02) or [failure and cancellation](/playground?example=resource-settlement-and-retention-03).",
        },
      ],
    },
    { id: "beat-3", heading: "", blocks: [] },
    {
      id: "failure-and-cancellation",
      heading: "Failure, retry and cancellation",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Only a committed `Succeeded` release can consume the voucher. Once Motive commits publication, cancelling stops Checkout from receiving `Redeem.Done`. The provider still owes the receipt.",
        },
        {
          _tag: "Table",
          headers: ["What happens", "Local `release`", "`releaseGrant`", "Voucher"],
          rows: [
            ["Success with `retain`", "Success", "`Succeeded`", "Intact"],
            ["Success with `consumeOnSuccess`", "Success", "`Succeeded`", "`Consume` committed"],
            ["Handler returns `RedemptionFailed`", "Failure", "`Failed`", "Intact"],
            ["`prepare` returns `ReceiptUnavailable`", "Success", "`Failed`", "Intact"],
            ["Cancel interrupts the handler", "Interrupted", "`Cancelled`", "Intact"],
            ["Cancel during `Publishing`", "Already ran", "Already released", "Prior decision stands"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The handler’s scope closes before receipt preparation. During preparation, the Activity is still `Running`, but `release` has already seen success. Cancel here and the grant closes as `Cancelled` with the voucher intact.",
        },
        {
          _tag: "Paragraph",
          text: "The `preparationError` schema on `Receipt` makes `ReceiptUnavailable` a modeled failure. An undeclared failure can park the root before a `Failed` release commits. If you configure a retry for either modeled failure, the next attempt gets a fresh grant.",
        },
      ],
    },
    {
      id: "replay-and-settlement-order",
      heading: "Delayed receipts, replay and settlement order",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose the store deletes `voucher-1` and the runner crashes before it records the reply. A retry can call `settle` again with the same `commit.id` and `order`, even while the receipt awaits confirmation.",
        },
        { _tag: "Subheading", text: "Deduplicating a single-use voucher by `commit.id`" },
        {
          _tag: "Paragraph",
          text: "Each settlement carries a `commit.id` that identifies the action within a particular state machine instance and step. For a voucher you never reissue, save that ID in the same transaction as the spent flag or delete. Here's the in-memory version used above. Supply the hooks with `Voucher.toLayer(wallet().hooks)`.",
        },
        { _tag: "Code", filename: "wallet.ts", language: "ts", code: wallet, expand: true },
        {
          _tag: "Paragraph",
          text: "The map and set last only as long as this process. Use durable storage for recovery. A second redemption can have a different commit ID. Even `exclusive: true` only prevents overlapping grants on one provider. Enforce single use atomically in the store, including for callers outside Motive.",
        },
        { _tag: "Subheading", text: "Ordering settlements when keys can return" },
        {
          _tag: "Paragraph",
          text: "Now suppose you reissue `voucher-1` with 40 credits at `order: 7`. A delayed `Consume` at `order: 5` has a commit ID the store has never seen. Accept it and you wipe out the new credit. In reverse, an old `Publish` arriving after a delete could bring a spent voucher back.",
        },
        {
          _tag: "Paragraph",
          text: "Every settlement carries an `order`. It increases within one provider instance and stays the same on replay. Gaps are normal because requests share the counter. You can't compare orders across providers.",
        },
        {
          _tag: "Paragraph",
          text: "Keep one `Resource.SettlementCell` per provider and canonical key. Read it, call `Resource.orderedSettlement` and save the result in one transaction.",
        },
        { _tag: "Code", filename: "cell.ts", language: "ts", code: cell },
        cellLab,
        {
          _tag: "Paragraph",
          text: "On a replay or late delivery, the helper returns the exact same cell and skips `loadMaterial`. Only a newer `Publish` loads material. It returns a frozen `Published` cell. A newer `Consume`, `Acknowledge` or `Expire` returns a frozen `Deleted` cell with the new order.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Keep the tombstone.",
              detail:
                "Reset, deliver orders 2 and 5, then deliver 3. The `Deleted` cell remembers order 5 and blocks the older publication.",
            },
            {
              lead: "Use fresh instance IDs after a purge.",
              detail:
                "The counter restarts at 1. If you reuse an ID, give the store a fresh namespace and carry it in the Resource `profile`.",
            },
            {
              lead: "Clean up skipped publications.",
              detail:
                "If `prepare` saved a private copy for order 3, the ordered cell skips it after order 5. Use the original preparation identity to remove just that copy. Its `grant.id` identifies the attempt’s grant and its `path` locates the output field within that attempt.",
            },
          ],
        },
      ],
    },
    {
      id: "diagnostics-and-contracts",
      heading: "Diagnostics and contract checks",
      blocks: [
        {
          _tag: "Table",
          headers: ["Situation", "What to check"],
          rows: [
            [
              "Missing `settle`",
              "`Resource.Lifecycle` adds `settle` for consumption. TypeScript checks `Voucher.toLayer` and the service required by `CheckoutChart.toLayer`. An incomplete dynamic input binding raises `MissingResourceHooks` with `Voucher.settle`.",
            ],
            [
              "Migrating a provider",
              "Switching between retention and consumption fails provider compatibility with `MigrationResourceProviderMismatch`. With matching contract versions, the default and explicit `retain` agree. Without versions, reuse the same Resource definition.",
            ],
            [
              "Combining consumption with `Resource.expires`",
              "The first committed `Consume`, `Acknowledge` or `Expire` closes that generation. Consuming it removes the retention record, so a stale alarm can't expire it again.",
            ],
          ],
        },
      ],
    },
    {
      id: "related-pages",
      heading: "Related pages",
      blocks: [
        {
          _tag: "Paragraph",
          text: "[Durable Publication with Resource.Output](/docs/resource-boundaries/durable-publication-with-resource-output#output-boundary) follows `prepare`, `abandon` and the confirmations an Activity waits for before delivering its result.",
        },
        {
          _tag: "Paragraph",
          text: "[Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order) covers expiry deadlines, explicit acknowledgement and SQL writes that check settlement order.",
        },
      ],
    },
  ],
})

// The published programs still link back to their original sections. The two
// inline labs replace the exercise panels, so these examples stand alone.
export const settlement: PublishedLesson = {
  lesson,
  examples: [
    {
      title: "Retain on success (default)",
      summary: "Resolve Redeem with 25 credits and inspect the credit on Redeeming.",
      chart: retain,
      sourceCode: sources.voucher01,
    },
    {
      title: "Consume on success before Done delivers",
      summary: "Inspect the receipt output on Redeem and the credit update on Done.",
      chart: consume,
      sourceCode: sources.voucher02,
    },
    {
      title: "Keep the voucher on failure or cancellation",
      summary: "Send Cancel while Redeem is running. Restart and reject it with RedemptionFailed.",
      chart: reject,
      sourceCode: sources.voucher03,
    },
  ].map((example, index) => ({
    ...example,
    id: prefix + "-0" + (index + 1),
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (index + 1),
    title: lesson.title + " · " + example.title,
    filename: prefix + ".ts",
    mode: "browser",
  })),
}
