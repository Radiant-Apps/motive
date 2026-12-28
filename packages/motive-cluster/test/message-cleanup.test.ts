import { expect, it } from "@effect/vitest"
import {
  Clock,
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
} from "effect"
import { MessageStorage } from "effect/cluster"
import { Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  Purge,
  StatechartMigration as SM,
  openFences,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Close = Schema.TaggedStruct("Close", {})
const Review = Timer.relative("Review")

const pageRules = Rules.of<typeof Page>()
class Page extends State.Compound<Page>()("Page") {
  static states = States.make(() => [Blank, Filled])
}
class Blank extends State.Atomic<Blank>()("Blank") {
  static rules = pageRules(this, ({ on }) => [on(Note, Filled)])
}
class Filled extends State.Done<Filled>()("Filled") {}
const page = Statechart.make(Page, { accepts: [Note] })

const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Open, Closed])
}
class Open extends State.Atomic<Open>()("Open", {
  notes: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = deskRules(this, ({ arm, on, spawn }) => [
    spawn(page),
    on(page.Done),
    arm(Review),
    on(Review.Done, Closed),
    on(Note)
      .update(Open, ({ target }) => ({ notes: target.notes + 1 }))
      .send(page.events.Note, ({ event }) => ({ text: event.text })),
    on(Close, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}
const desk = Statechart.make(Desk, { accepts: [Note, Close] })

/** The real clock moved forward by `ahead`. Only the clean-up waits exactly
 * one minute, so shorten that wait and leave every real timeout alone. */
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
      real.sleep(Duration.toMillis(duration) === minute ? Duration.millis(50) : duration),
  }
  return { clock, time }
}
const minute = 60_000
const run = <A, E>(
  prefix: string,
  body: (time: { ahead: number }) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof host>>>,
) =>
  Effect.suspend(() => {
    const { clock, time } = movable()
    return body(time).pipe(Effect.provide(host(prefix)), Effect.provideService(Clock.Clock, clock))
  })
const host = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", runnerStorage: "sql" }).pipe(
    Layer.provideMerge(database({ prefix })),
  )
const setup = (clusterPrefix: string) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* driverStorage
    const { sql } = store.db
    yield* page.register()
    yield* desk.register({ timers: { Review: () => "2 hours" } })
    // The client reads 64-bit ids as numbers, so compare them as text.
    const messages = sql<{ id: string; entity_id: string; tag: string; processed: boolean | number }>`
      SELECT CAST(m.id AS TEXT) AS id,entity_id,tag,processed FROM ${sql(clusterPrefix + "_messages")} m ORDER BY m.id`
    const replies = sql<{ id: string }>`
      SELECT CAST(request_id AS TEXT) AS id FROM ${sql(clusterPrefix + "_replies")}`
    const finished = Effect.map(messages, (rows) => rows.filter((row) => row.processed))
    /** Rows of either table that hold the text of a note. */
    const text = sql<{ n: number }>`SELECT
      (SELECT COUNT(*) FROM ${sql(clusterPrefix + "_messages")} WHERE payload LIKE '%private%') +
      (SELECT COUNT(*) FROM ${sql(clusterPrefix + "_replies")} WHERE payload LIKE '%private%') AS n`.pipe(
      Effect.map(([row]) => Number(row!.n)),
    )
    const idle = (instanceId: string) =>
      store.duties.list({ chartName: desk.name, instanceId }).pipe(
        Effect.repeat({
          until: (jobs) => jobs.every((job) => job.kind === "Timer"),
          schedule: Schedule.spaced("10 millis"),
        }),
      )
    return { engine, store, messages, replies, finished, text, idle }
  })
it.live(
  "a finished message goes after an hour, and everything still needed stays",
  () =>
    run("hour", (time) =>
      Effect.gen(function* () {
        const { engine, messages, replies, finished, text, idle } = yield* setup("hour_c")
        const settle = Effect.sleep(300)
        yield* engine.start(desk.name, "one")
        const note = Note.make({ text: "private" })
        const first = yield* engine.send(desk.name, "one", note, { messageId: "a" })
        yield* idle("one")
        expect(yield* text).toBeGreaterThan(0)
        const old = (yield* finished).map((row) => row.id)
        const left = Effect.gen(function* () {
          const ids = [...(yield* messages), ...(yield* replies)].map((row) => row.id)
          return ids.filter((id) => old.includes(id)).length
        })

        time.ahead = 59 * minute
        yield* settle
        expect(yield* left).toBe(old.length * 2)
        time.ahead = 61 * minute
        yield* left.pipe(
          Effect.repeat({ until: (rows) => rows === 0, schedule: Schedule.spaced("20 millis") }),
        )
        expect(yield* text).toBe(0)

        // The pending timer kept its wakeup, and the receipt outlives the message.
        expect((yield* messages).filter((row) => row.tag === "Due" && !row.processed)).toHaveLength(1)
        expect(yield* engine.send(desk.name, "one", note, { messageId: "a" })).toMatchObject({
          position: first.outcome === "Handled" ? first.position : undefined,
        })
        time.ahead = 121 * minute
        expect((yield* engine.awaitTerminal(desk.name, "one"))._tag).toBe("Done")
      }),
    ),
  20000,
)

it.live(
  "a purge clears the text of the whole tree at once and leaves other machines alone",
  () =>
    run("clear", (time) =>
      Effect.gen(function* () {
        const { engine, store, messages, replies, text, idle } = yield* setup("clear_c")
        for (const id of ["old", "new", "other"]) {
          if (id === "new") time.ahead = 2 * minute
          yield* engine.start(desk.name, id)
          yield* engine.send(desk.name, id, Note.make({ text: "private" }))
          yield* idle(id)
          if (id !== "other") yield* engine.send(desk.name, id, Close.make({}))
          yield* idle(id)
        }
        // The last job is gone before the message that ran it is marked finished.
        yield* messages.pipe(
          Effect.repeat({
            until: (rows) => rows.every((row) => row.processed || row.tag === "Due"),
            schedule: Schedule.spaced("10 millis"),
          }),
        )
        const tree = (instanceId: string) =>
          Effect.map(
            store.db.sql<{ child_instance: string }>`SELECT child_instance FROM ${store.db.table("births")}
              WHERE parent_instance=${instanceId}`,
            (rows) => new Set([instanceId, ...rows.map((row) => row.child_instance)]),
          )
        const [old, recent, other] = yield* Effect.all([tree("old"), tree("new"), tree("other")])
        const of = (ids: Set<string>) =>
          Effect.map(messages, (rows) => rows.filter((row) => ids.has(row.entity_id)))
        const untouched = yield* of(other)
        // The timer's wakeup. If it stayed, it would bring back an empty machine.
        expect((yield* of(old)).filter((row) => !row.processed)).toMatchObject([{ tag: "Due" }])
        const each = (yield* text) / 3
        expect(each).toBeGreaterThan(0)

        const sent = yield* of(old)
        const purged = yield* Purge.purgeEndedTree(store.db, { chartName: desk.name, instanceId: "old" })
        expect(purged).toMatchObject({ purgedInstances: 2, purgedMessages: sent.length })
        expect(yield* of(old)).toEqual([])
        expect(yield* text).toBe(each * 2)
        const gone = sent.map((row) => row.id)
        expect((yield* replies).filter((row) => gone.includes(row.id))).toEqual([])

        // A reply from a moment ago holds the same text.
        yield* Purge.purgeEndedTree(store.db, { chartName: desk.name, instanceId: "new" })
        expect(yield* text).toBe(each)
        expect(yield* of(recent)).toEqual([])
        expect(yield* of(other)).toEqual(untouched)
      }),
    ),
  20000,
)

const Add = Schema.TaggedStruct("Add", { text: Schema.String })
const tallyRules = Rules.of<typeof Tally>()
class Tally extends State.Compound<Tally>()("Tally") {
  static states = States.make(() => [Counting, Counted])
}
class Counting extends State.Atomic<Counting>()("Counting", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = tallyRules(this, ({ on }) => [
    on(Add).update(Counting, ({ target }) => ({ count: target.count + 1 })),
    on(Close, Counted),
  ])
}
class Counted extends State.Done<Counted>()("Counted") {}
const tally = Statechart.make(Tally, { accepts: [Add, Close] })
const add = Add.make({ text: "private" })
const who = { chartName: tally.name, instanceId: "one" }

// Cluster runs a request again when a commit reports a failure and it then
// finds no reply, so a reply that is removed or cannot be read must not count.
for (const lost of ["removed", "unreadable", "removed before its message"] as const)
  it.live(
    "a command never runs twice when its commit is not confirmed and its reply is " + lost,
    () =>
      run("twice_" + lost.length, (time) =>
        Effect.gen(function* () {
          const prefix = "twice_" + lost.length + "_c"
          const { engine, store, text } = yield* setup(prefix)
          const { sql } = store.db
          const storage = yield* MessageStorage.MessageStorage
          yield* tally.register()
          yield* engine.start(tally.name, "one")
          const { withTransaction, repliesForUnfiltered } = storage
          let failed = false
          let looked = 0
          const service: { -readonly [K in keyof typeof storage]: (typeof storage)[K] } = storage
          service.repliesForUnfiltered = (ids) =>
            Effect.suspend(() =>
              failed && ++looked === 1 && lost === "unreadable"
                ? Effect.die(new Error("cannot read"))
                : repliesForUnfiltered(ids),
            )
          service.withTransaction = (body) =>
            withTransaction(body).pipe(
              Effect.tap(() =>
                Effect.gen(function* () {
                  if (failed || (yield* Effect.orDie(text)) === 0) return
                  failed = true
                  if (lost === "removed") {
                    time.ahead = 61 * minute
                    yield* Effect.orDie(text).pipe(
                      Effect.repeat({
                        until: (rows) => rows === 0,
                        schedule: Schedule.spaced("20 millis"),
                      }),
                    )
                  }
                  if (lost === "removed before its message")
                    yield* Effect.orDie(sql`DELETE FROM ${sql(prefix + "_replies")} WHERE request_id IN
                      (SELECT id FROM ${sql(prefix + "_messages")} WHERE payload LIKE '%private%')`)
                  return yield* Effect.die(new Error("lost confirmation"))
                }),
              ),
            )
          yield* engine.send(tally.name, "one", add, { discard: true })
          yield* Effect.sync(() => looked).pipe(
            Effect.repeat({ until: (times) => times > 0, schedule: Schedule.spaced("20 millis") }),
          )
          yield* Effect.sleep(1500)
          expect(yield* engine.snapshot(tally.name, "one")).toMatchObject({ seq: 2 })
          // The machine still answers, and a command of its own still counts.
          yield* engine.send(tally.name, "one", Add.make({ text: "next" }))
          expect(yield* engine.snapshot(tally.name, "one")).toMatchObject({ seq: 3 })
        }),
      ),
    20000,
  )

for (const lost of ["cannot be read twice", "is removed"] as const)
  it.live(
    "a caller on the same runner is answered when its commit is not confirmed and its reply " + lost,
    () =>
      run("same_" + lost.length, () =>
        Effect.gen(function* () {
          const prefix = "same_" + lost.length + "_c"
          const { engine, store, finished } = yield* setup(prefix)
          const storage = yield* MessageStorage.MessageStorage
          yield* tally.register()
          yield* engine.start(tally.name, "one")
          const { repliesForUnfiltered } = storage
          const { sql } = store.db
          const { withTransaction } = sql
          let failed = false
          let looked = 0
          const service: { -readonly [K in keyof typeof storage]: (typeof storage)[K] } = storage
          service.repliesForUnfiltered = (ids) =>
            Effect.suspend(() =>
              failed && ++looked <= 2 && lost !== "is removed"
                ? Effect.die(new Error("cannot read"))
                : repliesForUnfiltered(ids),
            )
          // Fail before Cluster hears of the commit and tells the caller.
          const client: { -readonly [K in keyof typeof sql]: (typeof sql)[K] } = sql
          client.withTransaction = (body) =>
            withTransaction(body).pipe(
              Effect.tap(() =>
                Effect.gen(function* () {
                  const done = (yield* Effect.orDie(finished)).filter((row) => row.tag === "Apply")
                  if (failed || done.length < 2) return
                  failed = true
                  if (lost === "is removed")
                    for (const table of ["_replies", "_messages"])
                      yield* Effect.orDie(sql`DELETE FROM ${sql(prefix + table)}`)
                  return yield* Effect.die(new Error("lost confirmation"))
                }),
              ),
            )
          const answer = yield* engine
            .send(tally.name, "one", add)
            .pipe(Effect.timeout("10 seconds"), Effect.result)
          expect(answer).toMatchObject(
            lost === "is removed"
              ? { failure: { _tag: "StorageError", operation: "ReplyUnavailable", phase: "AfterCommit" } }
              : { success: { outcome: "Handled", position: { seq: 2 } } },
          )
          // The runner finds its own reply, so Cluster does not have to look.
          expect(looked > 0).toBe(lost === "is removed")
          expect(yield* engine.snapshot(tally.name, "one")).toMatchObject({ seq: 2 })
        }),
      ),
    20000,
  )

/** A process that sends and polls, and runs no machine. */
const caller = (clusterPrefix: string) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      layerSingle({
        clusterPrefix,
        runnerStorage: "sql",
        shardingConfig: { runnerAddress: Option.none() },
      }).pipe(Layer.fresh),
    )
    yield* tally.register().pipe(Effect.provideContext(context))
    return {
      engine: Context.get(context, Engine.StatechartEngine),
      storage: Context.get(context, MessageStorage.MessageStorage),
    }
  })
for (const cause of ["cleanup", "purge"] as const)
  it.live(
    "a caller whose reply is gone learns that its change may be saved: " + cause,
    () =>
      run("gone_" + cause, (time) =>
        Effect.gen(function* () {
          const { engine, store, text } = yield* setup("gone_" + cause + "_c")
          yield* tally.register()
          yield* engine.start(tally.name, "one")
          const client = yield* caller("gone_" + cause + "_c")
          const open = yield* Deferred.make<void>()
          const storage: { -readonly [K in keyof typeof client.storage]: (typeof client.storage)[K] } =
            client.storage
          const { repliesFor } = storage
          storage.repliesFor = (requests) => Effect.andThen(Deferred.await(open), repliesFor(requests))
          const waiting = yield* Effect.forkScoped(
            client.engine.send(tally.name, "one", add, { messageId: "a" }),
          )
          yield* engine
            .snapshot(tally.name, "one")
            .pipe(Effect.repeat({ until: ({ seq }) => seq === 2, schedule: Schedule.spaced("20 millis") }))
          if (cause === "purge") {
            yield* engine.send(tally.name, "one", Close.make({}))
            yield* Purge.purgeEndedTree(store.db, who)
          } else time.ahead = 61 * minute
          yield* text.pipe(
            Effect.repeat({ until: (rows) => rows === 0, schedule: Schedule.spaced("20 millis") }),
          )
          yield* Deferred.succeed(open, undefined)
          const outcome = yield* Fiber.await(waiting).pipe(Effect.timeout("3 seconds"))
          expect(Exit.isFailure(outcome) && outcome.cause.reasons).toMatchObject([
            {
              error: { _tag: "StorageError", operation: "ReplyUnavailable", phase: "AfterCommit", ...who },
            },
          ])
          // The same key asks again without a second change.
          if (cause === "cleanup")
            expect(yield* client.engine.send(tally.name, "one", add, { messageId: "a" })).toMatchObject({
              position: { seq: 2 },
            })
        }).pipe(Effect.scoped),
      ),
    20000,
  )

it.live(
  "a purge refuses while a command still waits for its answer",
  () =>
    run("pending", () =>
      Effect.gen(function* () {
        const { engine, store, messages, text } = yield* setup("pending_c")
        const { sql } = store.db
        yield* tally.register()
        yield* engine.start(tally.name, "one")
        yield* engine.send(tally.name, "one", add)
        yield* engine.send(tally.name, "one", Close.make({}))
        const waiting = (processed: boolean) =>
          sql`UPDATE ${sql("pending_c_messages")} SET processed=${sql.literal(String(processed))},last_read=CURRENT_TIMESTAMP
            WHERE entity_id='one' AND payload LIKE '%private%'`
        const before = yield* messages
        yield* waiting(false)
        expect(yield* Effect.flip(Purge.purgeEndedTree(store.db, who))).toMatchObject({
          _tag: "StorageError",
          operation: "TreeHasUnfinishedMessages",
          phase: "BeforeCommit",
        })
        yield* waiting(true)
        expect(yield* messages).toEqual(before)
        yield* Purge.purgeEndedTree(store.db, who)
        expect(yield* text).toBe(0)
      }),
    ),
  20000,
)

it.live(
  "a refused purge removes nothing when its caller commits other purges with it",
  () =>
    run("batch", () =>
      Effect.gen(function* () {
        const { engine, store } = yield* setup("batch_c")
        const { sql } = store.db
        yield* tally.register()
        yield* Effect.forEach(["one", "two"], (id) =>
          Effect.gen(function* () {
            yield* engine.start(tally.name, id)
            const { outcome } = yield* engine.send(tally.name, id, add, { messageId: "a" })
            yield* engine.send(tally.name, id, Close.make({}))
            expect(outcome).toBe("Handled")
          }),
        )
        yield* sql`UPDATE ${sql("batch_c_messages")} SET processed=false,last_read=CURRENT_TIMESTAMP
          WHERE entity_id='one' AND payload LIKE '%private%'`
        const saved = (instanceId: string) =>
          Effect.forEach(["heads", "steps", "receipts", "provider_fences"], (table) =>
            Effect.map(
              sql`SELECT * FROM ${store.db.table(table)} WHERE instance_id=${instanceId}`,
              (rows) => rows.length,
            ),
          )
        const before = yield* saved("one")
        expect(before.every((rows) => rows > 0)).toBe(true)
        const purge = (instanceId: string) =>
          Purge.purgeEndedTree(store.db, { chartName: tally.name, instanceId })
        expect(
          yield* sql.withTransaction(Effect.all([Effect.flip(purge("one")), purge("two")])),
        ).toMatchObject([{ operation: "TreeHasUnfinishedMessages" }, { purgedInstances: 1 }])
        expect(yield* saved("one")).toEqual(before)
        expect(yield* saved("two")).toEqual([0, 0, 0, 0])
        expect(yield* engine.send(tally.name, "one", add, { messageId: "a" })).toMatchObject({
          outcome: "Handled",
          position: { seq: 2 },
        })
      }),
    ),
  20000,
)

it.live(
  "a wakeup that arrives and finishes during a purge keeps its message with its reply",
  () =>
    run("late", () =>
      Effect.gen(function* () {
        const { engine, store, messages, replies } = yield* setup("late_c")
        const { sql } = store.db
        yield* tally.register()
        yield* engine.start(tally.name, "one")
        yield* engine.send(tally.name, "one", Close.make({}))
        // The trigger adds it after the purge has deleted the replies.
        const late = `INSERT INTO late_c_messages (id,shard_id,entity_type,entity_id,kind,tag,processed,request_id)
            VALUES (1,'default:1','Statechart/Tally','one',0,'Perform',true,1) ON CONFLICT DO NOTHING;
          INSERT INTO late_c_replies (id,kind,request_id,payload) VALUES (1,0,1,'{}') ON CONFLICT DO NOTHING;`
        if (postgres)
          yield* sql`CREATE FUNCTION late_c_wakeup() RETURNS trigger LANGUAGE plpgsql AS
            ${sql.literal("$$ BEGIN " + late + " RETURN NULL; END $$")}`
        yield* sql`CREATE TRIGGER late_c_wakeup AFTER DELETE ON ${sql("late_c_replies")}
          ${sql.literal(postgres ? "EXECUTE FUNCTION late_c_wakeup()" : "BEGIN " + late + " END")}`
        yield* Purge.purgeEndedTree(store.db, who)
        expect((yield* replies).map((row) => row.id)).toEqual(["1"])
        expect((yield* messages).map((row) => row.id)).toEqual(["1"])
      }),
    ),
  20000,
)

it.live(
  "a command that arrives during a purge is still answered",
  () =>
    run("arrive", () =>
      Effect.gen(function* () {
        const { engine, store, messages } = yield* setup("arrive_c")
        const { sql } = store.db
        yield* tally.register()
        yield* engine.start(tally.name, "one")
        yield* engine.send(tally.name, "one", Close.make({}))
        // The trigger adds it after the purge has checked for such commands.
        const late = `INSERT INTO arrive_c_messages (id,shard_id,entity_type,entity_id,kind,tag,processed,request_id,last_read)
            VALUES (1,'default:1','Statechart/Tally','one',0,'Apply',false,1,CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;`
        if (postgres)
          yield* sql`CREATE FUNCTION arrive_c_command() RETURNS trigger LANGUAGE plpgsql AS
            ${sql.literal("$$ BEGIN " + late + " RETURN NULL; END $$")}`
        yield* sql`CREATE TRIGGER arrive_c_command AFTER DELETE ON ${sql("arrive_c_replies")}
          ${sql.literal(postgres ? "EXECUTE FUNCTION arrive_c_command()" : "BEGIN " + late + " END")}`
        yield* Purge.purgeEndedTree(store.db, who)
        expect((yield* messages).map((row) => row.id)).toEqual(["1"])
      }),
    ),
  20000,
)

it.live(
  "a purge that fails removes nothing when its caller handles that and commits",
  () =>
    run("fails", () =>
      Effect.gen(function* () {
        const { engine, store, messages } = yield* setup("fails_c")
        const { sql } = store.db
        yield* tally.register()
        yield* engine.start(tally.name, "one")
        yield* engine.send(tally.name, "one", add, { messageId: "a" })
        yield* engine.send(tally.name, "one", Close.make({}))
        const before = yield* messages
        // Stands for a full disk, or any other error in the last statement.
        if (postgres)
          yield* sql`CREATE FUNCTION fails_stop() RETURNS trigger LANGUAGE plpgsql AS
            ${sql.literal("$$ BEGIN RAISE EXCEPTION 'no space'; END $$")}`
        yield* sql`CREATE TRIGGER fails_stop BEFORE DELETE ON ${store.db.table("heads")}
          ${sql.literal(postgres ? "FOR EACH ROW EXECUTE FUNCTION fails_stop()" : "BEGIN SELECT RAISE(ABORT,'no space'); END")}`
        const failed = yield* sql.withTransaction(Effect.flip(Purge.purgeEndedTree(store.db, who)))
        expect(failed).toMatchObject({ _tag: "SqlError" })
        expect(yield* messages).toEqual(before)
        expect(yield* engine.send(tally.name, "one", add, { messageId: "a" })).toMatchObject({
          outcome: "Handled",
          position: { seq: 2 },
        })
      }),
    ),
  20000,
)

it.live(
  "a caller is not told that nothing was saved when a purge follows its unconfirmed commit",
  () =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      let lost = false
      let purged = false
      // Purge once the restarted machine has its new epoch and before the
      // command runs again.
      const onGrant = () =>
        Effect.suspend(() => {
          if (!lost || purged) return Effect.void
          purged = true
          return Effect.orDie(Effect.asVoid(Purge.purgeEndedTree(store.db, who)))
        })
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const storage = yield* MessageStorage.MessageStorage
        yield* tally.register()
        yield* engine.start(tally.name, "one")
        const { repliesForUnfiltered } = storage
        const { withTransaction } = sql
        const service: { -readonly [K in keyof typeof storage]: (typeof storage)[K] } = storage
        service.repliesForUnfiltered = (ids) =>
          Effect.suspend(() =>
            lost && !purged ? Effect.die(new Error("cannot read")) : repliesForUnfiltered(ids),
          )
        const client: { -readonly [K in keyof typeof sql]: (typeof sql)[K] } = sql
        client.withTransaction = (body) =>
          withTransaction(body).pipe(
            Effect.tap(() =>
              Effect.gen(function* () {
                const [head] = yield* Effect.orDie(
                  sql<{ status: string }>`SELECT status FROM ${store.db.table("heads")}`,
                )
                if (lost || head?.status !== "done") return
                lost = true
                // Hide the reply, as if the runner had closed before it could look.
                yield* Effect.orDie(sql`UPDATE ${sql("epoch_c_messages")} SET last_reply_id=NULL`)
                return yield* Effect.die(new Error("lost confirmation"))
              }),
            ),
          )
        expect(
          yield* engine
            .send(tally.name, "one", Close.make({}))
            .pipe(Effect.timeout("10 seconds"), Effect.flip),
        ).toMatchObject({ _tag: "StorageError", operation: "ReplyUnavailable", phase: "AfterCommit" })
        expect(purged).toBe(true)
      }).pipe(Effect.provide(layerSingle({ clusterPrefix: "epoch_c", onGrant })))
    }).pipe(Effect.provide(database({ prefix: "epoch" }))),
  20000,
)

if (postgres)
  it.live(
    "a purge that cannot lock a message removes nothing and can be run again",
    () =>
      run("locked", () =>
        Effect.gen(function* () {
          const { engine, store, text } = yield* setup("locked_c")
          const { sql } = store.db
          yield* tally.register()
          yield* engine.start(tally.name, "one")
          yield* engine.send(tally.name, "one", add)
          yield* engine.send(tally.name, "one", Close.make({}))
          const before = yield* text
          const locked = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const holder = yield* Effect.forkScoped(
            sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`SELECT id FROM ${sql("locked_c_messages")} WHERE payload LIKE '%private%' FOR UPDATE`
                yield* Deferred.succeed(locked, undefined)
                yield* Deferred.await(release)
              }),
            ),
          )
          yield* Deferred.await(locked)
          expect(yield* Effect.flip(Purge.purgeEndedTree(store.db, who))).toMatchObject({
            _tag: "SqlError",
          })
          expect(yield* text).toBe(before)
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(holder)
          expect(yield* Purge.purgeEndedTree(store.db, who)).toMatchObject({ purgedInstances: 1 })
          expect(yield* text).toBe(0)
        }).pipe(Effect.scoped),
      ),
    20000,
  )

it.live("a store keeps its first Cluster prefix, so a purge cannot reach another application", () =>
  run("bound", () =>
    Effect.gen(function* () {
      const { store } = yield* setup("bound_c")
      const { sql } = store.db
      const other = yield* Effect.exit(
        Effect.provide(Effect.void, layerSingle({ clusterPrefix: "bound_other" }), { local: true }),
      )
      expect(Exit.isFailure(other) && String(other.cause)).toContain(
        'uses clusterPrefix "bound_c", not "bound_other"',
      )
      expect(store.db.clusterPrefix).toBe("bound_c")
      const tables = postgres
        ? sql`SELECT 1 FROM pg_tables WHERE tablename LIKE 'bound_other%'`
        : sql`SELECT 1 FROM sqlite_schema WHERE name LIKE 'bound_other%'`
      expect(yield* tables).toEqual([])
      // The same prefix can be opened again.
      yield* Effect.provide(Effect.void, layerSingle({ clusterPrefix: "bound_c" }), { local: true })
    }),
  ),
)

for (const mode of ["single", "tree"])
  it.live(
    "a suspended " + mode + " migration cannot write to a later start",
    () => {
      const prefix = "recovered_" + mode
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const { chartName, instanceId } = who
        yield* tally.register()
        yield* engine.start(chartName, instanceId)
        yield* engine.send(chartName, instanceId, Close.make({}))
        const first = (yield* store.head(who))!
        expect(first).toMatchObject({ status: "done", seq: 2 })
        const pause = Effect.gen(function* () {
          const entered = yield* Deferred.make<void>()
          const resume = yield* Deferred.make<void>()
          const declaration = Migration.make({
            from: tally,
            to: tally,
            migrationId: "reopen",
            rejection: Schema.Never,
            migrate: (source) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(entered, undefined)
                yield* Deferred.await(resume)
                const count = Option.getOrUndefined(source.snapshot.at(Counting))?.count ?? 0
                return yield* tally.restore({
                  _tag: "Running",
                  configuration: [new Tally(), new Counting({ count })],
                })
              }),
          })
          const run =
            mode === "tree"
              ? Effect.asVoid(SM.migrateTree({ declaration, rootId: instanceId, child: SM.noChildren }))
              : Effect.asVoid(SM.migrate({ declaration, instanceId }))
          const fiber = yield* Effect.forkChild(Effect.result(run))
          yield* Deferred.await(entered)
          return { finish: Effect.andThen(Deferred.succeed(resume, undefined), Fiber.join(fiber)) }
        })
        const old = yield* pause
        // Another process treats this migration as lost. Both starts reach step two.
        expect(yield* SM.recoverOrphaned({ beforeMs: (yield* Clock.currentTimeMillis) + 1 })).toHaveLength(
          1,
        )
        yield* Purge.purgeEndedTree(store.db, who)
        yield* engine.start(chartName, instanceId)
        yield* engine.send(chartName, instanceId, add)
        const next = (yield* store.head(who))!
        expect(next).toMatchObject({ status: "running", seq: first.seq })
        expect(next.epoch).toBeGreaterThan(first.epoch)
        expect(next.start_id).not.toBe(first.start_id)
        const current = yield* pause
        const prior = yield* old.finish
        const remaining = yield* openFences(store.db, [who])
        const result = yield* current.finish
        const snapshot = yield* engine.snapshot(chartName, instanceId)
        expect(prior).toMatchObject({ _tag: "Failure", failure: { _tag: "MigrationSourceChanged" } })
        expect(remaining).toHaveLength(1)
        expect(result._tag).toBe("Success")
        expect(Option.getOrThrow(snapshot.at(Counting)).count).toBe(1)
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }))),
        ),
        Effect.timeout("12 seconds"),
      )
    },
    20000,
  )
