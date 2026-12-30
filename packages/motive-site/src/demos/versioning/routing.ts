import { Migration, Rules, State, Statechart } from "@radiantops/motive"
import { Engine, outgoingMessage, readMessage } from "@radiantops/motive/driver"
import { Cause, Effect, Exit, Schema } from "effect"
import { stamp } from "./orders.js"

const v2 = { release: "2", build: "order-2" }
const owner = { chartName: "Order", instanceId: "order-42" }
const oldUnits = Schema.Union([Schema.Int, Schema.Literal("pair")])
const newUnits = Schema.Union([Schema.Int, Schema.Struct({ count: Schema.Int })])
const oldOutcome = Schema.Exit(oldUnits, Schema.Never, Schema.Defect())
const newOutcome = Schema.Exit(newUnits, Schema.Never, Schema.Defect())

function legacy() {
  const Dispatch = Schema.TaggedStruct("Dispatch", { units: oldUnits })
  const rules = Rules.of<typeof Order>()
  class Order extends State.Atomic<Order>()("Order") {
    static rules = rules(this, ({ on }) => [on(Dispatch, Order)])
  }
  return Statechart.make(Order, { accepts: [Dispatch] })
}
function current() {
  const Dispatch = Schema.TaggedStruct("Dispatch", { units: newUnits })
  const rules = Rules.of<typeof Order>()
  class Order extends State.Atomic<Order>()("Order") {
    static rules = rules(this, ({ on }) => [on(Dispatch, Order)])
  }
  return Statechart.make(Order, { accepts: [Dispatch] })
}
const v1Chart = legacy()
const v2Chart = current()
export const duties = ["Send", "ChildOutcome", "Stop", "Expiry"] as const
export const policies = ["listed", "unlisted", "unversioned"] as const
export const Routing = Schema.Struct({
  rollback: Schema.Boolean,
  compatible: Schema.Boolean,
  policy: Schema.Literals(policies),
  duty: Schema.Literals(duties),
})
export type Routing = typeof Routing.Type
export const initial: Routing = { rollback: true, compatible: false, policy: "unlisted", duty: "Send" }

// Use a shape unique to the sending release in each direction. A V1 producer
// cannot demonstrate a V2-only shape without violating its own contract.
export function route({ rollback, compatible, policy, duty }: Routing) {
  return Effect.runSync(
    Effect.gen(function* () {
      const options = (recipient: boolean, own: Migration.Release, other: Migration.Release) =>
        recipient && policy === "unversioned"
          ? {}
          : {
              lineage: {
                ...own,
                readsMessagesFrom: (recipient ? policy === "listed" : own === v2) ? [other] : [],
              },
            }
      const one = yield* v1Chart.registration(undefined, options(rollback, stamp, v2))
      const two = yield* v2Chart.registration(undefined, options(!rollback, v2, stamp))
      const [sender, recipient] = rollback ? [two, one] : [one, two]
      const oldValue = compatible ? 2 : "pair"
      const newValue = compatible ? 2 : { count: 2 }
      const event = { _tag: "Dispatch", units: rollback ? newValue : oldValue }
      // Show the payload being checked, leaving out transport coordinates.
      const task =
        duty === "Send"
          ? { address: event._tag, event }
          : duty === "ChildOutcome"
            ? {
                exit: rollback
                  ? yield* Schema.encodeEffect(newOutcome)(Exit.succeed(newValue))
                  : yield* Schema.encodeEffect(oldOutcome)(Exit.succeed(oldValue)),
              }
            : duty === "Stop"
              ? { kind: "Cancel", target: owner }
              : {
                  kind: "Expiry",
                  target: owner,
                  provider: "LabelPrinter",
                  key: "printer-42",
                  generation: 1,
                }
      const wire = outgoingMessage(sender, duty, task)
      const facts = {
        wire,
        forward: !!one.manifest.lineage && Migration.readsMessages(two.manifest, one.manifest.lineage),
        backward: !!two.manifest.lineage && Migration.readsMessages(one.manifest, two.manifest.lineage),
      }
      if (!("sender" in wire)) return { ...facts, outcome: "Control" as const }
      const from = yield* Schema.decodeUnknownEffect(Migration.Release)(wire.sender)
      const decode =
        duty === "Send"
          ? recipient.decoders.Dispatch!("event" in wire ? wire.event : undefined)
          : Schema.decodeUnknownEffect(rollback ? oldOutcome : newOutcome)(
              "exit" in wire ? wire.exit : undefined,
            )
      const read = yield* readMessage(recipient, owner, 2, from, decode).pipe(
        Effect.catchTag("CheckpointIncompatible", (error) => Effect.succeed(error)),
      )
      if (read instanceof Engine.CheckpointIncompatible)
        return {
          ...facts,
          outcome: read._tag,
          error: read,
          delays: Array.from({ length: 10 }, (_, i) => Math.min(60_000, 100 * 2 ** (i + 1))),
        }
      if (Exit.isFailure(read))
        return { ...facts, outcome: "Contract" as const, error: Cause.squash(read.cause) }
      return { ...facts, outcome: "Delivered" as const, decoded: read.value }
    }),
  )
}

export const checkpointPhases = ["Read", "BeforeCommit", "Reply"] as const
export const storagePhases = ["Read", "BeforeCommit", "AfterCommit", "ReplyUnavailable", "Unknown"] as const
export function checkpoint(phase: (typeof checkpointPhases)[number]) {
  return new Engine.CheckpointIncompatible({
    ...owner,
    phase,
    seq: 2,
    artifact: phase === "Reply" ? "Snapshot" : "Head",
    evidence: [],
  })
}
export function storage(choice: (typeof storagePhases)[number]) {
  return new Engine.StorageError({
    ...owner,
    phase: choice === "ReplyUnavailable" ? "AfterCommit" : choice,
    operation:
      choice === "AfterCommit"
        ? "ReplyHistoryPruned"
        : choice === "ReplyUnavailable"
          ? choice
          : choice === "Read"
            ? "headCheckpoint"
            : "commit",
    evidence: [],
  })
}
export function advise(error: Engine.StorageError | Engine.CheckpointIncompatible) {
  const { phase } = error
  const committed =
    phase === "Unknown" || ("operation" in error && error.operation === "ReplyUnavailable")
      ? "Unknown"
      : phase === "Reply" || phase === "AfterCommit"
        ? "Yes"
        : "No"
  const action =
    committed === "Unknown"
      ? "Inspect headCheckpoint and steps before acting again."
      : committed === "Yes"
        ? "Recover the receipt. Retry only within the receipt window with the original key and encoded bytes."
        : error._tag === "CheckpointIncompatible"
          ? "Migrate or route to a compatible runner."
          : phase === "Read"
            ? "Check storage availability and retry the read."
            : "Check the storage log and retry once the condition clears."
  return { committed, retry: committed === "No" ? "Only after fix" : "No", action }
}
