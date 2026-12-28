import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { Rules, State, StatechartEngine as Engine, Statechart, States, Timer } from "@radiantops/motive"

const Note = Schema.TaggedStruct("Note", { n: Schema.Int })
const Hold = Schema.TaggedStruct("Hold", {})
const notes = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))
/** The handler that gives this timer its duration keeps a step busy. */
const Slow = Timer.relative("Slow")
const rules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk", { notes }) {
  static states = States.make(() => [Free, Held])
  static rules = rules(this, ({ on }) => [
    on(Note).update(Clerk, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
  ])
}
class Free extends State.Atomic<Free>()("Free") {
  static rules = rules(this, ({ on }) => [on(Hold, Held)])
}
class Held extends State.Atomic<Held>()("Held") {
  static rules = rules(this, ({ arm, on }) => [arm(Slow), on(Slow.Done)])
}
const clerk = Statechart.make(Clerk, { accepts: [Note, Hold] })

it.live("a busy machine holds only as many discarded sends as its mailbox, and then takes them", () => {
  const begun = Deferred.makeUnsafe<void>()
  const go = Deferred.makeUnsafe<void>()
  const slow = () =>
    Deferred.succeed(begun, undefined).pipe(
      Effect.andThen(Deferred.await(go)),
      Effect.as("1 hour" as const),
    )
  const host = clerk
    .toLayer({ timers: { Slow: slow } })
    .pipe(Layer.provideMerge(Engine.layerMemoryWith({ mailboxCapacity: 3 })))
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const post = (n: number) => engine.send(clerk.name, "one", Note.make({ n }), { discard: true })
    const read = Effect.map(
      engine.snapshot(clerk.name, "one"),
      ({ states }) => (states[0] as { readonly notes: readonly number[] }).notes,
    )
    yield* engine.start(clerk.name, "one")
    yield* engine.send(clerk.name, "one", Note.make({ n: 0 }), { messageId: "original" })
    const held = yield* Effect.forkChild(engine.send(clerk.name, "one", Hold.make({})))
    yield* Deferred.await(begun)
    for (const n of [1, 2, 3]) yield* post(n)
    // A matching receipt needs no mailbox slot, and conflicting bytes are still a conflict.
    const replay = (n: number) =>
      engine.send(clerk.name, "one", Note.make({ n }), { discard: true, messageId: "original" })
    yield* replay(0)
    expect(yield* Effect.flip(replay(4))).toBeInstanceOf(Engine.Conflict)
    const refused = yield* Effect.flip(post(4))
    expect(refused).toBeInstanceOf(Engine.RequestCapacityExceeded)
    expect(refused).toMatchObject({ chartName: clerk.name, instanceId: "one", capacity: 3 })
    yield* Deferred.succeed(go, undefined)
    expect(yield* Fiber.join(held)).toMatchObject({ outcome: "Handled" })
    while ((yield* read).length < 4) yield* Effect.sleep("5 millis")
    // Once the machine has taken them, there is room again.
    yield* post(5)
    while ((yield* read).length < 5) yield* Effect.sleep("5 millis")
    expect(yield* read).toEqual([0, 1, 2, 3, 5])
  }).pipe(Effect.provide(host), Effect.timeout("10 seconds"))
})

it("refuses a mailbox that cannot hold a send", () => {
  for (const mailboxCapacity of [0, -1, 1.5, Infinity]) {
    const exit = Effect.runSyncExit(Effect.scoped(Layer.build(Engine.layerMemoryWith({ mailboxCapacity }))))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
      _tag: "InvalidMailboxCapacity",
    })
  }
})
