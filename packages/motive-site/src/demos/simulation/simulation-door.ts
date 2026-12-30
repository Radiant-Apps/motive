import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Unlock = Schema.TaggedStruct("Unlock", { badge: Schema.NonEmptyString })
export const Close = Schema.TaggedStruct("Close", {})
export const Seal = Schema.TaggedStruct("Seal", { reason: Schema.NonEmptyString })
export const DoorOpened = Schema.TaggedStruct("DoorOpened", { badge: Schema.NonEmptyString })
export const AutoLocked = Schema.TaggedStruct("AutoLocked", { badge: Schema.NonEmptyString })
export const AutoLock = Timer.relative("AutoLock")
const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open, Sealed])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [
    on(Unlock, Open, ({ event }) => ({ badge: event.badge })).emit(DoorOpened, ({ event }) => ({
      badge: event.badge,
    })),
    on(Seal, Sealed, ({ event }) => event.reason),
  ])
}
export class Open extends State.Atomic<Open>()("Open", { badge: Schema.NonEmptyString }) {
  static rules = rules(this, ({ arm, on }) => [
    on(Close, Closed),
    on(AutoLock.Done, Closed).emit(AutoLocked, ({ state }) => ({ badge: state.badge })),
    on(Seal, Sealed, ({ event }) => event.reason),
    arm(AutoLock),
  ])
}
export class Sealed extends State.Done<Sealed>()("Sealed", Schema.String) {}

export const DoorChart = Statechart.make(Door, { accepts: [Unlock, Close, Seal] })
