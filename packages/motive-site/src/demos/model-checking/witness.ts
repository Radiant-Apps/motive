import { ModelCheck, type Snapshot } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"
import { EscrowBuggy } from "./buggyEscrow.js"
import { AwardRefund, EscrowFixed, model } from "./escrow.js"

export const Verdict = Schema.Literals(["Passed", "Violated", "Partial"])
const Leaf = Schema.Literals(["Funded", "Disputed", "Frozen", "Released", "Refunded"])
export type Leaf = typeof Leaf.Type

const buggy = () => Effect.runSync(ModelCheck.explore(EscrowBuggy, model))
const fixed = () => Effect.runSync(ModelCheck.explore(EscrowFixed, model))
/** Walks every path of one of the two charts, now, and says how that went. */
export const verdict = (exit: boolean) => (exit ? fixed() : buggy()).status

/** The shortest way into the trap, as the checker found it. */
const witness = buggy().violations[0]!.trace

/** The repaired chart has one step left once the witness has run out. */
export const lastStep = (exit: boolean) => witness.length + (exit ? 1 : 0)

const read = ({ _tag, configuration, seq }: Snapshot.Frame) => ({
  status: _tag,
  leaf: Schema.decodeUnknownSync(Leaf)(configuration.at(-1)),
  /** Steps committed since boot. */
  commits: seq - 1,
})

/** Replays the witness from boot, as far as `step`, on the chart with or without the exit. */
export function replay(exit: boolean, step: number) {
  const trace = witness.slice(0, step)
  if (!exit) return read(Effect.runSync(ModelCheck.replay(EscrowBuggy, trace)).snapshot)
  const simulator = Effect.runSync(ModelCheck.replay(EscrowFixed, trace))
  return read(
    step > witness.length
      ? Result.getOrThrow(simulator.send(AwardRefund.make({}))).snapshot
      : simulator.snapshot,
  )
}
