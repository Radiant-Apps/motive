import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { accepted, type Case, outlives, releases, runs, starts } from "../../motive/test/failing-setup.js"
import { moveDesk } from "../../motive/test/lifetime.js"
import { givesBack, goesOn, heldUp, providerHeldUp, startsAgain } from "../../motive/test/replaced-setup.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

const storage = () =>
  IndexedDbStorage.layer({ database: "setup", namespace: "main", indexedDB: new IDBFactory() })
/** Each call makes an engine on the same saved state. */
const engine = () => {
  const saved = storage()
  return () =>
    Layer.effectContext(
      Effect.gen(function* () {
        const { driver, ops } = yield* makeBrowserRuntime(yield* IndexedDbStorageService, {})
        return Context.make(Engine.StatechartEngine, driver).pipe(Context.add(Engine.StatechartOps, ops))
      }),
    ).pipe(Layer.provide(saved), Layer.orDie)
}
const calls: readonly Case[] = [
  {
    title: "events keep their order while the setup of their machine takes long",
    run: (world) =>
      Effect.gen(function* () {
        yield* world.life(world.start("one"))
        yield* world.breaks("one", "hangs")
        yield* world.life(
          Effect.gen(function* () {
            const sent = yield* Effect.forEach(["1", "2", "3", "4"], (text) =>
              Effect.forkScoped(world.add("one", text), { startImmediately: true }),
            )
            yield* world.mend("one")
            yield* Fiber.joinAll([...sent, yield* Effect.forkScoped(world.add("one", "5"))])
            expect(yield* world.log("one")).toBe("12345")
          }),
        )
      }),
  },
]
for (const one of [...starts, ...outlives, ...accepted, ...calls])
  it.live(one.title, () => runs(one, engine()), 40000)

for (const { title, run } of [startsAgain, goesOn, heldUp, providerHeldUp, ...[true, false].map(givesBack)])
  it.live(title, () => run(false).pipe(Effect.scoped, Effect.provide(engine()())), 20000)

for (const fault of ["fails", "hangs"] as const)
  it.live(
    `the browser opens and a machine moves to a new release while its setup ${fault}`,
    () =>
      Effect.gen(function* () {
        const { old, next, start, goesOn } = yield* releases(fault)
        const saved = storage()
        const open = (reg: typeof old) =>
          BrowserStatechartEngine.layer(
            Layer.effectDiscard(Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(reg))),
            { beforeReady: Effect.void, migrationSources: [old] },
          ).pipe(Layer.provide(saved))
        yield* Effect.provide(start, open(old), { local: true })
        yield* Effect.gen(function* () {
          yield* BrowserMigration.migrate({ declaration: moveDesk, instanceId: "one" })
          yield* goesOn
        }).pipe(Effect.provide(open(next), { local: true }), Effect.timeout("20 seconds"))
      }),
    30000,
  )

const Add = Schema.TaggedStruct("Add", { text: Schema.String })
const Bell = Timer.relative("Bell")
class Watch extends State.Atomic<Watch>()("Watch", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Watch>()(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done),
    on(Add)
      .update(Watch, ({ state, event }) => ({ log: state.log + event.text }))
      .restart(Bell),
  ])
}
const watch = Statechart.make(Watch, { accepts: [Add] })
it.live("events keep their order when the chart is registered again while they wait", () =>
  Effect.gen(function* () {
    const { driver } = yield* makeBrowserRuntime(yield* IndexedDbStorageService, {})
    const [held, release] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let steps = 0
    const hold = Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))
    const Ring = () => Effect.as(++steps === 2 ? hold : Effect.void, 3_600_000)
    const send = (text: string) =>
      Effect.forkScoped(driver.send(watch.name, "one", Add.make({ text })), { startImmediately: true })
    yield* driver.register(yield* watch.registration({ timers: { Bell: Ring } }))
    yield* driver.start(watch.name, "one")
    const sent = [yield* send("1")]
    yield* Deferred.await(held)
    sent.push(yield* send("2"))
    yield* driver.register(yield* watch.registration(Effect.succeed({ timers: { Bell: Ring } })))
    sent.push(yield* send("3"))
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.joinAll(sent)
    expect((yield* driver.snapshot(watch.name, "one")).states).toMatchObject([{ log: "123" }])
  }).pipe(Effect.scoped, Effect.provide(storage()), Effect.timeout("10 seconds")),
)
