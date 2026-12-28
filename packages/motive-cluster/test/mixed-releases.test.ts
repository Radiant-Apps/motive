import { expect, it } from "@effect/vitest"
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { EntityId, RunnerAddress, Sharding, type ShardingConfig } from "effect/cluster"
import { Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import {
  openFences,
  StatechartMigration as SM,
  StatechartStorage,
  type Target,
  driver as storageDriver,
} from "@radiantops/motive-storage/internal"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { recording } from "./recording.js"

const Finish = Schema.TaggedStruct("Finish", {})
const names = ["a", "b", "c"]
const reports = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const release = Schema.Literal("two").pipe(Schema.withConstructorDefault(Effect.succeed("two" as const)))
class OldHand extends State.Compound<OldHand>()("Hand") {
  static states = States.make(() => [OldBusy, OldRested])
}
class OldBusy extends State.Atomic<OldBusy>()("Busy") {
  static rules = Rules.of<typeof OldHand>()(this, ({ on }) => [on(Finish, OldRested)])
}
class OldRested extends State.Done<OldRested>()("Rested") {}
const oldHand = Statechart.make(OldHand, { accepts: [Finish] })
const OldHands = oldHand.each("Hands")
class OldCrew extends State.Atomic<OldCrew>()("Crew", { rested: reports }) {
  static rules = Rules.of<typeof OldCrew>()(this, ({ on, spawn }) => [
    spawn(OldHands, () => names),
    on(OldHands.MemberDone).update(OldCrew, ({ state, event }) => ({
      rested: [...state.rested, event.key],
    })),
  ])
}
const oldCrew = Statechart.make(OldCrew)
class NewHand extends State.Compound<NewHand>()("Hand") {
  static states = States.make(() => [NewBusy, NewRested])
}
class NewBusy extends State.Atomic<NewBusy>()("Busy", { release }) {
  static rules = Rules.of<typeof NewHand>()(this, ({ on }) => [on(Finish, NewRested)])
}
class NewRested extends State.Done<NewRested>()("Rested") {}
const newHand = Statechart.make(NewHand, { accepts: [Finish] })
const NewHands = newHand.each("Hands")
class NewCrew extends State.Atomic<NewCrew>()("Crew", { rested: reports, release }) {
  static rules = Rules.of<typeof NewCrew>()(this, ({ on, spawn }) => [
    spawn(NewHands, () => names),
    on(NewHands.MemberDone).update(NewCrew, ({ state, event }) => ({
      rested: [...state.rested, event.key],
    })),
  ])
}
const newCrew = Statechart.make(NewCrew)
const upgradeHand = Migration.make({
  from: oldHand,
  to: newHand,
  migrationId: "hand-two",
  rejection: Schema.Never,
  migrate: () => newHand.restore({ _tag: "Running", configuration: [new NewHand(), new NewBusy()] }),
})
const upgradeCrew = (reserved: Effect.Effect<void>) =>
  Migration.make({
    from: oldCrew,
    to: newCrew,
    migrationId: "crew-two",
    rejection: Schema.Never,
    migrate: (s) =>
      Effect.andThen(
        reserved,
        newCrew.restore({
          _tag: "Running",
          configuration: [new NewCrew({ rested: Option.getOrThrow(s.snapshot.at(OldCrew)).rested })],
          dispositions: names.flatMap((name) =>
            Option.toArray(s.child(OldHands, name)).map((hand) => Migration.retain(hand, NewHands)),
          ),
        }),
      ),
  })
const crews = Array.from({ length: 8 }, (_, i) => ({ chartName: oldCrew.name, instanceId: "crew-" + i }))
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("50 millis") }),
    Effect.timeout("20 seconds"),
  )

const crewCharts = Effect.gen(function* () {
  const old: Registration[] = [
    yield* oldHand.registration(undefined, version(one)),
    yield* oldCrew.registration(undefined, version(one)),
  ]
  const current: Registration[] = [
    yield* newHand.registration(undefined, version(two, one)),
    yield* newCrew.registration(undefined, version(two, one)),
  ]
  return { old, current }
})
const releases = <E>(
  prefix: string,
  charts: Effect.Effect<Record<"old" | "current", readonly Registration[]>, E>,
) =>
  Effect.gen(function* () {
    const { old, current } = yield* charts
    const recorded = recording(prefix)
    /** Machines whose work no server passes on yet. */
    const late = new Set<string>()
    /** One server of the application. It stops with the test at the latest. */
    const server = (
      port: number,
      charts: readonly Registration[],
      config: Partial<ShardingConfig.ShardingConfig["Service"]> = {},
    ) =>
      Effect.gen(function* () {
        const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
        const context = yield* layerSingle({
          clusterPrefix: prefix + "_c",
          runnerStorage: "sql",
          migrationSources: old,
          recoveryIntervalMillis: 250,
          shardingConfig: {
            runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
            refreshAssignmentsInterval: "100 millis",
            entityTerminationTimeout: Duration.millis(500),
            ...config,
          },
        }).pipe(Layer.provideMerge(database({ prefix })), Layer.buildWithScope(scope), recorded.watch(port))
        yield* recorded.add(port, context)
        const { duties } = storageDriver(Context.get(context, StatechartStorage).db)
        const claim = duties.claim.bind(duties)
        duties.claim = (grant, ...rest) =>
          Effect.suspend(() => (late.has(grant.instanceId) ? Effect.succeed([]) : claim(grant, ...rest)))
        const engine = Context.get(context, Engine.StatechartEngine)
        for (const chart of charts) yield* engine.register(chart)
        const sharding = Context.get(context, Sharding.Sharding)
        const holds = ({ instanceId }: Target) =>
          sharding.hasShardId(sharding.getShardId(EntityId.make(instanceId), "default"))
        return { context, engine, holds, stop: Scope.close(scope, Exit.void) }
      })
    return { old, current, late, server }
  })

// Servers share a PostgreSQL database. SQLite is for one at a time.
it.runIf(postgres)(
  "trees with children that finished are upgraded while servers of both releases run",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { old, current, late, server } = yield* releases("crews", crewCharts)
          const before = yield* server(34451, old)
          const { db } = storageDriver(Context.get(before.context, StatechartStorage).db)
          const { sql } = db
          const heads = db.table("heads")
          for (const crew of crews) yield* before.engine.start(crew.chartName, crew.instanceId)
          const hands = yield* until(
            sql<{ child_instance: string; parent: string; name: string }>`SELECT b.child_instance,
              b.parent_instance AS parent,b.member_key::jsonb#>>'{}' AS name
              FROM ${db.table("births")} AS b JOIN ${heads} AS h
                ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance) WHERE h.seq>0`,
            (rows) => rows.length === crews.length * names.length,
          )
          const finish = (engine: Engine.Driver, last: boolean) =>
            Effect.forEach(
              hands.filter((hand) => (hand.name === "c") === last),
              (hand) => engine.send(oldHand.name, hand.child_instance, Finish.make({}), { discard: true }),
              { concurrency: "unbounded", discard: true },
            )
          /** The reports that children still owe, and how often a server has tried to pass them on. */
          const owed = (name: string) =>
            sql<{ parent: string; attempts: number }>`SELECT b.parent_instance AS parent,d.attempts
              FROM ${db.table("duties")} AS d JOIN ${db.table("births")} AS b
                ON (b.child_chart,b.child_instance)=(d.chart_name,d.instance_id)
              WHERE d.kind='ChildOutcome' AND b.member_key=${JSON.stringify(name)}`

          // Two children of every crew finish. The servers pass on none of it yet.
          for (const hand of hands) late.add(hand.child_instance)
          const report = (name: string, parents: readonly Target[]) => {
            for (const hand of hands)
              if (hand.name === name && parents.some((crew) => crew.instanceId === hand.parent))
                late.delete(hand.child_instance)
          }
          yield* finish(before.engine, false)
          for (const name of ["a", "b"]) yield* until(owed(name), (rows) => rows.length === crews.length)

          // The new server takes over some of the crews. It cannot read them yet.
          const after = yield* server(34452, current)
          yield* until(
            Effect.sync(() => crews.filter((crew) => before.holds(crew) !== after.holds(crew))),
            (settled) => settled.length === crews.length && crews.some(after.holds),
          )
          const [kept, taken] = [crews.filter(before.holds), crews.filter(after.holds)]
          expect(kept.length).toBeGreaterThan(0)
          report("a", crews)
          // The old server's crews hear of it. The others refuse, again and again.
          yield* until(
            owed("a"),
            (rows) => rows.length === taken.length && rows.every((row) => row.attempts > 1),
          )

          const crewHead = (crew: Target) =>
            sql<{ seq: number }>`SELECT seq FROM ${heads}
              WHERE chart_name=${crew.chartName} AND instance_id=${crew.instanceId}`
          const upgrade = (crew: Target) => {
            // The second report comes while the tree is reserved. It is refused, and stays.
            const reserved = Effect.gen(function* () {
              expect(yield* openFences(db, [crew])).toHaveLength(1)
              const [head] = yield* crewHead(crew)
              report("b", [crew])
              yield* until(owed("b"), (rows) =>
                rows.some((row) => row.parent === crew.instanceId && row.attempts > 1),
              )
              expect(yield* crewHead(crew)).toEqual([head])
            }).pipe(Effect.orDie)
            return SM.migrateTree({
              declaration: upgradeCrew(reserved),
              rootId: crew.instanceId,
              child: () => Option.some(SM.child(upgradeHand)),
            }).pipe(
              Effect.retry({
                while: (error) => error._tag === "MigrationSourceChanged",
                schedule: Schedule.spaced("50 millis"),
                times: 40,
              }),
              Effect.provide(after.context),
            )
          }
          const results = yield* Effect.forEach(crews, upgrade, { concurrency: 4 })
          for (const { committed } of results) expect(committed.at(-1)?.chartName).toBe(newCrew.name)
          // The old server still holds some of the upgraded crews. It stops now.
          yield* before.stop
          late.clear()
          yield* finish(after.engine, true)

          const store = storageDriver(Context.get(after.context, StatechartStorage).db).db
          // An end and the report to the parent are saved together.
          yield* until(
            store.sql`SELECT 1 FROM ${heads} WHERE chart_name=${newHand.name} AND status='done'`,
            (rows) => rows.length === hands.length,
          )
          yield* until(store.sql`SELECT 1 FROM ${store.table("duties")}`, (rows) => !rows.length)
          // Every crew heard of each child once.
          for (const crew of crews) {
            const frame = yield* after.engine.snapshot(crew.chartName, crew.instanceId)
            expect([...Option.getOrThrow(frame.at(NewCrew)).rested].sort()).toEqual(names)
          }
          expect(yield* store.sql`SELECT 1 FROM ${heads} WHERE incident_id IS NOT NULL`).toEqual([])
        }),
      ),
    ),
  60000,
)
it.runIf(postgres)(
  "trees with children that have not started are upgraded while servers of both releases run",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { old, current, late, server } = yield* releases("unborn", crewCharts)
          const before = yield* server(34453, old)
          // The old server has saved every crew, but starts none of the children yet.
          for (const crew of crews) {
            late.add(crew.instanceId)
            yield* before.engine.start(crew.chartName, crew.instanceId)
          }
          const after = yield* server(34454, current)
          const { db } = storageDriver(Context.get(after.context, StatechartStorage).db)
          const heads = db.table("heads")
          // A machine that opens while it changes servers can stop the old one. Let them settle first.
          const children = yield* db.sql<{ child_instance: string }>`SELECT child_instance
            FROM ${db.table("births")}`
          const machines = [
            ...crews,
            ...children.map((row) => ({ chartName: oldHand.name, instanceId: row.child_instance })),
          ]
          expect(machines).toHaveLength(crews.length * (1 + names.length))
          yield* until(
            Effect.sync(() => machines.filter((it) => before.holds(it) !== after.holds(it))),
            (settled) => settled.length === machines.length && machines.some(after.holds),
          )
          const upgrade = (crew: Target) =>
            SM.migrateTree({
              // Children may start at any moment from here on.
              declaration: upgradeCrew(Effect.sync(() => late.clear())),
              rootId: crew.instanceId,
              child: () => Option.some(SM.child(upgradeHand)),
            }).pipe(
              Effect.retry({
                while: (error) => error._tag === "MigrationSourceChanged",
                schedule: Schedule.spaced("50 millis"),
                times: 40,
              }),
              Effect.provide(after.context),
            )
          yield* Effect.forEach(crews, upgrade, { concurrency: 4, discard: true })
          const hands = yield* until(
            db.sql<{ child_instance: string }>`SELECT b.child_instance FROM ${db.table("births")} AS b
              JOIN ${heads} AS h ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance)
              WHERE h.seq>0`,
            (rows) => rows.length === crews.length * names.length,
          )
          // The upgrade runs again after the last old server has stopped.
          yield* before.stop
          yield* Effect.forEach(crews, upgrade, { concurrency: 4, discard: true })
          for (const hand of hands)
            yield* after.engine.send(newHand.name, hand.child_instance, Finish.make({}), { discard: true })
          yield* until(
            db.sql`SELECT 1 FROM ${heads} WHERE chart_name=${newHand.name} AND status='done'`,
            (rows) => rows.length === hands.length,
          )
          yield* until(db.sql`SELECT 1 FROM ${db.table("duties")}`, (rows) => !rows.length)
          for (const crew of crews) {
            const frame = yield* after.engine.snapshot(crew.chartName, crew.instanceId)
            expect([...Option.getOrThrow(frame.at(NewCrew)).rested].sort()).toEqual(names)
          }
          expect(yield* db.sql`SELECT 1 FROM ${heads} WHERE incident_id IS NOT NULL`).toEqual([])
        }),
      ),
    ),
  60000,
)
class Task extends State.Atomic<Task>()("Task", { note: Schema.String }) {}
const task = Statechart.make(Task, {
  input: Schema.String,
  init: ({ input }) => [new Task({ note: input })],
})
class OldBoard extends State.Atomic<OldBoard>()("Board") {
  static rules = Rules.of<typeof OldBoard>()(this, ({ spawn }) => [spawn(task, () => "old")])
}
const oldBoard = Statechart.make(OldBoard)
class NewBoard extends State.Atomic<NewBoard>()("Board", { release }) {
  static rules = Rules.of<typeof NewBoard>()(this, ({ spawn }) => [spawn(task, () => "old")])
}
const newBoard = Statechart.make(NewBoard)
const upgradeBoard = Migration.make({
  from: oldBoard,
  to: newBoard,
  migrationId: "board-two",
  rejection: Schema.Never,
  migrate: (s) =>
    newBoard.restore({
      _tag: "Running",
      configuration: [new NewBoard()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(task)), task, "new")],
    }),
})
const boardCharts = Effect.gen(function* () {
  const old: Registration[] = [
    yield* task.registration(undefined, version(one)),
    yield* oldBoard.registration(undefined, version(one)),
  ]
  const current: Registration[] = [
    yield* task.registration(undefined, version(two, one)),
    yield* newBoard.registration(undefined, version(two, one)),
  ]
  return { old, current }
})
for (const locked of [false, true])
  it.runIf(postgres)(
    "an old server starts a child with its saved input if another server upgrades the parent " +
      (locked ? "just before the first step is saved" : "after the start has read it"),
    () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const { old, current, server } = yield* releases(locked ? "locked" : "board", boardCharts)
            const before = yield* server(locked ? 34457 : 34455, old)
            // This server only upgrades. The old one keeps all machines.
            const upgrader = yield* server(locked ? 34458 : 34456, current, { assignedShardGroups: [] })
            const store = storageDriver(Context.get(before.context, StatechartStorage).db)
            const heads = store.db.table("heads")
            // The old server has read the input of these children, and has yet to save their first step.
            const starting = new Set<string>()
            const go = yield* Deferred.make<void>()
            const pause = (id: string) =>
              Effect.suspend(() => {
                starting.add(id)
                return Deferred.await(go)
              })
            const take = store.duties.take.bind(store.duties)
            const commit = store.commit.bind(store)
            if (locked)
              store.commit = (who, change) =>
                Effect.andThen(
                  who.chartName === task.name ? pause(who.instanceId) : Effect.void,
                  commit(who, change),
                )
            else store.duties.take = (id, ...rest) => Effect.andThen(pause(id), take(id, ...rest))
            const boards = [0, 1, 2].map((i) => ({ chartName: oldBoard.name, instanceId: "board-" + i }))
            for (const board of boards) yield* before.engine.start(board.chartName, board.instanceId)
            yield* until(
              Effect.sync(() => starting.size),
              (size) => size === boards.length,
            )
            const upgrades = yield* Effect.forEach(boards, (board) =>
              SM.migrateTree({
                declaration: upgradeBoard,
                rootId: board.instanceId,
                child: SM.noChildren,
              }).pipe(
                Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 200 }),
                Effect.provide(upgrader.context),
                Effect.forkScoped,
              ),
            )
            yield* Effect.sleep("1 second")
            // Once the start has locked the parent, the upgrade waits for it.
            for (const upgrade of upgrades) expect(upgrade.pollUnsafe() !== undefined).toBe(!locked)
            yield* Deferred.succeed(go, undefined)
            for (const upgrade of upgrades)
              expect((yield* Fiber.join(upgrade)).committed.map((c) => c.chartName)).toEqual([
                newBoard.name,
              ])
            const { db } = store
            const tasks = yield* until(
              db.sql<{ instance_id: string }>`SELECT instance_id FROM ${heads}
              WHERE chart_name=${task.name} AND seq>0`,
              (rows) => rows.length === boards.length,
            )
            for (const { instance_id } of tasks) {
              const { states } = yield* before.engine.snapshot(task.name, instance_id)
              const note = locked ? "old" : "new"
              expect(states).toMatchObject([{ note }])
              expect(
                yield* db.sql`SELECT input_json FROM ${db.table("births")} WHERE child_instance=${instance_id}`,
              ).toEqual([{ input_json: JSON.stringify(note) }])
            }
            expect(yield* db.sql`SELECT 1 FROM ${heads} WHERE incident_id IS NOT NULL`).toEqual([])
          }),
        ),
      ),
    60000,
  )
