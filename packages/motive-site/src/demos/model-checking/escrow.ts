import { Rules, type Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Release = Schema.TaggedStruct("Release", {})
export const OpenDispute = Schema.TaggedStruct("OpenDispute", {})
export const Freeze = Schema.TaggedStruct("Freeze", {})
export const AwardRefund = Schema.TaggedStruct("AwardRefund", {})

/** Every command there is. A search tries all of them in every state it finds. */
export const accepts = [Release, OpenDispute, Freeze, AwardRefund] as const
export const model = {
  events: [Release.make({}), OpenDispute.make({}), Freeze.make({}), AwardRefund.make({})],
  deadlocks: true,
  eventually: { settled: (snapshot: Snapshot.Frame) => snapshot._tag === "Done" },
  forbidUnreachable: true,
}

const rules = Rules.of<typeof Escrow>()
class Escrow extends State.Compound<Escrow>()("Escrow") {
  static states = States.make(() => [Funded, Disputed, Frozen, Released, Refunded])
}
class Funded extends State.Atomic<Funded>()("Funded") {
  static rules = rules(this, ({ on }) => [on(Release, Released), on(OpenDispute, Disputed)])
}
class Disputed extends State.Atomic<Disputed>()("Disputed") {
  static rules = rules(this, ({ on }) => [on(Freeze, Frozen), on(AwardRefund, Refunded)])
}
class Frozen extends State.Atomic<Frozen>()("Frozen") {
  static rules = rules(this, ({ on }) => [on(AwardRefund, Refunded)])
}
class Released extends State.Done<Released>()("Released") {}
class Refunded extends State.Done<Refunded>()("Refunded") {}
export const EscrowFixed = Statechart.make(Escrow, { accepts })
