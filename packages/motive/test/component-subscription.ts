import { expect } from "@effect/vitest"
import { Effect, Layer, Option, Schedule, Schema } from "effect"
import { Component, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"

const Tick = Schema.TaggedStruct("Tick", { value: Schema.Int })
const Ping = Schema.TaggedStruct("Ping", { value: Schema.Int })
class Clock extends State.Atomic<Clock>()("Clock") {
  static rules = Rules.of<typeof Clock>()(this, ({ on }) => [
    on(Tick).emit(Ping, ({ event }) => ({ value: event.value })),
  ])
}
export const clock = Statechart.make(Clock, { accepts: [Tick] })
const Watch = Component.make(() => {
  class Watch extends State.Atomic<Watch>()("Watch") {
    static rules = Rules.of<typeof Watch>()(this, ({ spawn }) => [spawn(clock)])
  }
  return Watch
})
export class Main extends Watch.as<Main>()("Main") {}
const fields = { seen: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))) }

// A host listener reproduces the old subscription without running an old compiler.
const Previous = Component.make(() => {
  class Previous extends State.Compound<Previous>()("Previous", fields) {
    static states = States.make(() => [Main])
  }
  return Previous
})
class OldSide extends Previous.as<OldSide>()("Side") {
  static rules = Rules.of<typeof OldPage>()(this, ({ on }) => [
    on(Main.children.Clock.emits.Ping).update(OldSide, ({ event }) => ({ seen: event.value })),
  ])
}
class OldPage extends State.Parallel<OldPage>()("Page") {
  static states = States.make(() => [Main, OldSide])
}
const before = Statechart.make(OldPage)

const Panel = Component.make(() => {
  class Panel extends State.Compound<Panel>()("Panel", fields) {
    static states = States.make(() => [Main])
    static rules = Rules.of<typeof Panel>()(this, ({ on }) => [
      on(Main.children.Clock.emits.Ping).update(Panel, ({ event }) => ({ seen: event.value })),
    ])
  }
  return Panel
})
class Side extends Panel.as<Side>()("Side") {}
class Page extends State.Parallel<Page>()("Page") {
  static states = States.make(() => [Main, Side])
}
const after = Statechart.make(Page)
export const target = { chartName: before.name, instanceId: Statechart.id("watches") }
export const change = {
  instanceId: target.instanceId,
  declaration: Migration.make({
    from: before,
    to: after,
    migrationId: "listen-to-own-clock",
    rejection: Schema.Never,
    migrate: (s) =>
      after.restore({
        _tag: "Running",
        configuration: [
          new Page(),
          new Main(),
          new Side({ seen: Option.getOrThrow(s.snapshot.at(OldSide)).seen }),
          new Side.Main(),
        ],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.child(Main.children.Clock)), Main.children.Clock),
          Migration.retain(
            Option.getOrThrow(s.child(OldSide.Main.children.Clock)),
            Side.Main.children.Clock,
          ),
        ],
      }),
  }),
}
export const source = before.registration()
export const install = (next: boolean) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      yield* clock.register()
      if (next) yield* after.register()
      else yield* before.register()
    }),
  )
const snapshot = Effect.flatMap(Engine.StatechartEngine, (e) =>
  e.snapshot(target.chartName, target.instanceId),
)
const poll = { schedule: Schedule.spaced(20), times: 100 }
export const start = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(target.chartName, target.instanceId)
  const frame = yield* snapshot
  const clocks = frame.children.map((m) => Identity.child(m))
  for (const id of clocks)
    yield* engine
      .snapshot(clock.name, id)
      .pipe(Effect.retry({ ...poll, while: (e) => e._tag === "InstanceNotStarted" }))
  return clocks
})
export const refusal = Effect.flip(snapshot)
export const resume = (clocks: readonly string[], migrated: boolean) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const frame = yield* snapshot
    expect(frame.children.map((m) => Identity.child(m))).toEqual(clocks)
    expect(
      migrated ? Option.getOrThrow(frame.at(Side)).seen : Option.getOrThrow(frame.at(OldSide)).seen,
    ).toBe(migrated ? 11 : 0)
    const value = migrated ? 22 : 11
    yield* engine.send(clock.name, clocks[migrated ? 1 : 0]!, Tick.make({ value }))
    const updated = yield* snapshot.pipe(Effect.repeat({ ...poll, until: (s) => s.seq > frame.seq }))
    expect(
      migrated ? Option.getOrThrow(updated.at(Side)).seen : Option.getOrThrow(updated.at(OldSide)).seen,
    ).toBe(value)
  })
