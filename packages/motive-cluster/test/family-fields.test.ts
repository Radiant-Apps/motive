import { expect, it } from "@effect/vitest"
import { Effect, Layer, Option, Queue, Schedule, Schema } from "effect"
import { Activity, Migration, Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, FieldCodec, Identity } from "@radiantops/motive/driver"
import {
  Purge,
  StatechartMigration as SM,
  type Commit,
  type MemberRow,
  type Storage,
  type Target,
  driverStorage,
  rawSteps,
} from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { rewind, slot, type Reverse } from "../src/Checkpoint.js"
import type { WireFrame } from "../src/Codec.js"
import { layerSingle } from "../src/index.js"
import { parse } from "../src/Runtime.js"

const Family = Schema.Literals(["jobs", "kids"])
const Put = Schema.TaggedStruct("Put", { family: Family, key: Schema.String, text: Schema.String })
const Drop = Schema.TaggedStruct("Drop", { family: Family, key: Schema.String })
const Again = Schema.TaggedStruct("Again", { key: Schema.String })
const Tick = Schema.TaggedStruct("Tick", {})
const Finish = Schema.TaggedStruct("Finish", { text: Schema.String })

const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Compound<Kid>()("Kid") {
  static states = States.make(() => [Living, Gone])
}
class Living extends State.Atomic<Living>()("Living") {
  static rules = kidRules(this, ({ on }) => [on(Finish, Gone, ({ event }) => event.text)])
}
class Gone extends State.Done<Gone>()("Gone", Schema.String) {}
const kid = Statechart.make(Kid, {
  accepts: [Finish],
  input: Schema.String,
  init: () => [new Kid(), new Living()],
})

const Work = Activity.make("Work", {
  input: Schema.Struct({ key: Schema.String, text: Schema.String }),
  success: Schema.String,
  error: Schema.String,
  sends: [Tick],
})
const Backoff = Retry.make("Backoff", { version: "one", input: Schema.Struct({ note: Schema.String }) })
const Jobs = Work.each("Jobs")
const Kids = kid.each("Kids")
const MovedJobs = Work.each("MovedJobs")
const MovedKids = kid.each("MovedKids")
const Texts = Schema.Record(Schema.String, Schema.String).pipe(
  Schema.withConstructorDefault(Effect.succeed({})),
)
const large = "n".repeat(3000)
const without = (texts: Readonly<Record<string, string>>, key: string) =>
  Object.fromEntries(Object.entries(texts).filter(([name]) => name !== key))
const rules = Rules.of<typeof Board>()
class Board extends State.Compound<Board>()("Board", {
  jobs: Texts,
  kids: Texts,
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(large))),
}) {
  static states = States.make(() => [Here, There])
  static rules = rules(this, ({ on }) => [
    on(Tick),
    on(Put).update(Board, ({ target, event: { family, key, text } }) =>
      family === "jobs"
        ? { jobs: { ...target.jobs, [key]: text } }
        : { kids: { ...target.kids, [key]: text } },
    ),
    on(Drop).update(Board, ({ target, event: { family, key } }) =>
      family === "jobs" ? { jobs: without(target.jobs, key) } : { kids: without(target.kids, key) },
    ),
  ])
}
const jobs = Query.gen(function* () {
  return Object.fromEntries(Object.entries((yield* Board).jobs).map(([key, text]) => [key, { key, text }]))
})
const kids = Query.gen(function* () {
  return (yield* Board).kids
})
const note = Query.gen(function* () {
  return { note: (yield* Board).note }
})
class Here extends State.Atomic<Here>()("Here") {
  static rules = rules(this, ({ invoke, spawn, on }) => [
    invoke(Jobs, jobs).retry(Backoff, note),
    spawn(Kids, kids),
    on(Again).restart(Jobs, ({ event }) => event.key),
    on(Jobs.MemberDone),
    on(Jobs.MemberError),
    on(Kids.MemberDone),
  ])
}
class There extends State.Atomic<There>()("There") {
  static rules = rules(this, ({ invoke, spawn, on }) => [
    invoke(MovedJobs, jobs).retry(Backoff, note),
    spawn(MovedKids, kids),
    on(MovedJobs.MemberDone),
    on(MovedJobs.MemberError),
    on(MovedKids.MemberDone),
  ])
}
const board = Statechart.make(Board, { accepts: [Put, Drop, Again] })
const move = Migration.make({
  from: board,
  to: board,
  migrationId: "move-families",
  rejection: Schema.Never,
  migrate: (s) =>
    board.restore({
      _tag: "Running",
      configuration: [Option.getOrThrow(s.snapshot.at(Board)), new There()],
      dispositions: [
        ...s.snapshot.activities.map(({ key }) =>
          Migration.retain(Option.getOrThrow(s.activity(Jobs, key!)), MovedJobs),
        ),
        ...s.snapshot.children.map(({ key }) =>
          Migration.retain(Option.getOrThrow(s.child(Kids, key!)), MovedKids),
        ),
      ],
    }),
})

const target = { chartName: board.name, instanceId: "random" }
const sibling = { chartName: board.name, instanceId: "sibling" }
const owned = ["member_fields", "head_fields", "members"] as const
const rowsOf = ({ db }: Storage, table: string, who: Target) =>
  Effect.map(
    db.sql`SELECT * FROM ${db.table(table)} WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}`,
    (rows) => rows.toSorted((a, b) => (String(Object.values(a)) < String(Object.values(b)) ? -1 : 1)),
  )
/** The values that the storage has to keep for these members. */
const valuesOf = (rows: Iterable<MemberRow>) =>
  new Set(
    Array.from(rows).flatMap((row) =>
      Array.from(FieldCodec.pack(row.member_json, Identity.digest, "member").fields.keys(), (digest) =>
        JSON.stringify([row.mount_id, row.member_key, digest]),
      ),
    ),
  )
/** Count the rows that are really inserted, in the database itself. */
const countInserts = ({ db }: Storage) => {
  const { sql } = db
  const log = db.table("inserted")
  const table = db.table("member_fields")
  return Effect.andThen(
    sql`CREATE TABLE ${log} (instance_id TEXT NOT NULL)`,
    db.pg
      ? Effect.andThen(
          sql`CREATE FUNCTION ${db.table("log_insert")}() RETURNS trigger LANGUAGE plpgsql AS
            ${sql.literal(`$$ BEGIN INSERT INTO ${db.prefix}_inserted VALUES (NEW.instance_id); RETURN NEW; END $$`)}`,
          sql`CREATE TRIGGER count_inserts AFTER INSERT ON ${table}
            FOR EACH ROW EXECUTE FUNCTION ${db.table("log_insert")}()`,
        )
      : sql`CREATE TRIGGER count_inserts AFTER INSERT ON ${table}
          BEGIN INSERT INTO ${log} VALUES (NEW.instance_id); END`,
  )
}
/** Every member of every step, saved whole. */
function model(store: Storage) {
  const images = new Map<number, ReadonlyMap<string, MemberRow>>([[0, new Map()]])
  let inserts = 0
  const record = (who: Target, change: Commit) =>
    Effect.suspend(() => {
      if (who.instanceId !== target.instanceId || who.chartName !== target.chartName) return Effect.void
      return store.db.sql.afterCommit(
        Effect.sync(() => {
          const before = images.get(change.previous)!
          const rows = new Map(before)
          for (const row of change.remove) rows.delete(slot(row))
          for (const row of change.put) rows.set(slot(row), row)
          const saved = valuesOf(before.values())
          for (const value of valuesOf(rows.values())) if (!saved.has(value)) inserts++
          images.set(change.step.seq, rows)
        }),
      )
    })
  const commit = store.commit.bind(store)
  const commitMigration = store.commitMigration.bind(store)
  store.commit = (who, change) => Effect.tap(commit(who, change), () => record(who, change))
  store.commitMigration = (who, change) =>
    Effect.tap(commitMigration(who, change), () => record(who, change))
  const check = Effect.gen(function* () {
    const [head, members, values, inserted] = yield* store.db.transaction(
      Effect.gen(function* () {
        const head = yield* store.head(target, "write")
        return [
          head!,
          yield* store.members(target),
          yield* rowsOf(store, "member_fields", target),
          yield* store.db
            .sql`SELECT * FROM ${store.db.table("inserted")} WHERE instance_id=${target.instanceId}`,
        ] as const
      }),
    )
    yield* Effect.yieldNow.pipe(Effect.repeat({ until: () => images.has(head.seq) }))
    const rows = images.get(head.seq)!
    expect(new Map(members.map((row) => [slot(row), row]))).toEqual(rows)
    expect(
      values.map((row) => JSON.stringify([row["mount_id"], row["member_key"], row["digest"]])).sort(),
    ).toEqual([...valuesOf(rows.values())].sort())
    return { head, members, inserted: inserted.length }
  })
  /** Every kept step has the members that it had when it was saved. */
  const checkHistory = Effect.gen(function* () {
    const { head, members, inserted } = yield* check
    expect(inserted).toBe(inserts)
    const steps = yield* rawSteps(store.db, { ...target, limit: 1000 })
    expect(steps.length).toBe(head.seq)
    const wire = parse<WireFrame>(head.head_json)
    const working = new Map(members.map((row) => [slot(row), row]))
    const decoded = (rows: ReadonlyMap<string, MemberRow>) =>
      new Map(Array.from(rows, ([key, row]) => [key, parse(row.member_json)]))
    for (const step of [...steps].reverse()) {
      expect(decoded(working)).toEqual(decoded(images.get(step.seq)!))
      if (step.seq > 1) rewind(wire, working, parse<Reverse>(step.undo_json))
    }
    return yield* (yield* Engine.StatechartEngine).timeline(target.chartName, target.instanceId, {
      limit: 1000,
    })
  })
  return { check, checkHistory }
}

type Order = "tick" | Effect.Effect<string, string>
function hosts(prefix: string) {
  const orders = new Map<string, Queue.Queue<Order>>()
  const queue = (key: string) => {
    const found = orders.get(key) ?? Effect.runSync(Queue.unbounded<Order>())
    orders.set(key, found)
    return found
  }
  const charts = Layer.merge(
    board.toLayer({
      activities: {
        Work: ({ input, send }) =>
          Effect.gen(function* () {
            while (true) {
              const order = yield* Queue.take(queue(input.key))
              if (order !== "tick") return yield* order
              yield* send(Tick.make({}))
            }
          }),
      },
      retries: { Backoff: () => ({ times: 1, schedule: Schedule.spaced(1) }) },
    }),
    kid.toLayer(),
  )
  const layer = charts.pipe(Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" })), Layer.orDie)
  return {
    queue,
    run: <A, E, R>(body: Effect.Effect<A, E, R>) => Effect.provide(body, layer, { local: true }),
  }
}

// Around both limits, in characters of one, two and three bytes. They repeat, also in the head.
const texts = [
  "",
  "a",
  "x".repeat(509),
  "x".repeat(510),
  "é".repeat(255),
  "é".repeat(256),
  "雪".repeat(171),
  "y".repeat(3000),
  '"\\\n'.repeat(300),
  large,
]
const keys = ["a", "__proto__", "7", "constructor", 'k"/é']
for (const seed of [1, 2, 3])
  it.live(
    `random families equal a model that saves every member whole (${seed})`,
    () => {
      const prefix = "mc_family_" + seed
      let state = seed * 7919
      const pick = <A>(items: readonly A[]) => {
        state = (state * 48271) % 2147483647
        return items[state % items.length]!
      }
      return Effect.gen(function* () {
        const store = yield* driverStorage
        yield* countInserts(store)
        const { check, checkHistory } = model(store)
        const { queue, run } = hosts(prefix)
        const seq = Effect.map(store.head(target), (head) => head?.seq ?? 0)
        const advance = <A, E, R>(body: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const before = yield* seq
            yield* body
            yield* seq.pipe(
              Effect.repeat({ until: (now) => now > before, schedule: Schedule.spaced(2) }),
              Effect.timeoutOption("2 seconds"),
            )
          })
        const step = Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const send = (event: typeof Put.Type | typeof Drop.Type | typeof Again.Type) =>
            engine.send(target.chartName, target.instanceId, event)
          const now = yield* engine.snapshot(target.chartName, target.instanceId)
          const family = pick(["jobs", "kids"] as const)
          const running = now.activities.filter((m) => m.status === "Running")
          const living = now.children.filter((m) => m.status === "Running")
          const job = running.length ? pick(running) : undefined
          const child = living.length ? pick(living) : undefined
          const action = pick([
            "put",
            "put",
            "drop",
            "again",
            "tick",
            "tick",
            "done",
            "fail",
            "finish",
          ] as const)
          if (action === "put") yield* send(Put.make({ family, key: pick(keys), text: pick(texts) }))
          else if (action === "drop") yield* send(Drop.make({ family, key: pick(keys) }))
          else if (action === "finish") {
            if (child)
              yield* advance(
                engine
                  .send(kid.name, Identity.child(child), Finish.make({ text: pick(texts) }))
                  .pipe(Effect.retry(Schedule.spaced(5)), Effect.timeout("5 seconds")),
              )
          } else if (job) {
            if (action === "again") yield* send(Again.make({ key: job.key! }))
            else if (action === "tick") yield* advance(Queue.offer(queue(job.key!), "tick"))
            else {
              const text = pick(texts)
              yield* advance(
                Queue.offer(queue(job.key!), action === "done" ? Effect.succeed(text) : Effect.fail(text)),
              )
            }
          }
          yield* check
        })
        const start = Effect.flatMap(Engine.StatechartEngine, (engine) =>
          Effect.forEach([target, sibling], (who) =>
            Effect.andThen(
              engine.start(who.chartName, who.instanceId),
              engine.send(
                who.chartName,
                who.instanceId,
                Put.make({ family: "jobs", key: who === target ? "a" : "other", text: large }),
              ),
            ),
          ),
        )
        yield* run(start)
        // Each owner begins with only what the database holds.
        for (let owner = 0; owner < 3; owner++) yield* run(Effect.repeat(step, { times: 19 }))
        const others = yield* Effect.forEach(owned, (table) => rowsOf(store, table, sibling))
        expect(others.map((rows) => rows.length)).toEqual([2, 2, 1])
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const settled = yield* engine.snapshot(target.chartName, target.instanceId)
            // The migration keeps only work that is still running.
            for (const [family, members] of [
              ["jobs", settled.activities] as const,
              ["kids", settled.children] as const,
            ])
              for (const { key, status } of members)
                if (status !== "Running")
                  yield* engine.send(target.chartName, target.instanceId, Drop.make({ family, key: key! }))
            yield* engine.send(
              target.chartName,
              target.instanceId,
              Put.make({ family: "jobs", key: "last", text: large }),
            )
            // Refused while a new child has not started yet.
            yield* SM.migrate({ declaration: move, instanceId: target.instanceId }).pipe(
              Effect.retry(Schedule.spaced(20)),
              Effect.timeout("5 seconds"),
            )
            const { entries } = yield* checkHistory
            expect(entries.at(-1)!.snapshot).toMatchObject({
              activities: expect.arrayContaining([
                expect.objectContaining({ occurrence: "MovedJobs", key: "last" }),
              ]),
            })
            yield* engine.interrupt(target.chartName, target.instanceId)
            yield* Purge.purgeEndedTree(store.db, target).pipe(
              Effect.retry(Schedule.spaced(20)),
              Effect.timeout("5 seconds"),
            )
          }),
        )
        for (const [i, table] of owned.entries()) {
          expect(yield* rowsOf(store, table, target)).toEqual([])
          // A new owner restarts the work of the other machine, which changes its member.
          const kept = yield* rowsOf(store, table, sibling)
          expect(table === "members" ? kept.length : kept).toEqual(table === "members" ? 1 : others[i])
          expect(
            yield* store.db.sql`SELECT 1 FROM ${store.db.table(table)} WHERE chart_name=${kid.name}`,
          ).toEqual([])
        }
      }).pipe(Effect.provide(database({ prefix, stepRetention: "all" })), Effect.timeout("60 seconds"))
    },
    70_000,
  )

it.live(
  "a large input of a member is written once, however many steps the member takes",
  () => {
    const prefix = "mc_family_once"
    const ticks = 20
    return Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      yield* countInserts(store)
      const { queue, run } = hosts(prefix)
      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(target.chartName, target.instanceId)
          const text = "i".repeat(200_000)
          yield* engine.send(
            target.chartName,
            target.instanceId,
            Put.make({ family: "jobs", key: "a", text }),
          )
          const { seq } = (yield* store.head(target))!
          yield* Effect.forEach(Array.from({ length: ticks }), () => Queue.offer(queue("a"), "tick"))
          const head = yield* store
            .head(target)
            .pipe(Effect.repeat({ until: (row) => row!.seq >= seq + ticks, schedule: Schedule.spaced(5) }))
          const [saved] = yield* store.members(target)
          expect(parse<{ input: unknown }>(saved!.member_json).input).toEqual({ key: "a", text })
          // The pieces of the input and the retry input. The text repeats, so most of them are the same.
          expect(yield* db.sql`SELECT * FROM ${db.table("inserted")}`).toHaveLength(4)
          const steps = yield* rawSteps(store.db, { ...target, fromSeq: seq + 1 })
          expect(steps.length).toBeGreaterThanOrEqual(ticks)
          expect(steps.length).toBe(head!.seq - seq)
          for (const step of steps) expect(step.undo_json.length).toBeLessThan(1000)
        }),
      )
    }).pipe(Effect.provide(database({ prefix })), Effect.timeout("20 seconds"))
  },
  30_000,
)

class Elsewhere extends State.Atomic<Elsewhere>()("Board", { place: Schema.String }) {}
const elsewhere = Statechart.make(Elsewhere, {
  input: Schema.String,
  init: ({ input }) => [new Elsewhere({ place: input })],
})
const moveElsewhere = Migration.make({
  from: elsewhere,
  to: board,
  migrationId: "move-families",
  rejection: Schema.Never,
  migrate: () =>
    board.restore({ _tag: "Running", configuration: [new Board({ jobs: {}, kids: {} }), new There()] }),
})
// A large value, a small value and another source chart, each found by another part of the check.
const refused = [
  ["a damaged large value of a member", "member_fields", "value_json", "nnn", "mmm"],
  ["a damaged small value of a member", "members", "member_json", '"depth"', '"dpth"'],
  ["a damaged large value of a state", "head_fields", "value_json", "nnn", "mmm"],
  ["a damaged small value of a state", "heads", "head_json", '"jobs"', '"jbs"'],
  ["another source chart"],
] as const
for (const [index, [name, table, column, from, to]] of refused.entries())
  it.live(`refuses a tree with ${name} in its root before a child is upgraded`, () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const engine = yield* Engine.StatechartEngine
      yield* kid.register()
      yield* board.register({
        activities: { Work: () => Effect.never },
        retries: { Backoff: () => Schedule.recurs(0) },
      })
      yield* engine.start(target.chartName, target.instanceId)
      yield* engine.send(
        target.chartName,
        target.instanceId,
        Put.make({ family: "kids", key: "a", text: large }),
      )
      const heads = sql<{ chart_name: string; seq: number }>`SELECT chart_name,seq FROM ${store.db.table(
        "heads",
      )} ORDER BY chart_name`
      const before = yield* heads.pipe(
        Effect.repeat({
          until: (rows) => rows.length === 2 && rows.every(({ seq }) => seq > 0),
          schedule: Schedule.spaced(20),
        }),
        Effect.timeout("5 seconds"),
      )
      if (table)
        yield* sql`UPDATE ${store.db.table(table)} SET ${sql(column)}=replace(${sql(column)},${from},${to})
          WHERE chart_name=${board.name}`
      const upgradeKid = Migration.make({
        from: kid,
        to: kid,
        migrationId: "kid-2",
        rejection: Schema.Never,
        migrate: () => kid.restore({ _tag: "Running", configuration: [new Kid(), new Living()] }),
      })
      const tree = {
        rootId: target.instanceId,
        child: () => Option.some(SM.child(upgradeKid)),
      }
      expect(
        yield* Effect.flip(
          table
            ? SM.migrateTree({ ...tree, declaration: move })
            : SM.migrateTree({ ...tree, declaration: moveElsewhere }),
        ),
      ).toMatchObject({ ...target })
      expect(yield* heads).toEqual(before)
      expect(yield* sql`SELECT 1 FROM ${store.db.table("migration_receipts")}`).toEqual([])
    }).pipe(Effect.provide(layerSingle().pipe(Layer.provideMerge(database({ prefix: "tree_" + index }))))),
  )
