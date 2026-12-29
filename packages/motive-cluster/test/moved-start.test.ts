import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { SqlError } from "effect/sql"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { journal } from "../../motive/test/author-errors.js"
import {
  instanceId,
  LeftPrinting,
  moves,
  press,
  register,
  startingWork,
  until,
} from "../../motive/test/starting-work.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const runner = <E>(prefix: string, charts: Effect.Effect<void, E, Engine.StatechartEngine>) =>
  Layer.effectDiscard(charts).pipe(
    // The shared migration cases locate the moved Activity by its original exception.
    Layer.provideMerge(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50, logParkedCauses: true }),
    ),
  )

/** Only a start that needs a Resource looks for owed cleanup in this way. */
const lookForCleanup = "AND o.kind='Release'"
startingWork(
  (prefix, look) =>
    Layer.effectDiscard(
      Effect.map(driverStorage, ({ db }) => {
        const apply = (sql: typeof db.sql, _: unknown, args: [TemplateStringsArray, ...unknown[]]) => {
          const statement = sql(...args)
          return String(args[0]).includes(lookForCleanup) ? Effect.tap(statement, () => look) : statement
        }
        Object.assign(db, { sql: new Proxy(db.sql, { apply }) })
      }),
    ).pipe(Layer.provideMerge(database({ prefix }))),
  runner,
  { empty: StatechartMigration.migrate(moves.empty), again: StatechartMigration.migrate(moves.again) },
)

it.live("an Activity starts again if its runner could not read where it is", () =>
  Effect.gen(function* () {
    const prefix = "unread_place"
    const [printed, freed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    yield* Deferred.succeed(freed, undefined)
    const started: { readonly key: string; readonly at: string }[] = []
    let taken = 0
    let fails = false
    const log = journal()
    // The next read after the Resource was taken for the first time fails.
    const take = Effect.sync(() => {
      fails = ++taken === 1
    })
    const give = Effect.die("cannot give it back")
    const unreadable = Layer.effectDiscard(
      Effect.map(driverStorage, (store) => {
        const head = store.head.bind(store)
        const failure = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: "gone" }) })
        Object.assign(store, {
          head: (...args: Parameters<typeof head>) =>
            Effect.suspend(() => {
              if (!fails) return head(...args)
              fails = false
              return Effect.fail(failure)
            }),
        })
      }),
    )
    yield* Effect.gen(function* () {
      const { start, snapshot } = yield* Engine.StatechartEngine
      yield* start(press.name, instanceId)
      yield* until(Effect.sync(() => started.length === 1))
      expect(taken).toBe(2)
      // The chart handles an error of this Activity, but it had none.
      const frame = yield* snapshot(press.name, instanceId)
      expect(Option.isSome(frame.at(LeftPrinting))).toBe(true)
      expect(frame.activities).toMatchObject([{ status: "Running", attempt: 1 }])
      expect(log.about("cannot give it back")).toHaveLength(1)
    }).pipe(
      Effect.provide(
        runner(prefix, register({ started, printed, freed, take, give })).pipe(
          Layer.provideMerge(unreadable),
          Layer.provideMerge(database({ prefix })),
          Layer.provideMerge(log.logger),
        ),
      ),
    )
  }),
)

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Save = Activity.make("Save", { success: Schema.Struct({ file: File.Output }) })
class Archive extends State.Atomic<Archive>()("Archive") {
  static rules = Rules.of<typeof Archive>()(this, ({ provide }) => [provide(File)])
}
const archive = Statechart.make(Archive)
const Shelf = File.slot("Shelf")
const SaveHere = Save.as("SaveHere")
const SaveThere = Save.as("SaveThere")
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Here, There])
}
class Here extends State.Atomic<Here>()("Here") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(SaveHere).using(Shelf),
    on(SaveHere.Done),
    on(SaveHere.Error),
  ])
}
class There extends State.Atomic<There>()("There") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(SaveThere).using(Shelf),
    on(SaveThere.Done),
    on(SaveThere.Error),
  ])
}
const desk = Statechart.make(Desk)
const toThere = Migration.make({
  from: desk,
  to: desk,
  migrationId: "to-there",
  rejection: Schema.Never,
  migrate: (source) =>
    desk.restore({
      _tag: "Running",
      configuration: [new Desk(), new There()],
      dispositions: [Migration.retain(Option.getOrThrow(source.activity(SaveHere)), SaveThere)],
    }),
})

it.live("an Activity that moves while the machine with its Resource opens starts at its new site", () =>
  Effect.gen(function* () {
    const opening = yield* Deferred.make<void>()
    const opened = yield* Deferred.make<void>()
    const started = yield* Deferred.make<string>()
    const files = archive.resource(File)
    const worker = (open: Effect.Effect<unknown>) =>
      runner(
        "moved_save",
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* archive.register(undefined, { access: [files.authorize({ output: () => true })] }).pipe(
            Effect.provide(
              File.toLayer(
                Effect.as(
                  open,
                  File.of({
                    prepare: ({ material }) => Effect.succeed(material),
                    settle: () => Effect.void,
                    abandon: () => Effect.void,
                  }),
                ),
              ),
            ),
          )
          yield* engine.register(
            yield* desk.registration(
              {
                activities: {
                  Save: ({ address }) =>
                    Effect.andThen(Deferred.succeed(started, address.occurrence), Effect.never),
                },
              },
              { slots: { Shelf: files.instance(Statechart.id("files")) } },
            ),
          )
        }),
      )
    const start = (chart: string, id: string) =>
      Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(chart, id))
    yield* start(archive.name, "files").pipe(Effect.provide(worker(Effect.void), { local: true }))
    // A new runner has to open the archive before the desk can save there.
    yield* Effect.gen(function* () {
      yield* start(desk.name, "one")
      yield* Deferred.await(opening)
      yield* StatechartMigration.migrate({ declaration: toThere, instanceId: "one" })
      yield* Deferred.succeed(opened, undefined)
      expect(yield* Deferred.await(started)).toBe("SaveThere")
    }).pipe(
      Effect.ensuring(Deferred.succeed(opened, undefined)),
      Effect.provide(worker(Effect.andThen(Deferred.succeed(opening, undefined), Deferred.await(opened))), {
        local: true,
      }),
    )
  }).pipe(Effect.provide(database({ prefix: "moved_save" }))),
)
