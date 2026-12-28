import { expect, it } from "@effect/vitest"
import { Effect, Schema, type Layer } from "effect"
import { Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const size = 300
const count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Resize = Schema.TaggedStruct("Resize", { size: Schema.Int })
const Members = Timer.relative("Member").each("Members")
const Last = Timer.relative("Last").each("Lasts")
const rules = Rules.of<typeof Group>()
class Group extends State.Atomic<Group>()("Group", { size: count, added: count, removed: count }) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Members, ({ state }) => Array.from({ length: state.size }, (_, i) => "member-" + i)),
    // Starts after every added member was handled, so its position is a high one.
    arm(Last, ({ state }) => (state.added === size ? ["last"] : [])),
    on(Resize).update(Group, ({ event }) => ({ size: event.size })),
    on(Members.MemberAdded).update(Group, ({ target }) => ({ added: target.added + 1 })),
    on(Members.MemberRemoved).update(Group, ({ target }) => ({ removed: target.removed + 1 })),
  ])
}
const group = Statechart.make(Group, { accepts: [Resize] })
const members = group.toLayer({ timers: { Member: () => 3_600_000, Last: () => 3_600_000 } })
type Charts = Layer.Layer<never, Layer.Error<typeof members>, Engine.StatechartEngine>

/** Two owners of the same storage, one after the other. */
export function largeFamily<E, R, S, E2>(
  storage: (test: string) => Layer.Layer<S, E2>,
  host: (test: string, charts: Charts) => Layer.Layer<Engine.StatechartEngine | R, E, S>,
) {
  it.live(
    "follows more members than the microstep limit, and the next owner can open them",
    () => {
      const run = <A, E3>(body: (engine: Engine.Driver) => Effect.Effect<A, E3>) =>
        Effect.flatMap(Engine.StatechartEngine, body).pipe(
          Effect.provide(host("large_family", members), { local: true }),
        )
      const resize = (engine: Engine.Driver, size: number) =>
        Effect.andThen(
          engine.send(group.name, "group", Resize.make({ size })),
          engine.snapshot(group.name, "group"),
        )
      return Effect.gen(function* () {
        const full = yield* run((engine) =>
          Effect.andThen(engine.start(group.name, "group"), resize(engine, size)),
        )
        expect(full.states[0]).toMatchObject({ added: size, removed: 0 })
        expect(full.timers).toHaveLength(size + 1)
        expect(full.timers.find((m) => m.key === "last")?.microstep).toBeGreaterThan(size)
        const empty = yield* run((engine) => resize(engine, 0))
        expect(empty.states[0]).toMatchObject({ added: size, removed: size })
        expect(empty.timers.map((m) => m.key)).toEqual(["last"])
      }).pipe(Effect.provide(storage("large_family")))
    },
    30_000,
  )
}
