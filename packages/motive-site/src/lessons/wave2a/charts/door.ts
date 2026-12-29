import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export const DoorInput = Schema.Struct({
  location: Schema.NonEmptyString,
})

export const DoorEvent = Schema.TaggedUnion({
  UnlockDoor: {},
  LockDoor: {},
  OpenDoor: {},
  CloseDoor: {},
})
const { UnlockDoor, LockDoor, OpenDoor, CloseDoor } = DoorEvent.cases
const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door", {
  location: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Closed, Open])
}
export class Closed extends State.Compound<Closed>()("Closed") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(UnlockDoor, Unlocked)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {
  static rules = rules(this, ({ on }) => [on(LockDoor, Locked), on(OpenDoor, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed)])
}

export const DoorChart = Statechart.make(Door, {
  input: DoorInput,
  accepts: DoorEvent,
  init: ({ input }) => [new Door({ location: input.location })],
})

export const DoorLive = DoorChart.toLayer()
export const live = DoorLive.pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const startDoors = Effect.gen(function* () {
  const makeDoor = yield* DoorChart.client
  const frontDoor = makeDoor(Statechart.id("front-door"))
  yield* frontDoor.start({ location: "Main lobby" })
  const backDoor = makeDoor(Statechart.id("back-door"))
  yield* backDoor.start({ location: "Service alley" })
  const secondHandle = makeDoor(Statechart.id("front-door"))
  return { frontDoor, backDoor, secondHandle }
})

export const program = Effect.gen(function* () {
  const { frontDoor, backDoor, secondHandle } = yield* startDoors
  yield* frontDoor.send.UnlockDoor()
  return {
    front: yield* frontDoor.snapshot,
    sameDoor: yield* secondHandle.snapshot,
    back: yield* backDoor.snapshot,
  }
}).pipe(Effect.provide(live), Effect.scoped)
