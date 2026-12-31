import { Simulator } from "@radiantops/motive"
import { readout } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import { DeskChart, legal, editorial, manifest } from "./charts/desk.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

const createRuntime = simulation(
  Simulator.make(DeskChart),
  commands("Legal/Approve", "Editorial/Approve"),
  (run, id) => run.send(id === "Legal/Approve" ? legal : editorial),
  ({ snapshot }) => [
    readout("Manifest", "v" + manifest.formatVersion),
    readout("Root identity", manifest.states[0]!.id),
    readout("Addresses", manifest.accepts.join(" · ")),
    readout("Active leaves", snapshot.configuration.filter((path) => path.includes(".")).join(" · ")),
  ],
)

export const identity = defineLesson({
  id: "understand/determinism-canonical-ir-and-identity",
  title: "Determinism, Canonical Form, and Identity",
  examplePrefix: "determinism-canonical-ir-and-identity",
  deck: "Separate placement-qualified event addresses, durable state IDs, and keyed command receipts so retries and replays stay deterministic.",
  summary:
    "Address Legal/Approve without touching Editorial, inspect canonical manifest v1, and review PrimaryKey receipt deduplication.",
  keywords: ["identity", "manifest", "digest", "namespace"],
  symbols: [
    "Migration.Manifest",
    "Migration.canonical",
    "Namespace.prepare",
    "ViewRpc.deriveEventPrimaryKey",
  ],
  diagnostics: ["Conflict", "ReceiptExpired", "StateIdentityConflict"],
  beats: [
    {
      source: sources.desk,
      focus: ["Namespace.prepare"],
      title: "Route shared schemas by placement namespace",
      body: "Click `Legal/Approve`. Both placements reuse the same `Approve` schema, and the namespace prefix routes the event only to `Legal` while `Editorial` stays in `Waiting`.",
      chart: DeskChart,
      createRuntime,
    },
  ],
  proseSections: [
    {
      id: "shape",
      heading: "Determinism and canonical manifests",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Given the same compiled program, prior `Frame`, stimulus, and step metadata (including received timestamp), the kernel produces the exact same decision. Keep guards and producers pure: read clocks, randomness, and I/O in Activities or timer bindings and pass results back as events.",
        },
        {
          _tag: "Paragraph",
          text: "Compiled programs preserve topology and authored rule order (reordering rules can change which guard wins first). `Migration.Manifest` v1 captures state paths, initial targets, fields, mounts, and event addresses; `Migration.canonical` sorts object keys while keeping array order.",
        },
        {
          _tag: "Paragraph",
          text: "A unique `static stableId` preserves a state's identity across a path rename, though you still need to review parent changes, codecs, and guard behavior because manifest equality cannot verify opaque TypeScript functions.",
        },
      ],
    },
    {
      id: "receipts",
      heading: "Idempotent command retries and receipts",
      blocks: [
        {
          _tag: "Code",
          language: "ts",
          filename: "keyed-approval.ts",
          code: `import { Namespace } from "@radiantops/motive"
import { PrimaryKey, Schema } from "effect"

class Approve extends Schema.TaggedClass<Approve>()("Approve", {
  request: Schema.NonEmptyString,
  revision: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}

export const Legal = Namespace.make("Legal", [Approve])
export const Editorial = Namespace.make("Editorial", [Approve])
export const original = new Approve({ request: "signoff-7", revision: 4 })
export const changed = new Approve({ request: "signoff-7", revision: 5 })`,
        },
        {
          _tag: "Table",
          headers: ["Outcome", "Meaning"],
          rows: [
            [
              "Address + key",
              "`ViewRpc.deriveEventPrimaryKey(address, key)` scopes keys by event address, so `Legal/Approve` and `Editorial/Approve` do not collide.",
            ],
            [
              "Matching live receipt",
              "Returns the recorded handled position without re-running the transition.",
            ],
            ["`Conflict`", "Same key submitted with a different encoded payload digest."],
            [
              "`ReceiptExpired`",
              "The original receipt aged out; inspect current instance state before issuing a new command.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Sending `changed` to the same placement while `original`'s receipt is retained returns `Conflict` because `revision` changed. Command receipts protect admission into the chart; external sinks still need their own idempotency check.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Legal/Approve`.",
      expected: "`Legal.Approved` and `Editorial.Waiting` are both active.",
      check: (s) => s.activePaths.includes("Legal.Approved") && s.activePaths.includes("Editorial.Waiting"),
    },
  ],
})
