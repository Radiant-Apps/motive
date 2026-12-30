import { Rules, State, Statechart, States } from "@radiantops/motive"
import { type Brand, Schema } from "effect"

export const ClearNorth = Schema.TaggedStruct("ClearNorth", {})
export const ClearSouth = Schema.TaggedStruct("ClearSouth", {})

const HoldNorth = Schema.TaggedStruct("HoldNorth", {})
const HoldSouth = Schema.TaggedStruct("HoldSouth", {})

const rules = Rules.of<typeof Interlocking>()

export class Interlocking extends State.Parallel<Interlocking>()("Interlocking") {
  static states = States.make(() => [Northbound, Southbound])
}

export class Northbound extends State.Compound<Northbound>()("Northbound") {
  static states = States.make(() => [NorthboundWaiting, NorthboundProceed])
}

export class NorthboundWaiting extends State.Atomic<NorthboundWaiting, Brand.Brand<"Northbound">>()(
  "Waiting",
) {
  static rules = rules(this, ({ on }) => [on(ClearNorth, NorthboundProceed)])
}

export class NorthboundProceed extends State.Atomic<NorthboundProceed>()("NorthboundProceed") {
  static rules = rules(this, ({ on }) => [on(HoldNorth, NorthboundWaiting)])
}

export class Southbound extends State.Compound<Southbound>()("Southbound") {
  static states = States.make(() => [SouthboundWaiting, SouthboundProceed])
}

export class SouthboundWaiting extends State.Atomic<SouthboundWaiting, Brand.Brand<"Southbound">>()(
  "Waiting",
) {
  static rules = rules(this, ({ on }) => [on(ClearSouth, SouthboundProceed)])
}

export class SouthboundProceed extends State.Atomic<SouthboundProceed>()("SouthboundProceed") {
  static rules = rules(this, ({ on }) => [on(HoldSouth, SouthboundWaiting)])
}

export const InterlockingChart = Statechart.make(Interlocking, {
  accepts: [ClearNorth, ClearSouth, HoldNorth, HoldSouth],
})
