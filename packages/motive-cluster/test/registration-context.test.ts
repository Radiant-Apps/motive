import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Option, Schedule, Schema, Scope, Tracer } from "effect"
import { ClusterSchema, Entity, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Write = Activity.make("Write", { success: Schema.String })
const Bell = Timer.relative("Bell")
const rules = Rules.of<typeof Page>()
class Page extends State.Compound<Page>()("Page", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Draft, Rest])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Write),
    on(Write.Done, Rest).update(Page, ({ event }) => ({ log: event.value })),
    on(Write.Error),
  ])
}
class Rest extends State.Atomic<Rest>()("Rest") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done).update(Page, ({ target }) => ({ log: target.log + ", bell" })),
  ])
}
const page = Statechart.make(Page)
class Peer extends State.Atomic<Peer>()("Peer") {}
const peer = Statechart.make(Peer)

/** Only the request that registers the chart provides it. */
class Pen extends Context.Service<Pen, string>()("test/Pen") {}
const Open = Rpc.make("Open", { success: Schema.Void, error: Schema.String })
  .annotate(ClusterSchema.Persisted, true)
  .annotate(ClusterSchema.WithTransaction, true)
const Host = Entity.make("Host", [Open])

// SQLite has one connection, so nothing else can run in an open transaction.
for (const when of postgres ? (["before", "after"] as const) : (["after"] as const))
  it.live(
    `handlers registered in an entity's transaction use their own, ${when} it ends`,
    () => {
      const prefix = "registration_context_" + when
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const app = yield* Effect.scope
        const { sql } = (yield* driverStorage).db
        const [registered, undo] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const table = sql(prefix + "_writes")
        yield* sql`CREATE TABLE ${table} (writer TEXT)`
        const seen: string[] = []
        const look = (writer: string) =>
          Effect.gen(function* () {
            const address = yield* Effect.serviceOption(Entity.CurrentAddress)
            if (address._tag === "Some") seen.push(`${writer} at ${address.value.entityType}`)
            const span = yield* Effect.serviceOption(Tracer.ParentSpan)
            let above = Option.getOrUndefined(span)
            while (above?._tag === "Span") {
              if (above.name === "registering") seen.push(`${writer} below the request`)
              above = Option.getOrUndefined(above.parent)
            }
            yield* sql`INSERT INTO ${table} VALUES (${writer})`
          }).pipe(Effect.orDie)
        const handlers = {
          activities: {
            Write: () =>
              Effect.gen(function* () {
                yield* look("activity")
                yield* engine.start(peer.name, "one")
                return yield* Pen
              }).pipe(Effect.orDie),
          },
          timers: { Bell: () => Effect.as(look("timer"), 1) },
        }
        // An app can build a client here, which keeps what it sees.
        const kept = Effect.gen(function* () {
          const services = yield* Effect.context<Pen>()
          const { activities, timers } = handlers
          return {
            activities: { Write: () => Effect.provideContext(activities.Write(), services) },
            timers,
          }
        })
        yield* peer.register()
        yield* page.register(handlers).pipe(Effect.provideService(Pen, "pencil"))
        const register = page
          .register(kept)
          .pipe(
            Effect.provideService(Pen, "ink"),
            Effect.provideService(Scope.Scope, app),
            Effect.provideService(Engine.StatechartEngine, engine),
            Effect.withSpan("registering"),
            Effect.orDie,
            Effect.andThen(Deferred.succeed(registered, undefined)),
            Effect.andThen(when === "before" ? Deferred.await(undo) : Effect.void),
            Effect.andThen(Effect.fail("undone")),
          )
        yield* (yield* Sharding.Sharding).registerEntity(
          Host,
          Effect.succeed(Host.of({ Open: () => register })),
        )
        const request = yield* Effect.forkScoped(Effect.flip((yield* Host.client)("one").Open()))
        yield* Deferred.await(registered)
        if (when === "after") yield* Fiber.join(request)
        yield* engine.start(page.name, "one")
        const { states } = yield* engine.snapshot(page.name, "one").pipe(
          Effect.repeat({
            until: ({ states }) => JSON.stringify(states).includes("bell"),
            schedule: Schedule.spaced("20 millis"),
          }),
          Effect.timeout("8 seconds"),
        )
        yield* Deferred.succeed(undo, undefined)
        expect(yield* Fiber.join(request)).toBe("undone")
        expect(JSON.stringify(states)).toContain("ink, bell")
        const rows = yield* sql<{ writer: string }>`SELECT writer FROM ${table}`
        expect(rows.map(({ writer }) => writer)).toEqual(["activity", "timer"])
        expect(seen).toEqual(["activity at Statechart/Page", "timer at Statechart/Page"])
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }))),
        ),
      )
    },
    15000,
  )

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
class Shelf extends State.Atomic<Shelf>()("Shelf") {
  static rules = Rules.of<typeof Shelf>()(this, ({ provide }) => [provide(File)])
}
const shelf = Statechart.make(Shelf)
const file = shelf.resource(File)
const Shared = File.slot("Shared")
class Writer extends State.Atomic<Writer>()("Writer", {
  saved: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Save).using(Shared),
    on(Save.Done).update(Writer, () => ({ saved: true })),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)

it.live("handlers made for another machine do not see its transaction, and cannot wait for their own", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { sql } = (yield* driverStorage).db
    const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const made: string[] = []
    const binding = File.toLayer(
      File.of({
        acquire: () => Effect.succeed("text"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () => Effect.succeed("a"),
        abandon: () => Effect.void,
        settle: () => Effect.void,
      }),
    )
    const place = (name: string) =>
      shelf
        .register(
          Effect.gen(function* () {
            const { _tag } = yield* Effect.serviceOption(sql.transactionService)
            made.push(`${name} ${_tag}`)
            // SQLite has one connection, which the step must not hold meanwhile.
            yield* sql`SELECT 1 AS one`
            if (name === "second") {
              const own = yield* Effect.flip(Effect.timeout(engine.start(shelf.name, "one"), "2 seconds"))
              made.push("operation" in own ? own.operation : own._tag)
            }
            return { timers: { Ttl: () => Effect.succeed(60_000) } }
          }).pipe(Effect.orDie),
          { access: [file.authorize({ output: () => true })] },
        )
        .pipe(Effect.provide(binding))
    yield* place("first")
    yield* writer.register(
      {
        activities: {
          Save: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(working, undefined)
              yield* Deferred.await(finish)
              return { key: "text" }
            }),
        },
      },
      { slots: { Shared: file.instance(Statechart.id("one")) } },
    )
    yield* engine.start(shelf.name, "one")
    yield* engine.start(writer.name, "one")
    yield* Deferred.await(working)
    // The step after the Activity asks the newest registration for the deadline.
    yield* place("second")
    yield* Deferred.succeed(finish, undefined)
    yield* engine.snapshot(writer.name, "one").pipe(
      Effect.repeat({
        until: ({ states }) => JSON.stringify(states).includes("true"),
        schedule: Schedule.spaced("20 millis"),
      }),
    )
    expect(made).toEqual(["first None", "second None", "AwaitedOwnMailboxStart"])
  }).pipe(
    Effect.timeout("8 seconds"),
    Effect.provide(
      layerSingle({ clusterPrefix: "registration_context_step_c" }).pipe(
        Layer.provideMerge(database({ prefix: "registration_context_step" })),
      ),
    ),
  ),
)

it.live("handlers that wait for their own machine while they are made are refused, each time", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const refused: string[] = []
    const setup = engine.start(peer.name, "one").pipe(
      Effect.timeout("2 seconds"),
      Effect.flip,
      Effect.map((error) => {
        refused.push("operation" in error ? error.operation : error._tag)
        return {}
      }),
    )
    for (let i = 0; i < 2; i++) {
      // The types take no handlers for this chart. The engine makes them all the same.
      yield* peer.register(setup as unknown as undefined)
      yield* engine.start(peer.name, "one")
    }
    expect(refused).toEqual(["AwaitedOwnMailboxStart", "AwaitedOwnMailboxStart"])
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.provide(
      layerSingle({ clusterPrefix: "registration_context_own_c" }).pipe(
        Layer.provideMerge(database({ prefix: "registration_context_own" })),
      ),
    ),
  ),
)
