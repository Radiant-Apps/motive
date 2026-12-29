import type { DocBlock } from "../contracts.js"
import { split, wire } from "../demos/chooseAnEngine/instruments.js"
import { fenceSource, publishSource } from "../demos/chooseAnEngine/snippets.js"
import { threadSource } from "../demos/chooseAnEngine/source.js"
import { ThreadChart } from "../demos/chooseAnEngine/thread.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"

const paragraph = (text: string): DocBlock => ({ _tag: "Paragraph", text })
const list = (...items: [string, string][]): DocBlock => ({
  _tag: "List",
  ordered: true,
  items: items.map(([lead, detail]) => ({ lead, detail })),
})

const { lesson } = defineLesson({
  id: "run-and-observe/choose-an-engine",
  title: "Choose an Engine",
  pageLayout: "hub",
  deck: "You usually do not pick one engine for your whole app. You pick the right engine for each state machine based on what should vanish when a tab closes, what should survive a reload, and what has to survive a server crash.",
  summary:
    "Split a chat app across Memory, a browser worker and Effect Cluster. Lose a reply and see when a retry is safe.",
  keywords: [
    "failure",
    "eviction",
    "handoff",
    "idempotency",
    "SharedWorker",
    "IndexedDB",
    "SQLite",
    "PostgreSQL",
    "outbox",
    "lost reply",
  ],
  symbols: [
    "StatechartEngine.layerMemory",
    "BrowserStatechartEngine.layer",
    "BrowserStatechartClient.layerResident",
    "IndexedDbStorage.layer",
    "ClusterStatechartEngine.layerSingle",
    "StatechartStorage.layerSqlite",
    "StatechartStorage.layerPostgres",
    "PrimaryKey",
    "messageId",
    "ProviderFence",
    "CurrentGrant",
    "idempotencyKey",
    "receiptTtlMs",
    "stepRetention",
    "redeliveryWindowMs",
    "Purge.purgeExpiredReceiptTombstones",
  ],
  diagnostics: [
    "Conflict",
    "ReceiptExpired",
    "GenerationOutcomeUnknown",
    "GenerationProtocolFailure",
    "StoreLost",
    "StorageError",
    "StaleProviderEpoch",
  ],
  proseSections: [
    {
      id: "split",
      heading: "Three state machines in one chat app",
      blocks: [
        paragraph(
          "When people see that Motive ships three engines, the first instinct is to treat it like picking a database. Choose one for the project and put everything on it.",
        ),
        paragraph(
          "Take a chat app. Even while you’re typing a single reply, three parts of the app have completely different lifetimes.",
        ),
        list(
          [
            "The format menu in one tab.",
            "When you close the tab, the menu should disappear. Saving it on the server would cost a network round trip on every click and could leave it open the next time you sign in. Run it in Memory with `StatechartEngine.layerMemory` or mount a local component with `ChartUI.mounted`.",
          ],
          [
            "The unsent draft and delivery queue.",
            "Open the same thread in a second tab or hit refresh halfway through a reply. You expect to see the draft and whether it’s still sending. Run `BrowserStatechartEngine.layer` with `IndexedDbStorage.layer`. Both tabs talk to the same SharedWorker through `BrowserStatechartClient.layerResident`.",
          ],
          [
            "The thread itself.",
            "Everyone needs to see the same messages, even on a different device or after a deploy. Run it on Effect Cluster with `ClusterStatechartEngine.layerSingle` backed by SQL.",
          ],
        ),
        paragraph(
          "You can keep the same chart definition, typestate queries and transition rules across all three. What changes is which failures the machine can survive.",
        ),
        split,
      ],
    },
    {
      id: "placement",
      heading: "Three questions to place a state machine",
      blocks: [
        list(
          [
            "Should this disappear when the tab or process exits?",
            "Use Memory for UI workflows, tests and short-lived work. Everything lives inside an Effect `Scope`. Close the scope and the state, timers and receipts are gone.",
          ],
          [
            "Should it survive a reload and stay in sync across tabs on this device?",
            "Use the browser worker with IndexedDB for drafts and offline send queues. Private windows can deny storage. The user can clear it and the browser can evict it. A second device cannot read it. Keep anything you can’t afford to lose on the server.",
          ],
          [
            "Should it survive a server crash or be shared across users and devices?",
            "Use Cluster with SQL. Pick the store based on how many runners need to write and where the data lives.",
          ],
        ),
        paragraph(
          "SQLite (`StatechartStorage.layerSqlite`) has one writer at a time. The driver uses `BEGIN IMMEDIATE`. It’s a good fit for local development, CLI tools and a single server with a persistent disk. If a container takes its filesystem with it when it exits, your SQLite file goes with it.",
        ),
        paragraph(
          'PostgreSQL (`StatechartStorage.layerPostgres`) uses row and advisory locks so sibling machines can advance in parallel. For multiple runners, set `runnerStorage: "sql"` on the Cluster layer. Give the runners distinct addresses and the same shard configuration. A healthy runner can then take over a failed runner’s shards.',
        ),
      ],
    },
    {
      id: "loss",
      heading: "What survives a crash?",
      blocks: [
        paragraph(
          "Follow one event up to the commit. Motive runs your rules in memory until the machine settles. That whole decision is called a macrostep.",
        ),
        paragraph(
          "On Cluster, the engine saves the decision in one SQL transaction. The browser worker uses an IndexedDB `readwrite` transaction. The checkpoint, changed family members, retained timeline step, keyed command receipt, timer deadlines and newly owed work all commit together.",
        ),
        paragraph(
          "Suppose that step arms a 30-second reminder at 10:00:00 UTC. A runner that restarts at 10:00:20 still owes the reminder at 10:00:30. It has ten seconds left.",
        ),
        paragraph(
          "The transaction records that the index needs updating. The call to the search service happens after commit. You can lose the runner between those two things.",
        ),
        {
          _tag: "Table",
          headers: [
            "What failed",
            "Memory",
            "Worker + IndexedDB",
            "Cluster + SQLite",
            "Cluster + Postgres",
          ],
          rows: [
            ["Tab A closes", "Its scope ends", "Tab B stays connected", "No change", "No change"],
            [
              "All tabs close",
              "Tab state is gone",
              "Next worker reads the store",
              "No change",
              "No change",
            ],
            ["Site data is cleared", "No stored copy", "Local data is lost", "No change", "No change"],
            [
              "Server stops before commit",
              "Process state is gone",
              "No change",
              "Prior step stands",
              "Prior step stands",
            ],
            [
              "Server stops after commit",
              "Process state is gone",
              "No change",
              "Restart on the same disk",
              "A new owner can take over",
            ],
            [
              "Host dies after an external write",
              "No durable retry",
              "Worker can retry",
              "Runner can retry",
              "New owner can retry",
            ],
          ],
        },
        paragraph(
          "The last row assumes the host died before it could record completion. The new owner sees unfinished work. It can call the same provider again, even if the first call went through.",
        ),
      ],
    },
    {
      id: "fence",
      heading: "What if the first runner wakes up?",
      blocks: [
        paragraph(
          "Suppose Runner 1 freezes just before updating a search index. Runner 2 takes over the shard and writes a newer value. Five seconds later, Runner 1 wakes up and finishes its old write. Motive’s own database locks can’t stop it talking to a separate service.",
        ),
        paragraph(
          "For repeated delivery of the same work, pass the emit or Activity handler’s `idempotencyKey` to the receiver. Have it record the key in the same transaction as the write. Two different writes have different keys, so you also need a way to turn away the old runner.",
        ),
        paragraph(
          "Create a `ProviderFence` with the index’s SQL client, run `fence.initialize()` and pass `fence` to the Cluster layer. On takeover, the runner calls `fence.install(grant)` to advance the ownership epoch for that instance.",
        ),
        { _tag: "Code", language: "ts", filename: "index-edition.ts", code: fenceSource },
        paragraph(
          "In the handler, `fence.current` reads `CurrentGrant` and calls `fence.mutate(grant, localWrite)`. The fence checks the epoch and start ID in the transaction that writes the row. If Runner 1 turns up late, the write fails with `StorageError` and operation `StaleProviderEpoch`.",
        ),
      ],
    },
    {
      id: "retry",
      heading: "What happens when a reply gets lost?",
      blocks: [
        paragraph(
          "You click Publish. The engine commits `Published` at `#2` and queues `IndexRequested`. Then the Wi-Fi drops before `Handled` makes it back.",
        ),
        paragraph(
          "From the caller’s end, a request that never arrived and a reply that disappeared look exactly alike. You get a broken connection either way. How safely you can retry depends on whether you gave the event a `PrimaryKey` or supplied a `messageId` to `engine.send`.",
        ),
        { _tag: "Code", language: "ts", filename: "publish-event.ts", code: publishSource },
        wire,
      ],
    },
    {
      id: "receipts",
      heading: "Retry the submission you actually sent",
      blocks: [
        paragraph(
          "Generate the key once, when the user clicks Publish. Keep the original payload. To retry, send the same instance the same qualified event address, key and encoded content.",
        ),
        list(
          [
            "Same key, same content.",
            "While the receipt is retained, Motive returns the original answer, including position `#2`. The transition and the outbox work don’t run a second time just because you retried.",
          ],
          [
            "Same key, different content.",
            "Suppose the editor now shows edition 2. If your retry loop rebuilds the event from the editor and reuses `doc-42-ed-1`, the canonical digests differ. Motive returns `Conflict`. Recover edition 1’s receipt with its original bytes. Give the edit its own key.",
          ],
          [
            "Expired receipt.",
            "SQL and IndexedDB receipts have no expiry by default. With `receiptTtlMs` set, looking up an expired key can leave a tombstone. The retry fails with `ReceiptExpired`. Read the current head or a View and reconcile before you issue a fresh key.",
          ],
        ),
        paragraph(
          "Timeline pruning leaves command receipts alone. SQL uses `stepRetention` and also protects recent steps for `redeliveryWindowMs` and steps needed by active Activities. IndexedDB calls its timeline setting `retention`.",
        ),
        paragraph(
          "After `Purge.purgeExpiredReceiptTombstones` removes an expired SQL key, an old retry could run again. Keep the cutoff older than any possible client retry.",
        ),
      ],
    },
    {
      id: "disconnect",
      heading: "When the caller has no answer",
      blocks: [
        paragraph(
          "Without a key, the engine can’t distinguish a retry from a second click. Over HTTP or RPC, check the current state before sending again. A machine that accepts another post could append the message twice.",
        ),
        paragraph(
          "If the worker disconnects after the tab posts an unkeyed send or an `interrupt`, the tab client reports `GenerationOutcomeUnknown`. An awaited keyed send can retry automatically with the original bytes when a replacement worker opens the same store.",
        ),
        paragraph(
          "Clearing site data can erase the checkpoints and receipts together. Motive saves a random `storeId` in each IndexedDB namespace. If it changes on reconnect, the tab client stops with `GenerationProtocolFailure` and reason `StoreLost`. Drop saved cursors, reconcile and create a fresh client.",
        ),
        paragraph(
          "A send with `{ discard: true }` waits only for admission. Memory queues the event in the current scope. The worker and Cluster persist it. Admission can fail, but once you get `void` you won’t hear about a later conflict or refusal. Await the send if the next action depends on its result.",
        ),
      ],
    },
    {
      id: "idempotency",
      heading: "Which side needs the key?",
      blocks: [
        paragraph(
          "On the way in, `PrimaryKey` or `messageId` lets the caller recover a retained receipt. On the way out, the receiver uses `idempotencyKey` to recognize repeated work and a `ProviderFence` to reject a stale owner.",
        ),
        paragraph(
          "See [Engines](/docs/run-and-observe/engines) for runnable host setups and [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery) for SQL wiring and recovery checks.",
        ),
        paragraph(
          "Want to edit the Thread chart yourself? [Open Thread in the Playground](/playground?example=choose-an-engine-01) to modify its TypeScript source.",
        ),
      ],
    },
  ],
  examplePrefix: "choose-an-engine",
  exercises: [],
  beats: [],
})

export const chooseAnEngine: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "choose-an-engine-01",
      lessonId: lesson.id,
      title: "Choose an Engine · Thread",
      summary: "Send Post and use Diff to see what changed in Thread.",
      mode: "browser",
      sourceCode: threadSource,
      filename: "choose-an-engine-01.ts",
      chart: ThreadChart,
    },
  ],
}
