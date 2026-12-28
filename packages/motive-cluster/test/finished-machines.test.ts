import { expect, it } from "@effect/vitest"
import { Clock, Deferred, Duration, Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { Entity, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { SqlError } from "effect/sql"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { failure, Purge, type Database, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"

const Note = Schema.TaggedStruct("Note", {})
const Close = Schema.TaggedStruct("Close", {})
const Work = Activity.make("Work", { success: Schema.Void })
const rules = Rules.of<typeof Job>()
class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Open, Closed])
}
class Open extends State.Atomic<Open>()("Open", {
  done: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done).update(Open, ({ target }) => ({ done: target.done + 1 })),
    on(Note),
    on(Close, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}
const job = Statechart.make(Job, { accepts: [Note, Close] })

const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const Write = Activity.make("Write", { input: Schema.Struct({ pen: Pen.Input }), success: Schema.Void })
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })),
    on(Write.Done),
    on(Write.Error),
  ])
}
const clerk = Statechart.make(Clerk)
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Busy, Tidy])
  static rules = deskRules(this, ({ provide }) => [provide(Pen)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ spawn, on }) => [spawn(clerk), on(Close, Tidy)])
}
class Tidy extends State.Done<Tidy>()("Tidy") {}
const desk = Statechart.make(Desk, { accepts: [Close] })

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.consumeOnSuccess,
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
const archiveRules = Rules.of<typeof Archive>()
class Archive extends State.Compound<Archive>()("Archive") {
  static states = States.make(() => [Filing, Filed])
  static rules = archiveRules(this, ({ provide }) => [provide(File)])
}
class Filing extends State.Atomic<Filing>()("Filing") {
  static rules = archiveRules(this, ({ invoke, on }) => [
    invoke(Save),
    on(Save.Done, Filed),
    on(Save.Error),
  ])
}
class Filed extends State.Done<Filed>()("Filed") {}
const archive = Statechart.make(Archive)

const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String })
const Print = Activity.make("Print", { success: Schema.Struct({ key: Page.Output }) })
const Shelf = Page.slot("Shelf")
const printerRules = Rules.of<typeof Printer>()
class Printer extends State.Compound<Printer>()("Printer") {
  static states = States.make(() => [Printing, Printed])
  static rules = printerRules(this, ({ provide }) => [provide(Page)])
}
class Printing extends State.Atomic<Printing>()("Printing") {
  static rules = printerRules(this, ({ invoke, on }) => [
    invoke(Print),
    on(Print.Done, Printed),
    on(Print.Error),
  ])
}
class Printed extends State.Done<Printed>()("Printed") {}
const printer = Statechart.make(Printer)
const libraryRules = Rules.of<typeof Library>()
class Library extends State.Compound<Library>()("Library") {
  static states = States.make(() => [Lending, Shut])
  static rules = libraryRules(this, ({ provide }) => [provide(Page)])
}
class Lending extends State.Atomic<Lending>()("Lending") {
  static rules = libraryRules(this, ({ on }) => [on(Close, Shut)])
}
class Shut extends State.Done<Shut>()("Shut") {}
const library = Statechart.make(Library, { accepts: [Close] })
const authorRules = Rules.of<typeof Author>()
class Author extends State.Compound<Author>()("Author") {
  static states = States.make(() => [Writing, Written])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = authorRules(this, ({ invoke, on }) => [
    invoke(Print).using(Shelf),
    on(Print.Done, Written),
    on(Print.Error),
  ])
}
class Written extends State.Done<Written>()("Written") {}
const author = Statechart.make(Author)

/** The real clock moved forward by `ahead`. Effect looks for idle machines
 * every 30 seconds, so shorten that wait and leave every real timeout alone. */
function movable() {
  const real = Clock.Clock.defaultValue()
  const time = { ahead: 0 }
  const now = () => real.currentTimeMillisUnsafe() + time.ahead
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: now,
    currentTimeMillis: Effect.sync(now),
    currentTimeNanosUnsafe: () => BigInt(now()) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(now()) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: real.monotonicTimeNanos,
    sleep: (duration) =>
      real.sleep(Duration.toMillis(duration) === 30_000 ? Duration.millis(50) : duration),
  }
  return { clock, time }
}
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
const seconds = (n: number) => n * 1000
/** A server, and what a test asks of it. */
const setup = (time: { ahead: number }) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* driverStorage
    const loaded = (yield* Sharding.Sharding).activeEntityCount
    const log: string[] = []
    const { sql, prefix } = store.db
    /** Wait until every message is handled. One that arrives after the clock
     * has moved would start the two minutes again. */
    const quiet = Effect.andThen(
      until(
        sql`SELECT 1 AS n FROM ${sql(prefix + "_c_messages")} WHERE processed=false AND deliver_at IS NULL`,
        (rows) => rows.length === 0,
      ),
      Effect.sleep("50 millis"),
    )
    return {
      engine,
      store,
      loaded,
      log,
      quiet,
      /** Let this much time pass, and wait until so many machines are loaded. */
      pass: (millis: number, left: number) =>
        Effect.andThen(
          Effect.sync(() => {
            time.ahead += millis
          }),
          until(loaded, (n) => n === left),
        ),
      jobs: (
        work: (id: string) => Effect.Effect<void> = () => Effect.void,
        close: (id: string) => Effect.Effect<void> = () => Effect.void,
      ) =>
        job.register(
          Effect.gen(function* () {
            const { instanceId: id } = yield* Statechart.CurrentInstance
            yield* Effect.acquireRelease(
              Effect.sync(() => log.push("open " + id)),
              () =>
                Effect.andThen(
                  Effect.sync(() => log.push("close " + id)),
                  close(id),
                ),
            )
            return { activities: { Work: () => work(id) } }
          }),
        ),
      finish: (id: string) =>
        Effect.andThen(
          engine.start(job.name, id),
          engine.send(job.name, id, Close.make({}), { messageId: "close" }),
        ),
      open: (id: string) =>
        Effect.map(engine.snapshot(job.name, id), (frame) => Option.getOrThrow(frame.at(Open)).done),
    }
  })
type Server = Effect.Success<ReturnType<typeof setup>>
const run = <A, E>(
  prefix: string,
  body: (server: Server) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof host>>>,
  options?: Options,
) =>
  Effect.suspend(() => {
    const { clock, time } = movable()
    return Effect.flatMap(setup(time), body).pipe(
      Effect.provide(host("idle_" + prefix, options)),
      Effect.provideService(Clock.Clock, clock),
    )
  })
const host = (prefix: string, options: Options = {}) =>
  layerSingle({ clusterPrefix: prefix + "_c", ...options }).pipe(Layer.provideMerge(database({ prefix })))

it.live(
  "a finished machine leaves memory after two minutes and still answers",
  () =>
    run("leave", ({ engine, loaded, log, quiet, pass, jobs, finish }) =>
      Effect.gen(function* () {
        yield* jobs()
        yield* engine.start(job.name, "open")
        for (const id of ["a", "b", "c"]) yield* finish(id)
        yield* quiet
        yield* pass(seconds(100), 4)
        yield* Effect.sleep("300 millis")
        expect(yield* loaded).toBe(4)
        yield* pass(seconds(30), 1)
        expect(log.slice(4).sort()).toEqual(["close a", "close b", "close c"])
        expect((yield* engine.start(job.name, "a")).outcome).toBe("AlreadyStarted")
        // The receipt of the first send, and a refusal of a new one.
        expect((yield* engine.send(job.name, "a", Close.make({}), { messageId: "close" })).outcome).toBe(
          "Handled",
        )
        expect(yield* Effect.flip(engine.send(job.name, "a", Note.make({})))).toMatchObject({
          _tag: "InstanceEnded",
        })
        expect(yield* loaded).toBe(2)
        yield* quiet
        yield* pass(seconds(130), 1)
        // The open machine never left.
        yield* pass(seconds(86_400), 1)
        expect((yield* engine.send(job.name, "open", Note.make({}))).outcome).toBe("Handled")
        expect(log.filter((line) => line.endsWith("open"))).toEqual(["open open"])
      }),
    ),
  30000,
)

it.live(
  "work and its cleanup keep a machine in memory until they end",
  () =>
    run("work", ({ engine, loaded, log, quiet, pass, jobs, open }) =>
      Effect.gen(function* () {
        const finish = yield* Deferred.make<void>()
        const clean = yield* Deferred.make<void>()
        yield* jobs((id) =>
          Effect.gen(function* () {
            log.push("work " + id)
            if (id === "slow") yield* Deferred.await(finish)
            if (id === "closed") return yield* Effect.never
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.andThen(
                Deferred.await(clean),
                Effect.sync(() => log.push("clean " + id)),
              ),
            ),
          ),
        )
        yield* engine.start(job.name, "slow")
        yield* engine.start(job.name, "closed")
        yield* until(
          Effect.sync(() => log.length),
          (n) => n === 4,
        )
        yield* engine.send(job.name, "closed", Close.make({}))
        yield* quiet
        yield* pass(seconds(600), 2)
        yield* Effect.sleep("300 millis")
        expect(yield* loaded).toBe(2)
        expect(log).toHaveLength(4)
        yield* Deferred.succeed(finish, undefined)
        yield* until(open("slow"), (n) => n === 1)
        yield* Deferred.succeed(clean, undefined)
        yield* until(
          Effect.sync(() => log.includes("clean closed")),
          (yes) => yes,
        )
        yield* quiet
        yield* pass(seconds(130), 1)
        expect(log.slice(4)).toEqual(["clean closed", "close closed"])
      }),
    ),
  30000,
)

it.live(
  "a child gives back a Resource through its parent after the parent has left memory",
  () =>
    run("child", ({ engine, store, loaded, log, quiet, pass }) => {
      const release = Deferred.makeUnsafe<void>()
      return Effect.gen(function* () {
        const writing = yield* Deferred.make<void>()
        yield* clerk.register({
          activities: { Write: () => Effect.andThen(Deferred.succeed(writing, undefined), Effect.never) },
        })
        yield* desk.register().pipe(
          Effect.provide(
            Pen.toLayer(
              Effect.gen(function* () {
                yield* Effect.acquireRelease(
                  Effect.sync(() => log.push("open")),
                  () => Effect.sync(() => log.push("close")),
                )
                return Pen.of({
                  acquire: () => Effect.succeed("pen"),
                  release: () =>
                    Effect.andThen(
                      Deferred.await(release),
                      Effect.sync(() => log.push("release")),
                    ),
                  releaseGrant: () => Effect.sync(() => log.push("releaseGrant")),
                })
              }),
            ),
          ),
        )
        yield* engine.start(desk.name, "one")
        yield* Deferred.await(writing)
        expect(yield* loaded).toBe(2)
        const { db } = store
        const duties = db.sql<{ kind: string }>`SELECT kind FROM ${db.table("duties")}`
        yield* engine.send(desk.name, "one", Close.make({}))
        // The parent's Stop must have reached the child before we age the parent.
        yield* until(duties, (rows) => rows.length === 1 && rows[0]!.kind === "Release")
        yield* quiet
        yield* pass(seconds(600), 1)
        expect(log).toEqual(["open"])
        yield* Deferred.succeed(release, undefined)
        // The hook logs before its acknowledgement enters the mailbox. A late
        // acknowledgement would restart the idle clock after the time jump.
        yield* until(duties, (rows) => rows.length === 0)
        expect(log).toEqual(["open", "release", "releaseGrant"])
        yield* quiet
        yield* pass(seconds(130), 0)
        expect(log).toEqual(["open", "release", "releaseGrant", "close"])
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  30000,
)

const pens = Pen.toLayer(
  Pen.of({
    acquire: () => Effect.succeed("pen"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
for (const when of ["at once", "after it has left memory"])
  it.live(
    "a purged ID can be used again " + when,
    () =>
      run(
        "purge_" + when.length,
        ({ engine, store, loaded, quiet, pass, jobs, finish }) =>
          Effect.gen(function* () {
            let writing = 0
            yield* jobs()
            yield* clerk.register({
              activities: {
                Write: () =>
                  Effect.andThen(
                    Effect.sync(() => ++writing),
                    Effect.never,
                  ),
              },
            })
            yield* desk.register().pipe(Effect.provide(pens))
            const { db } = store
            const purge = (chartName: string) => Purge.purgeEndedTree(db, { chartName, instanceId: "a" })
            for (const round of [1, 2, 3]) {
              expect((yield* engine.start(job.name, "a")).outcome).toBe("Started")
              expect((yield* engine.send(job.name, "a", Note.make({}))).outcome).toBe("Handled")
              yield* finish("a")
              expect((yield* engine.start(desk.name, "a")).outcome).toBe("Started")
              yield* until(
                Effect.sync(() => writing),
                (n) => n === round,
              )
              yield* engine.send(desk.name, "a", Close.make({}))
              yield* until(db.sql`SELECT 1 AS n FROM ${db.table("duties")}`, (rows) => rows.length === 0)
              yield* quiet
              // Each start has a child of its own. The purged ones leave memory later.
              expect(yield* loaded).toBe(when === "at once" ? 2 + round : 3)
              if (when !== "at once") yield* pass(seconds(130), 0)
              expect(yield* purge(job.name)).toMatchObject({ purgedInstances: 1 })
              expect(yield* purge(desk.name)).toMatchObject({ purgedInstances: 2 })
            }
          }),
        { runnerStorage: "sql" },
      ),
    30000,
  )

it.live(
  "a machine that published an Output can be purged and can publish again",
  () =>
    run("publish", ({ engine, store, log, quiet }) =>
      Effect.gen(function* () {
        const { db } = store
        const pages = Page.toLayer(
          Page.of({
            prepare: () => Effect.succeed("page"),
            abandon: () => Effect.void,
            settle: ({ _tag }) => Effect.sync(() => log.push(_tag)),
          }),
        )
        const print = { Print: () => Effect.succeed({ key: "text" }) }
        const shelf = library.resource(Page)
        const central = Statechart.id("central")
        yield* printer.register({ activities: print }).pipe(Effect.provide(pages))
        yield* library
          .register(undefined, { access: [shelf.authorize({ output: () => true })] })
          .pipe(Effect.provide(pages))
        yield* author.register({ activities: print }, { slots: { Shelf: shelf.instance(central) } })
        yield* engine.start(library.name, central)
        const purge = (chartName: string, instanceId: string) =>
          Purge.purgeEndedTree(db, { chartName, instanceId })
        const rows = Effect.map(
          db.sql`SELECT 1 AS n FROM ${db.table("preparations")} WHERE disposition='Committed'`,
          (found) => found.length,
        )
        const publish = (name: string, id: string) =>
          Effect.gen(function* () {
            yield* engine.start(name, id)
            yield* engine.awaitTerminal(name, id).pipe(Effect.timeout("5 seconds"))
            yield* until(db.sql`SELECT 1 AS n FROM ${db.table("duties")}`, (left) => left.length === 0)
            yield* quiet
          })
        for (const _ of [1, 2])
          for (const name of [printer.name, author.name]) {
            yield* publish(name, "a")
            expect(yield* rows).toBe(1)
            expect(yield* purge(name, "a")).toMatchObject({ purgedInstances: 1 })
            expect(yield* rows).toBe(0)
          }
        // The provider goes while its publisher stays.
        yield* publish(author.name, "b")
        yield* engine.send(library.name, central, Close.make({}))
        yield* quiet
        expect(yield* purge(library.name, central)).toMatchObject({ purgedInstances: 1 })
        expect(yield* rows).toBe(0)
        expect(yield* purge(author.name, "b")).toMatchObject({ purgedInstances: 1 })
        expect(log).toEqual(Array.from({ length: 5 }, () => "Publish"))
      }),
    ),
  30000,
)

it.live(
  "a purged ID does not wait for a fence that a purge cannot reach",
  () => {
    const known = new Map<string, { readonly epoch: number; readonly startId: string }>()
    return run(
      "fence",
      ({ engine, store, quiet, pass, jobs, finish }) =>
        Effect.gen(function* () {
          yield* jobs()
          yield* finish("a")
          for (let loads = 1; loads < 6; loads++) {
            yield* quiet
            yield* pass(seconds(130), 0)
            yield* engine.start(job.name, "a")
          }
          yield* quiet
          yield* pass(seconds(130), 0)
          const old = known.get("a")!
          yield* Purge.purgeEndedTree(store.db, { chartName: job.name, instanceId: "a" })
          const start = engine.start(job.name, "a").pipe(Effect.timeout("2 seconds"))
          expect((yield* start).outcome).toBe("Started")
          expect(known.get("a")!.epoch).toBeGreaterThan(old.epoch)
          expect(known.get("a")!.startId).not.toBe(old.startId)
        }),
      {
        fence: {
          install: (grant) => {
            const last = known.get(grant.instanceId)
            if (last && grant.epoch < last.epoch) return failure(grant, "StaleProviderEpoch", last.epoch)
            return Effect.sync(() => known.set(grant.instanceId, grant))
          },
        },
      },
    )
  },
  30000,
)

it.live(
  "a purged ID has to wait for the cleanup of the old machine",
  () =>
    run(
      "cleanup",
      ({ engine, store, quiet, jobs }) =>
        Effect.gen(function* () {
          const started = yield* Deferred.make<void>()
          const clean = yield* Deferred.make<void>()
          yield* jobs(() =>
            Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
              Effect.onInterrupt(() => Deferred.await(clean)),
            ),
          )
          yield* engine.start(job.name, "a")
          yield* Deferred.await(started)
          yield* engine.send(job.name, "a", Close.make({}))
          yield* quiet
          yield* Purge.purgeEndedTree(store.db, { chartName: job.name, instanceId: "a" })
          const start = engine.start(job.name, "a")
          expect(yield* Effect.flip(start)).toMatchObject({ operation: "StaleEpochOrSequence" })
          yield* Deferred.succeed(clean, undefined)
          yield* until(Effect.option(start), Option.isSome)
        }),
      { runnerStorage: "sql" },
    ),
  30000,
)

it.live(
  "a key kept by a finished machine still expires after the machine has left memory",
  () =>
    run("expiry", ({ engine, store, log, quiet, pass }) =>
      Effect.gen(function* () {
        yield* archive
          .register({
            activities: { Save: () => Effect.succeed({ key: "text" }) },
            timers: { Ttl: () => "10 minutes" },
          })
          .pipe(
            Effect.provide(
              File.toLayer(
                File.of({
                  acquire: () => Effect.succeed("text"),
                  release: () => Effect.void,
                  releaseGrant: () => Effect.void,
                  prepare: () => Effect.succeed("same"),
                  abandon: () => Effect.void,
                  settle: ({ _tag }) => Effect.sync(() => log.push(_tag)),
                }),
              ),
            ),
          )
        yield* engine.start(archive.name, "one")
        yield* engine.awaitTerminal(archive.name, "one")
        const jobs = store.duties.list({ chartName: archive.name, instanceId: "one" })
        yield* until(jobs, (rows) => rows.length === 1)
        yield* quiet
        yield* pass(seconds(300), 0)
        expect(log).toEqual(["Publish"])
        yield* pass(seconds(301), 1)
        yield* until(jobs, (rows) => rows.length === 0)
        expect(log).toEqual(["Publish", "Expire"])
        yield* quiet
        yield* pass(seconds(130), 0)
      }),
    ),
  30000,
)

it.live(
  "a message that arrives while a finished machine is leaving gets its answer",
  () =>
    run("leaving", ({ engine, log, quiet, pass, jobs, finish }) =>
      Effect.gen(function* () {
        const leave = yield* Deferred.make<void>()
        let first = true
        yield* jobs(undefined, () => {
          if (!first) return Effect.void
          first = false
          return Deferred.await(leave)
        })
        yield* finish("a")
        yield* quiet
        yield* Effect.forkChild(pass(seconds(130), 0))
        yield* until(
          Effect.sync(() => log.includes("close a")),
          (yes) => yes,
        )
        const start = (id: string) => engine.start(job.name, id).pipe(Effect.timeout("5 seconds"))
        expect((yield* start("a")).outcome).toBe("AlreadyStarted")
        expect((yield* start("b")).outcome).toBe("Started")
        yield* engine.send(job.name, "a", Note.make({}), { discard: true })
        yield* Deferred.succeed(leave, undefined)
        expect((yield* engine.send(job.name, "a", Close.make({}), { messageId: "close" })).outcome).toBe(
          "Handled",
        )
        yield* quiet
        yield* pass(seconds(130), 1)
        expect(log.filter((line) => line.endsWith(" a"))).toEqual([
          "open a",
          "close a",
          "open a",
          "close a",
        ])
      }),
    ),
  30000,
)

/** Lose the connection of every transaction that a machine begins. */
const outage = (db: Database) => {
  const client: { -readonly [K in keyof typeof db.sql]: (typeof db.sql)[K] } = db.sql
  const { withTransaction } = client
  const gone = new SqlError.SqlError({
    reason: new SqlError.ConnectionError({ cause: new Error("gone"), message: "gone", operation: "test" }),
  })
  client.withTransaction = (body) =>
    Effect.flatMap(Effect.serviceOption(Entity.CurrentAddress), (address) =>
      Option.isSome(address) ? Effect.fail(gone) : withTransaction(body),
    )
  return Effect.sync(() => {
    client.withTransaction = withTransaction
  })
}
it.live(
  "a finished machine can leave memory while the database is away and answer once it is back",
  () =>
    run("outage", ({ engine, store, log, quiet, pass, jobs, finish, open }) =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<void>()
        yield* jobs((id) => (id === "slow" ? Deferred.await(done) : Effect.void))
        yield* engine.start(job.name, "slow")
        yield* finish("a")
        yield* quiet
        const heal = outage(store.db)
        yield* pass(seconds(130), 1)
        expect(log).toContain("close a")
        const answer = yield* Effect.forkChild(engine.start(job.name, "a"), { startImmediately: true })
        yield* Effect.sleep("300 millis")
        expect(answer.pollUnsafe()).toBeUndefined()
        yield* heal
        expect((yield* Fiber.join(answer).pipe(Effect.timeout("10 seconds"))).outcome).toBe(
          "AlreadyStarted",
        )
        yield* Deferred.succeed(done, undefined)
        yield* until(open("slow"), (n) => n === 1)
        yield* quiet
        yield* pass(seconds(130), 1)
      }),
    ),
  30000,
)

it.live(
  "at a limit that the application sets, new machines start once finished ones have left",
  () =>
    run(
      "limit",
      ({ engine, quiet, pass, jobs, finish }) =>
        Effect.gen(function* () {
          yield* jobs()
          for (const id of ["a", "b"]) yield* finish(id)
          yield* quiet
          const start = yield* Effect.forkChild(engine.start(job.name, "c"), { startImmediately: true })
          yield* Effect.sleep("300 millis")
          expect(start.pollUnsafe()).toBeUndefined()
          yield* pass(seconds(130), 1)
          expect((yield* Fiber.join(start).pipe(Effect.timeout("10 seconds"))).outcome).toBe("Started")
        }),
      { shardingConfig: { maxResidentEntities: 2 } },
    ),
  30000,
)

it.live(
  "a server can hold more than 10,000 machines",
  () =>
    run("many", ({ engine, loaded, jobs }) =>
      Effect.gen(function* () {
        // Every entity counts against Effect's limit, and these cost no writes.
        const Touch = Rpc.make("Touch")
        const filler = Entity.make("Filler", [Touch])
        yield* (yield* Sharding.Sharding).registerEntity(
          filler,
          Effect.succeed(filler.of({ Touch: () => Effect.void })),
          { maxIdleTime: Duration.infinity },
        )
        const client = yield* filler.client
        yield* Effect.forEach(
          Array.from({ length: 10_000 }, (_, i) => String(i)),
          (id) => client(id).Touch(),
          { concurrency: 64, discard: true },
        )
        expect(yield* loaded).toBe(10_000)
        yield* jobs()
        expect((yield* engine.start(job.name, "a").pipe(Effect.timeout("10 seconds"))).outcome).toBe(
          "Started",
        )
      }).pipe(Effect.scoped),
    ),
  30000,
)
