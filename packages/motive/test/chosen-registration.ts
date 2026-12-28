import { Context, Deferred, Effect, Exit, Option, Schedule, Schema, SchemaGetter, Scope } from "effect"
import { Activity, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

/** The registration whose services a codec or a handler can see. */
class Source extends Context.Service<Source, string>()("test/Source") {}
/** Runs in the middle of the step that reads the key of an Output. */
let read: (name: string) => Effect.Effect<void> = () => Effect.void
const Key = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text: string) =>
      Effect.flatMap(Effect.serviceOption(Source), (name) =>
        Effect.as(Option.isSome(name) ? read(name.value) : Effect.void, text),
      ),
    ),
    encode: SchemaGetter.transform((text: string) => text),
  }),
)
const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Key, resource: Schema.String }).pipe(Resource.expires(Ttl))
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
class Shelf extends State.Atomic<Shelf>()("Shelf") {
  static rules = Rules.of<typeof Shelf>()(this, ({ provide }) => [provide(File)])
}
const shelf = Statechart.make(Shelf)
const file = shelf.resource(File)
const Shared = File.slot("Shared")
const Ping = Schema.TaggedStruct("Ping", {})
class Writer extends State.Atomic<Writer>()("Writer", {
  saved: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Save).using(Shared),
    on(Save.Done).update(Writer, ({ state }) => ({ saved: state.saved + 1 })),
    on(Save.Error),
    on(Ping),
  ])
}
const writer = Statechart.make(Writer, { accepts: [Ping] })
const files = File.toLayer(
  File.of({
    acquire: () => Effect.succeed("text"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    prepare: () => Effect.succeed("a"),
    abandon: () => Effect.void,
    settle: () => Effect.void,
  }),
)

export const title = "a step that has read a key with one registration takes no deadline from another"
/** Nothing between the close of B and the registration of C, and then only C. */
export const expected = { early: [], saved: 1, deadlines: ["C"] }
/** An Activity of the writer keeps the handlers of A. B replaces A, and A closes.
 * The step that saves the result reads the key with B, and then B closes too. */
export const chosen = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const deadlines: string[] = []
  const register = (name: string) =>
    Effect.gen(function* () {
      const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
      yield* shelf
        .register(
          {
            timers: {
              Ttl: () =>
                Effect.sync(() => {
                  deadlines.push(name)
                  return 60_000
                }),
            },
          },
          { access: [file.authorize({ output: () => true })] },
        )
        .pipe(Effect.provideService(Source, name), Effect.provide(files), Scope.provide(scope))
      return { close: Scope.close(scope, Exit.void) }
    })
  const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
  const closed = yield* Deferred.make<void>()
  const a = yield* register("A")
  yield* writer.register(
    {
      activities: {
        Save: () =>
          Deferred.succeed(working, undefined).pipe(
            Effect.andThen(Deferred.await(finish)),
            Effect.as({ key: "text" }),
          ),
      },
    },
    { slots: { Shared: file.instance(Statechart.id("one")) } },
  )
  yield* engine.start(shelf.name, "one")
  yield* engine.start(writer.name, "one")
  yield* Deferred.await(working)
  const b = yield* register("B")
  yield* a.close
  read = (name) =>
    name === "B" ? Effect.andThen(b.close, Deferred.succeed(closed, undefined)) : Effect.void
  yield* Deferred.succeed(finish, undefined)
  yield* Effect.timeout(Deferred.await(closed), "5 seconds")
  // This one is answered after the step, whatever became of that.
  yield* engine.send(writer.name, "one", Ping.make({}))
  const early = [...deadlines]
  yield* register("C")
  const saved = Effect.map(
    engine.snapshot(writer.name, "one"),
    (f) => Option.getOrThrow(f.at(Writer)).saved,
  )
  yield* saved.pipe(
    Effect.repeat({ until: (count) => count > 0, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
  return { early, saved: yield* saved, deadlines: [...new Set(deadlines)] }
}).pipe(Effect.ensuring(Effect.sync(() => (read = () => Effect.void))), Effect.scoped)
