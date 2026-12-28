// What the worker's log says while a machine is upgraded: nothing if all is well, and else the true reason.
import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  SchemaGetter,
} from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { withOriginal } from "@radiantops/motive/internal"
import { boom, journal, only } from "../../motive/test/author-errors.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { BrowserMigration, IndexedDbStorage, type Target } from "../src/index.js"
import { BrowserMigrationParticipant, IndexedDbStorageService } from "../src/internal.js"

/** Whether this release reads the second note. */
let readable = true
const Note = Schema.TaggedStruct("Note", {
  n: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int, {
      decode: SchemaGetter.transform((n: number) => (n === 2 && !readable ? boom("codec-secret") : n)),
      encode: SchemaGetter.transform((n: number) => n),
    }),
  ),
})
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const Write = Activity.make("Write", {
  input: Schema.Struct({ pen: Pen.Input }),
  success: Schema.Void,
})
/** What the app does each time it reads the notes of a saved diary. */
let reading: Effect.Effect<void> = Effect.void
const notes = Schema.Array(Schema.Int).pipe(
  Schema.decodeTo(Schema.Array(Schema.Int), {
    decode: SchemaGetter.transformEffect((saved: readonly number[]) =>
      Effect.as(
        Effect.suspend(() => reading),
        saved,
      ),
    ),
    encode: SchemaGetter.transform((saved: readonly number[]) => saved),
  }),
  Schema.withConstructorDefault(Effect.succeed([])),
)
const rules = Rules.of<typeof Diary>()
class Diary extends State.Compound<Diary>()("Diary", { notes }) {
  static states = States.make(() => [Open, Closed])
  static rules = rules(this, ({ on, provide }) => [
    provide(Pen),
    on(Note).update(Diary, ({ event, target }) => ({ notes: [...target.notes, event.n] })),
  ])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })),
    on(Write.Done, Closed),
    on(Write.Error),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const diary = Statechart.make(Diary, { accepts: [Note] })
const who = { chartName: diary.name, instanceId: "one" }

/** The diary stays open and its Activity goes on, or both end. */
const upgrade = (next: "goes on" | "ends", first: Effect.Effect<void> = Effect.void) =>
  Migration.make({
    from: diary,
    to: diary,
    migrationId: "upgrade",
    rejection: Schema.Never,
    migrate: (source) =>
      Effect.andThen(
        first,
        Effect.suspend(() => {
          const write = Option.getOrThrow(source.activity(Write))
          return diary.restore({
            _tag: "Running",
            configuration: [new Diary(), next === "ends" ? new Closed() : new Open()],
            dispositions: [
              Migration.retain(Option.getOrThrow(source.resourceProvider(Pen)), Pen),
              next === "goes on" ? Migration.retain(write, Write) : Migration.cancel(write),
              ...source.resourceGrants.map(({ grant }) =>
                Migration.retain(Option.getOrThrow(source.resourceGrant(Pen, grant)), Pen),
              ),
            ],
          })
        }),
      ),
  })
const migrate = (declaration: ReturnType<typeof upgrade>, instanceId = who.instanceId) =>
  BrowserMigration.migrate({ declaration, instanceId })

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("5 seconds"),
  )

type Worker = Engine.StatechartEngine | BrowserMigrationParticipant
/** Run a test with a worker and one diary, whose Activity has begun. `writing` is what
 * it then does. The log also has what the calls of the test write. */
const worker = <E>(
  writing: (engine: Engine.StatechartEngine["Service"]) => Effect.Effect<void>,
  test: (_: {
    readonly engine: Engine.StatechartEngine["Service"]
    readonly log: ReturnType<typeof journal>
    /** Ends once the Activity's result is saved. */
    readonly closed: Effect.Effect<void>
  }) => Effect.Effect<void, E, Worker>,
  change: (
    store: DatabaseService,
    log: ReturnType<typeof journal>,
  ) => Partial<DatabaseService> = () => ({}),
) =>
  Effect.suspend(() => {
    readable = true
    reading = Effect.void
    const log = journal()
    const runtime = Layer.effectContext(
      Effect.gen(function* () {
        const store = yield* IndexedDbStorageService
        const { driver, migration } = yield* makeBrowserRuntime({ ...store, ...change(store, log) })
        return Context.make(Engine.StatechartEngine, driver).pipe(
          Context.add(BrowserMigrationParticipant, migration),
        )
      }),
    )
    const pens = Pen.toLayer(
      Pen.of({
        acquire: ({ key }) => Effect.succeed(key),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      }),
    )
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const begun = yield* Deferred.make<void>()
      yield* diary.register({
        activities: { Write: () => Effect.andThen(Deferred.succeed(begun, undefined), writing(engine)) },
      })
      yield* engine.start(who.chartName, who.instanceId)
      yield* Deferred.await(begun)
      const closed = until(engine.snapshot(who.chartName, who.instanceId), ({ states }) =>
        states.some((state) => state instanceof Closed),
      ).pipe(Effect.asVoid, Effect.orDie)
      yield* test({ engine, log, closed })
    }).pipe(
      Effect.provide(
        Layer.merge(runtime, pens).pipe(
          Layer.provideMerge(
            IndexedDbStorage.layer({ database: "log", namespace: "main", indexedDB: new IDBFactory() }),
          ),
          Layer.provideMerge(log.logger),
        ),
      ),
    )
  })

it.live("the log says once why an event waits that an upgrade has overtaken", () =>
  Effect.gen(function* () {
    const applying = yield* Deferred.make<void>()
    const upgraded = yield* Deferred.make<void>()
    let tries = 0
    yield* worker(
      (engine) =>
        Effect.onInterrupt(Effect.never, () =>
          Effect.ignore(engine.send(who.chartName, who.instanceId, Note.make({ n: 2 }), { discard: true })),
        ),
      ({ engine, log }) =>
        Effect.gen(function* () {
          yield* migrate(upgrade("ends"))
          const next = engine.send(who.chartName, who.instanceId, Note.make({ n: 3 }))
          // The first try met the upgrade, and each later one cannot read the event.
          const refused = yield* until(Effect.flip(next), ({ _tag }) => _tag === "CheckpointIncompatible")
          expect(refused).toMatchObject({ artifact: "Event" })
          tries = 0
          yield* until(
            Effect.sync(() => tries),
            (n) => n > 2,
          )
          expect(log.entries).toMatchObject([
            {
              level: "WARN",
              message: "Cannot read an accepted event. It stays saved and waits for a release that can.",
              cause: expect.stringContaining("codec-secret"),
              annotations: who,
            },
          ])
        }),
      ({ migration, commitStep, acceptedEvents }) => ({
        migration: {
          ...migration!,
          commitMigration: (write) =>
            Deferred.await(applying).pipe(
              Effect.andThen(migration!.commitMigration(write)),
              Effect.tap(() => {
                readable = false
                return Deferred.succeed(upgraded, undefined)
              }),
            ),
        },
        // The worker has begun to apply the event when the upgrade is saved.
        commitStep: (input) =>
          input.consumeEvent === undefined
            ? commitStep(input)
            : Deferred.succeed(applying, undefined).pipe(
                Effect.andThen(Deferred.await(upgraded)),
                Effect.andThen(commitStep(input)),
              ),
        acceptedEvents: (...args) => {
          tries++
          return acceptedEvents(...args)
        },
      }),
    )
  }),
)

it.effect("the log says once that an upgrade takes long, and which", () =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    yield* worker(
      () => Deferred.await(go),
      ({ engine, log, closed }) =>
        Effect.gen(function* () {
          // An upgrade that has ended is no longer watched.
          yield* engine.start(who.chartName, "two")
          yield* migrate(upgrade("goes on"), "two")
          yield* TestClock.adjust("1 minute")
          expect(log.entries).toEqual([])
          const reserved = yield* Deferred.make<void>()
          const end = yield* Deferred.make<void>()
          const first = Effect.andThen(Deferred.succeed(reserved, undefined), Deferred.await(end))
          const upgrading = yield* Effect.forkChild(migrate(upgrade("goes on", first)))
          yield* Deferred.await(reserved)
          // The Activity is done, but its machine is reserved.
          yield* Deferred.succeed(go, undefined)
          yield* TestClock.adjust("29 seconds")
          expect(log.entries).toEqual([])
          yield* TestClock.adjust("1 hour")
          expect(log.entries).toMatchObject([
            {
              level: "WARN",
              message:
                "An upgrade is still running after 30 seconds. A machine takes no other step while it is reserved.",
              annotations: { ...who, migrationId: "upgrade", migrationEpoch: expect.any(String) },
            },
          ])
          yield* Deferred.succeed(end, undefined)
          yield* Fiber.join(upgrading)
          const pass = Effect.andThen(
            TestClock.adjust("100 millis"),
            TestClock.withLive(Effect.sleep("1 millis")),
          )
          yield* Effect.raceFirst(TestClock.withLive(closed), Effect.forever(pass))
          expect(log.entries).toHaveLength(1)
        }),
    )
  }),
)

it.live("work that has to wait for an upgrade is not logged", () =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    const refused = yield* Deferred.make<void>()
    yield* worker(
      () => Deferred.await(go),
      ({ log, closed }) =>
        Effect.gen(function* () {
          // The Activity ends while the machine is reserved.
          const first = Effect.andThen(Deferred.succeed(go, undefined), Deferred.await(refused))
          yield* migrate(upgrade("goes on", first))
          yield* closed
          expect(log.entries).toEqual([])
        }),
      ({ commitStep }) => ({
        commitStep: (input) =>
          Effect.tapError(commitStep(input), ({ operation }) =>
            operation === "MigrationFenceActive" ? Deferred.succeed(refused, undefined) : Effect.void,
          ),
      }),
    )
  }),
)

it.live("work that other writes always overtake is logged from the second time, once", () =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    const before: number[] = []
    yield* worker(
      () => Deferred.await(go),
      ({ log, closed }) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(go, undefined)
          yield* closed
          // One conflict is normal, because an upgrade can be saved during a step.
          expect(before).toEqual([0, 0, 1, 1, 1])
          expect(log.entries).toMatchObject([
            {
              level: "WARN",
              message: [
                "Other writes keep changing this machine first, so this work is tried again.",
                "StaleEpochOrSequence",
              ],
              annotations: { ...who, activity: "Write" },
            },
          ])
        }),
      ({ commitStep }, log) => ({
        commitStep: (input) =>
          Effect.suspend(() => {
            if (input.consumeDuty === undefined) return commitStep(input)
            before.push(log.entries.length)
            if (before.length === 5) return commitStep(input)
            const operation = "StaleEpochOrSequence"
            return Effect.fail(
              new Engine.StorageError({ ...who, operation, phase: "BeforeCommit", evidence: [] }),
            )
          }),
      }),
    )
  }),
)

const fails = ({ chartName, instanceId }: Target, operation: string, original = "disk-secret") =>
  Effect.fail(
    withOriginal(
      new Engine.StorageError({
        chartName,
        instanceId,
        operation,
        phase: operation === "commitStep" ? "BeforeCommit" : "Read",
        evidence: [],
      }),
      Cause.fail(new Error(original)),
    ),
  )
/** An upgrade that is saved in the middle of something else. */
const crossing = Effect.gen(function* () {
  const saving = yield* Deferred.make<void>()
  const begun = yield* Deferred.make<void>()
  const saved = yield* Deferred.make<void>()
  return {
    /** The upgrade is about to be saved, and waits for `during`. */
    saving: Deferred.await(saving),
    during: Effect.andThen(Deferred.succeed(begun, undefined), Deferred.await(saved)),
    store: ({ migration }: DatabaseService) => ({
      ...migration!,
      commitMigration: (write: Parameters<NonNullable<typeof migration>["commitMigration"]>[0]) =>
        Deferred.succeed(saving, undefined).pipe(
          Effect.andThen(Deferred.await(begun)),
          Effect.andThen(migration!.commitMigration(write)),
          Effect.tap(() => Deferred.succeed(saved, undefined)),
        ),
    }),
  }
})

for (const [title, offline] of [
  ["a read that an upgrade overtakes reads the machine again, and the app sees only that", false],
  ["a read fails with the error of the database if it cannot find out about an upgrade", true],
] as const)
  it.live(title, () =>
    Effect.gen(function* () {
      const cross = yield* crossing
      let overtaken = false
      let seen = 0
      yield* worker(
        () => Effect.never,
        ({ engine, log }) =>
          Effect.gen(function* () {
            const upgrading = yield* Effect.forkChild(migrate(upgrade("ends")))
            yield* cross.saving
            reading = Effect.sync(() => {
              seen++
            })
            overtaken = true
            const read = engine.snapshot(who.chartName, who.instanceId)
            if (offline) {
              expect(yield* Effect.flip(read)).toMatchObject({
                _tag: "StorageError",
                operation: "headSequence",
              })
              expect(log.entries).toMatchObject([{ cause: expect.stringContaining("disk-secret") }])
            } else {
              expect((yield* read).seq).toBe(2)
              expect(seen).toBe(1)
              expect(log.entries).toEqual([])
            }
            yield* Fiber.join(upgrading)
          }),
        (store) => ({
          migration: cross.store(store),
          headSequence: (owner) => {
            if (!offline || !overtaken) return store.headSequence(owner)
            overtaken = false
            return fails(owner, "headSequence")
          },
          // The read has the machine already, and gets its pool after the upgrade.
          providerLedgers: (owner) =>
            overtaken
              ? Effect.andThen(cross.during, store.providerLedgers(owner))
              : store.providerLedgers(owner),
        }),
      )
    }),
  )

const Watch = Activity.make("Watch", { input: Schema.String, success: Schema.Never }).each("Watches")
class Tower extends State.Atomic<Tower>()("Tower") {
  static rules = Rules.of<typeof Tower>()(this, ({ invoke }) => [
    invoke(Watch, () => ({ day: "day", night: "night" })),
  ])
}
const tower = Statechart.make(Tower)
it.live("a read that an upgrade overtakes also reads a machine again that has only a family", () =>
  Effect.gen(function* () {
    const cross = yield* crossing
    let overtaken = false
    yield* worker(
      () => Effect.never,
      ({ engine, log }) =>
        Effect.gen(function* () {
          yield* tower.register({ activities: { Watch: () => Effect.never } })
          yield* engine.start(tower.name, "one")
          const declaration = Migration.make({
            from: tower,
            to: tower,
            migrationId: "dismiss",
            rejection: Schema.Never,
            migrate: (source) =>
              tower.restore({
                _tag: "Running",
                configuration: [new Tower()],
                dispositions: ["day", "night"].map((key) =>
                  Migration.cancel(Option.getOrThrow(source.activity(Watch, key))),
                ),
              }),
          })
          const upgrading = yield* Effect.forkChild(
            BrowserMigration.migrate({ declaration, instanceId: "one" }),
          )
          yield* cross.saving
          overtaken = true
          const { seq, activities } = yield* engine.snapshot(tower.name, "one")
          expect([seq, ...activities.map(({ status }) => status)]).toEqual([2, "Settled", "Settled"])
          yield* Fiber.join(upgrading)
          expect(log.entries).toEqual([])
        }),
      (store) => ({
        migration: cross.store(store),
        members: (owner) =>
          overtaken && owner.chartName === tower.name
            ? Effect.andThen(cross.during, store.members(owner))
            : store.members(owner),
      }),
    )
  }),
)

it.live("an error of the app is not taken for an upgrade that is saved at the same time", () =>
  Effect.gen(function* () {
    const cross = yield* crossing
    yield* worker(
      () => Effect.never,
      ({ engine, log }) =>
        Effect.gen(function* () {
          const upgrading = yield* Effect.forkChild(migrate(upgrade("goes on")))
          yield* cross.saving
          // The app has all rows of the old machine. It fails once, when the upgrade is saved.
          reading = Effect.suspend(() => {
            reading = Effect.void
            return Effect.andThen(
              cross.during,
              Effect.sync(() => boom("codec-secret")),
            )
          })
          const refused = yield* Effect.flip(engine.snapshot(who.chartName, who.instanceId))
          expect(refused).toMatchObject({ _tag: "CheckpointIncompatible" })
          expect(yield* only(log, "codec-secret")).toMatchObject({ annotations: who })
          yield* Fiber.join(upgrading)
        }),
      (store) => ({ migration: cross.store(store) }),
    )
  }),
)

for (const [title, refusal] of [
  ["work whose machine is upgraded while the worker opens it is not logged", undefined],
  ["work is not logged if a store does not open a reserved machine", "MigrationFenceActive"],
  ["work is logged once if the database fails while the worker opens its machine", "headSequence"],
] as const)
  it.live(title, () =>
    Effect.gen(function* () {
      const listed = yield* Deferred.make<void>()
      const saving = yield* Deferred.make<void>()
      const opening = yield* Deferred.make<void>()
      const upgraded = yield* Deferred.make<void>()
      const worked = yield* Deferred.make<void>()
      let opened = false
      let refused = false
      yield* worker(
        () => Effect.never,
        ({ engine, log }) =>
          Effect.gen(function* () {
            yield* engine.start(who.chartName, "two")
            yield* Deferred.await(listed)
            yield* migrate(upgrade("ends"), "two")
            // The upgrade leaves the pen, which the worker still has to release.
            yield* Deferred.await(worked)
            expect(refused).toBe(refusal !== undefined)
            if (refusal === "headSequence")
              expect(log.entries).toMatchObject([
                {
                  level: "WARN",
                  message: "The database failed while the worker checked for pending work.",
                  cause: expect.stringContaining("disk-secret"),
                  annotations: { chartName: who.chartName, instanceId: "two" },
                },
              ])
            else expect(log.entries).toEqual([])
          }),
        ({ migration, liveInstancesWithDuties, headSequence, providerLedgers, claimDuties }) => ({
          // The worker finds the work of the new machine before the upgrade reserves it,
          // and opens the machine just before the upgrade is saved.
          liveInstancesWithDuties: (...args) =>
            Effect.tap(liveInstancesWithDuties(...args), (rows) =>
              rows.some(({ instanceId }) => instanceId === "two")
                ? Effect.andThen(Deferred.succeed(listed, undefined), Deferred.await(saving))
                : Effect.void,
            ),
          providerLedgers: (owner) =>
            Effect.flatMap(Deferred.isDone(saving), (late) =>
              late && owner.instanceId === "two"
                ? Deferred.succeed(opening, undefined).pipe(
                    Effect.andThen(Deferred.await(upgraded)),
                    Effect.andThen(providerLedgers(owner)),
                    Effect.tap(() =>
                      Effect.sync(() => {
                        opened = true
                      }),
                    ),
                  )
                : providerLedgers(owner),
            ),
          headSequence: (owner) => {
            if (!refusal || !opened || refused || owner.instanceId !== "two") return headSequence(owner)
            refused = true
            return fails(owner, refusal)
          },
          claimDuties: (grant, ...rest) =>
            Effect.tap(claimDuties(grant, ...rest), ({ length }) =>
              length && grant.instanceId === "two" ? Deferred.succeed(worked, undefined) : Effect.void,
            ),
          migration: {
            ...migration!,
            commitMigration: (write) =>
              Deferred.succeed(saving, undefined).pipe(
                Effect.andThen(Deferred.await(opening)),
                Effect.andThen(migration!.commitMigration(write)),
                Effect.tap(() => Deferred.succeed(upgraded, undefined)),
              ),
          },
        }),
      )
    }),
  )

it.live("a read that fails before the work does not hide why its result is not saved", () =>
  Effect.gen(function* () {
    const failures = new Set<string>()
    const once = (operation: string) => !failures.has(operation) && failures.add(operation)
    yield* worker(
      () => Effect.void,
      ({ engine, log }) =>
        Effect.gen(function* () {
          yield* engine.start(who.chartName, "two")
          yield* until(
            Effect.sync(() => failures.size),
            (count) => count === 2,
          )
          yield* until(engine.snapshot(who.chartName, "two"), ({ states }) =>
            states.some((state) => state instanceof Closed),
          )
          const annotations = { ...who, instanceId: "two", activity: "Write" }
          expect(log.entries).toMatchObject([
            {
              message: "The database failed while the worker checked for pending work.",
              cause: expect.stringContaining("disk-secret"),
              annotations,
            },
            {
              message: "The database failed, so this work is tried again.",
              cause: expect.stringContaining("full-secret"),
              annotations,
            },
          ])
        }),
      ({ headSequence, commitStep }) => ({
        headSequence: (owner) =>
          Effect.tap(headSequence(owner), (seq) =>
            owner.instanceId === "two" && seq === 1 && once("headSequence")
              ? fails(owner, "headSequence")
              : Effect.void,
          ),
        commitStep: (input) =>
          input.target.instanceId === "two" && input.consumeDuty && once("commitStep")
            ? fails(input.target, "commitStep", "full-secret")
            : commitStep(input),
      }),
    )
  }),
)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service
