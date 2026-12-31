import { Rules, State, Statechart, States } from "@radiantops/motive"
import { accepts, AwardRefund, Freeze, OpenDispute, Release } from "./escrow.js"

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
/** The one difference: Frozen has no rules, so nothing gets out of it. */
class Frozen extends State.Atomic<Frozen>()("Frozen") {}
class Released extends State.Done<Released>()("Released") {}
class Refunded extends State.Done<Refunded>()("Refunded") {}
export const EscrowBuggy = Statechart.make(Escrow, { accepts })
