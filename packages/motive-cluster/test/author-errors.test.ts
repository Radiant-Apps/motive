import { expect, it } from "@effect/vitest"
import { Console, Effect, Layer, Option, Schedule, Schema, SchemaGetter, Tracer } from "effect"
import { Entity, MessageStorage } from "effect/cluster"
import { SqlError } from "effect/sql"
import { Activity, Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, retryTransaction, driverStorage } from "@radiantops/motive-storage/internal"
import { authorErrors, boom, journal, only, savedErrors } from "../../motive/test/author-errors.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const backend = postgres ? "PostgreSQL" : "SQLite"
let serial = 0
const services = (options: { logParkedCauses?: boolean } = {}) => {
  const prefix = "mc_author_" + ++serial
  return layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50, ...options }).pipe(
    Layer.provideMerge(database({ prefix })),
  )
}
// The shared suite verifies the original exception and stack in diagnostic logs.
const diagnostics = () => services({ logParkedCauses: true })
authorErrors(backend, diagnostics)
savedErrors(backend, diagnostics)

const Write = Schema.TaggedStruct("Write", { note: Schema.String })
let mode: "ok" | "encode" | "decode" = "ok"
const Note = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((value: string) => (mode === "decode" ? boom("decode-secret") : value)),
    encode: SchemaGetter.transform((value: string) => (mode === "encode" ? boom("encode-secret") : value)),
  }),
)
const note = Note.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const rules = Rules.of<typeof Book>()
class Book extends State.Atomic<Book>()("Book", { note }) {
  static rules = rules(this, ({ on }) => [on(Write).update(Book, ({ event }) => ({ note: event.note }))])
}
const book = Statechart.make(Book, { accepts: [Write] })
const write = (note: string) => ({ _tag: "Write", note })

it.live(backend + ": a state codec that throws while saving is logged and nothing is saved", () =>
  Effect.gen(function* () {
    mode = "ok"
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* book.register()
      yield* engine.start(book.name, "a")
      mode = "encode"
      const refused = yield* Effect.flip(engine.send(book.name, "a", write("x")))
      expect(refused).toMatchObject({ _tag: "StepDefect" })
      expect(JSON.stringify(refused)).not.toContain("secret")
      expect((yield* only(log, "encode-secret")).annotations).toMatchObject({
        chartName: "Book",
        instanceId: "a",
      })
      mode = "ok"
      expect((yield* engine.snapshot(book.name, "a")).seq).toBe(1)
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)

it.live(backend + ": a saved machine that cannot be read is logged once, not on every read", () =>
  Effect.gen(function* () {
    mode = "ok"
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      yield* book.register()
      yield* engine.start(book.name, "a")
      mode = "decode"
      for (let i = 0; i < 3; i++)
        expect(yield* Effect.flip(engine.snapshot(book.name, "a"))).toMatchObject({
          _tag: "CheckpointIncompatible",
        })
      expect(yield* only(log, "decode-secret")).toMatchObject({
        annotations: { chartName: "Book", instanceId: "a", seq: 1 },
        message: expect.stringMatching(/unchanged/),
      })
      // Once it can be read again, a later failure is a new one.
      mode = "ok"
      yield* engine.snapshot(book.name, "a")
      mode = "decode"
      yield* Effect.flip(engine.snapshot(book.name, "a"))
      expect(log.about("decode-secret")).toHaveLength(2)
      const [replies] = yield* db.sql<{ found: number }>`SELECT COUNT(*) AS found
        FROM ${db.sql(db.prefix + "_c_replies")} WHERE CAST(payload AS TEXT) LIKE '%secret%'`
      expect(Number(replies!.found)).toBe(0)
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)

it.live(backend + ": a discarded message whose rule throws is logged by the runner", () =>
  Effect.gen(function* () {
    mode = "ok"
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* book.register()
      yield* engine.start(book.name, "a")
      mode = "encode"
      yield* engine.send(book.name, "a", write("x"), { discard: true })
      expect((yield* only(log, "encode-secret")).annotations).toMatchObject({ instanceId: "a" })
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)

const memoRules = Rules.of<typeof Memo>()
class Memo extends State.Atomic<Memo>()("Memo", { note }) {
  static rules = memoRules(this, ({ on }) => [on(Write)])
}
const memo = Statechart.make(Memo, { accepts: [Write] })
it.live(
  backend + ": a codec that throws during a migration is logged, and its caller gets only evidence",
  () =>
    Effect.gen(function* () {
      mode = "ok"
      const log = journal()
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* memo.register()
        yield* engine.start(memo.name, "a")
        const declaration = Migration.make({
          from: memo,
          to: memo,
          migrationId: "v2",
          rejection: Schema.Never,
          // The new state is complete. Saving it is what fails.
          migrate: () =>
            Effect.tap(
              memo.restore({ _tag: "Running", configuration: [new Memo({ note: "moved" })] }),
              () =>
                Effect.sync(() => {
                  mode = "encode"
                }),
            ),
        })
        const migrate = StatechartMigration.migrate({ declaration, instanceId: "a" })
        const refused = yield* Effect.flip(migrate)
        expect(refused).toMatchObject({ _tag: "CheckpointIncompatible", artifact: "Plan" })
        expect(JSON.stringify(refused)).not.toContain("secret")
        expect(yield* only(log, "encode-secret")).toMatchObject({
          message: "The migration failed and the machine did not change.",
          annotations: { chartName: memo.name, instanceId: "a" },
        })
        mode = "ok"
        expect((yield* engine.snapshot(memo.name, "a")).seq).toBe(1)
      }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
    }),
)

const Bell = Timer.relative("Bell")
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Compound<Shop>()("Shop") {
  static states = States.make(() => [Closed, Opened])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = shopRules(this, ({ on }) => [on(Write, Opened)])
}
class Opened extends State.Atomic<Opened>()("Opened") {
  static rules = shopRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const shop = Statechart.make(Shop, { accepts: [Write] })
/** Send an event whose step meets the database's error in a timer binding, three
 * times, and wait until it is applied. Returns how often the step ran. */
const outage = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  let tries = 0
  const gone = () =>
    new Error("price-secret", {
      cause: new SqlError.SqlError({
        reason: new SqlError.ConnectionError({ cause: new Error("connection lost") }),
      }),
    })
  yield* shop.register({
    timers: { Bell: () => (++tries < 4 ? Effect.die(gone()) : Effect.succeed(3600000)) },
  })
  yield* engine.start(shop.name, "a")
  yield* engine.send(shop.name, "a", write("x"), { discard: true })
  yield* engine
    .snapshot(shop.name, "a")
    .pipe(
      Effect.repeat({ until: ({ seq }) => seq === 2, schedule: Schedule.spaced("20 millis") }),
      Effect.timeout("6 seconds"),
    )
  return tries
})
it.live(backend + ": a discarded message that waits or is dropped is logged once", () =>
  Effect.gen(function* () {
    const log = journal()
    yield* Effect.gen(function* () {
      expect(yield* outage).toBe(4)
      const engine = yield* Engine.StatechartEngine
      expect(log.about("price-secret")).toMatchObject([
        {
          level: "WARN",
          message: "Waiting for the database to accept a stored command",
          annotations: { chartName: "Shop", instanceId: "a", timer: "Bell" },
        },
      ])
      yield* shop.register({ timers: { Bell: () => boom("bell-secret") } })
      yield* engine.start(shop.name, "b")
      yield* engine.send(shop.name, "b", write("x"), { discard: true })
      const entry = yield* only(log, "bell-secret")
      expect(entry.message).toBe("Dropped an accepted command")
      expect(entry.annotations).toMatchObject({
        chartName: "Shop",
        instanceId: "b",
        timer: "Bell",
        event: "Write",
      })
      const failed = () => log.entries.filter(({ level }) => level === "ERROR")
      expect(failed()).toHaveLength(1)
      // Nothing can be learned from this error, so its event cannot wait.
      const unreadable = new Proxy(new Error("", { cause: "unknown" }), { get: () => boom("read-secret") })
      yield* shop.register({ timers: { Bell: () => Effect.die(unreadable) } })
      yield* engine.start(shop.name, "c")
      yield* engine.send(shop.name, "c", write("x"), { discard: true })
      yield* Effect.sync(failed).pipe(
        Effect.repeat({ until: ({ length }) => length > 1, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("4 seconds"),
      )
      yield* Effect.sleep(300)
      expect(failed()).toHaveLength(2)
      expect(failed()[1]).toMatchObject({
        message: "Dropped an accepted command",
        annotations: { instanceId: "c", event: "Write" },
      })
      expect((yield* engine.snapshot(shop.name, "c")).seq).toBe(1)
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)
it.live(backend + ": an event is reported if its step fails because another machine has ended", () =>
  Effect.gen(function* () {
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const over = new Engine.InstanceEnded({ chartName: "Shop", instanceId: "other", status: "done" })
      yield* shop.register({ timers: { Bell: () => Effect.die(over) } })
      yield* engine.start(shop.name, "a")
      yield* engine.send(shop.name, "a", write("x"), { discard: true })
      yield* Effect.sync(() => log.entries.filter(({ level }) => level === "ERROR")).pipe(
        Effect.repeat({ until: ({ length }) => length > 0, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("4 seconds"),
      )
      expect(log.entries).toMatchObject([
        {
          level: "ERROR",
          message: ["Dropped an accepted command", { _tag: "InstanceEnded", instanceId: "other" }],
          annotations: { chartName: "Shop", instanceId: "a", event: "Write" },
        },
      ])
      expect((yield* engine.snapshot(shop.name, "a")).seq).toBe(1)
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)
it.live(backend + ": each lost event is reported as itself if one error object ends several steps", () =>
  Effect.gen(function* () {
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const over = new Engine.InstanceEnded({ chartName: "Shop", instanceId: "other", status: "done" })
      yield* shop.register({ timers: { Bell: () => Effect.die(over) } })
      const lost = ["a", "b", "c", "d"]
      for (const id of [...lost, "e"]) yield* engine.start(shop.name, id)
      yield* Effect.forEach(lost, (id) => engine.send(shop.name, id, write("x"), { discard: true }), {
        concurrency: "unbounded",
      })
      const reported = Effect.sync(() =>
        log.entries
          .filter(({ level }) => level === "ERROR")
          .map(({ annotations }) => annotations.instanceId),
      )
      yield* reported.pipe(
        Effect.repeat({ until: ({ length }) => length >= 4, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("4 seconds"),
      )
      // This caller waits and gets the error, so its event is not lost. The second
      // answer comes after everything that the first one could log.
      for (let i = 0; i < 2; i++)
        expect(yield* Effect.flip(engine.send(shop.name, "e", write("x")))).toMatchObject({
          _tag: "InstanceEnded",
        })
      expect(yield* reported).toHaveLength(4)
      expect(new Set(yield* reported)).toEqual(new Set(lost))
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)
it.live(backend + ": an error that refuses every read still gets its caller an answer", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    yield* shop.register({ timers: { Bell: () => Effect.die(proxy) } })
    yield* engine.start(shop.name, "a")
    const refused = yield* Effect.flip(engine.send(shop.name, "a", write("x"))).pipe(
      Effect.timeout("3 seconds"),
    )
    expect(refused).toMatchObject({ _tag: "StepDefect" })
  }).pipe(Effect.provide(services())),
)
it.live(backend + ": a discarded message that waits keeps the error out of traces", () => {
  const spans: Tracer.NativeSpan[] = []
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  const printed: unknown[] = []
  const console = { ...globalThis.console, log: (...all: unknown[]) => void printed.push(...all) }
  return outage.pipe(
    Effect.andThen(
      Effect.sync(() => {
        expect(String(printed)).toContain("price-secret")
        expect(spans.length).toBeGreaterThan(0)
        const events = spans.flatMap((span) =>
          span.events.map(([name, , attributes]) => [name, attributes]),
        )
        expect(JSON.stringify(events)).not.toContain("secret")
      }),
    ),
    Effect.provide(services()),
    Effect.withSpan("host-request"),
    Effect.withTracer(tracer),
    Effect.provideService(Console.Console, console),
  )
})

const Pay = Activity.make("Pay", { success: Schema.Int })
const payRules = Rules.of<typeof Payment>()
class Payment extends State.Atomic<Payment>()("Payment") {
  static rules = payRules(this, ({ invoke, on }) => [invoke(Pay), on(Pay.Done)])
}
const payment = Statechart.make(Payment)

it.live(backend + ": the default parking log points to the incident without printing the defect", () => {
  const log = journal()
  const secret = "credential=parking-canary"
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* payment.register({ activities: { Pay: () => Effect.die(new Error(secret)) } })
    yield* engine.start(payment.name, "one")
    const [incident] = yield* ops.listParked(payment.name).pipe(
      Effect.repeat({
        until: ([row]) => !!row && log.about(row.incidentId).length > 0,
        schedule: Schedule.spaced("20 millis"),
      }),
      Effect.timeout("4 seconds"),
    )
    const { target, seq, incidentId, origin } = incident!
    expect(log.about(incidentId)).toMatchObject([
      {
        level: "ERROR",
        message: expect.stringContaining("StatechartOps/incident"),
        annotations: { ...target, seq, incidentId, origin },
      },
    ])
    expect(JSON.stringify(yield* ops.incident(target, incidentId))).not.toContain(secret)
  }).pipe(
    Effect.provide(services().pipe(Layer.provideMerge(log.logger))),
    Effect.tap(() => Effect.sync(() => expect(log.about(secret)).toEqual([]))),
  )
})

it.live(
  backend + ": diagnostic logging retains the incident when only a stored failure is available",
  () => {
    const log = journal()
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const { duties } = yield* driverStorage
      const target = { chartName: payment.name, instanceId: "stored" }
      yield* payment.register({ activities: { Pay: () => Effect.never } })
      yield* engine.start(payment.name, target.instanceId)
      const [job] = yield* duties
        .list(target)
        .pipe(
          Effect.repeat({ until: ([d]) => d?.status === "delivering", schedule: Schedule.spaced(20) }),
          Effect.timeout("4 seconds"),
        )
      // A persisted Fault carries evidence, without the sending worker's local exception.
      yield* (yield* Mailbox).request(target, {
        kind: "Fault",
        id: job!.id,
        attempt: job!.attempts,
        epoch: job!.claim_epoch!,
        cause: [{ kind: "Die", index: 0 }],
      })
      const [incident] = yield* ops.listParked(payment.name)
      expect(log.about(incident!.incidentId)).toMatchObject([
        {
          level: "ERROR",
          message: expect.stringContaining("StatechartOps/incident"),
          annotations: {
            ...target,
            seq: incident!.seq,
            incidentId: incident!.incidentId,
            origin: "Activity",
          },
        },
      ])
    }).pipe(Effect.provide(diagnostics().pipe(Layer.provideMerge(log.logger))))
  },
)

class Order extends State.Atomic<Order>()("Order") {
  static rules = Rules.of<typeof Order>()(this, ({ spawn }) => [spawn(payment)])
}
const order = Statechart.make(Order)

it.live(backend + ": redriving a held child failure still logs the child that sent it", () =>
  Effect.gen(function* () {
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      let repaired = false
      yield* payment.register({
        activities: { Pay: () => (repaired ? Effect.succeed(1) : boom("pay-secret")) },
      })
      yield* order.register()
      yield* engine.start(order.name, "one")
      const parked = (previous?: string) =>
        ops.listParked(order.name).pipe(
          Effect.repeat({
            until: ([row]) => !!row && row.incidentId !== previous && log.about(row.incidentId).length > 0,
            schedule: Schedule.spaced("20 millis"),
          }),
          Effect.timeout("4 seconds"),
          Effect.map((rows) => rows[0]!),
        )
      const first = yield* parked()
      const child = (yield* only(log, "pay-secret")).annotations
      expect(child).toMatchObject({ chartName: payment.name, instanceId: expect.stringMatching(/^child-/) })
      repaired = true
      // The parent's held outcome replays without starting a new Payment.
      yield* ops.redriveParked({
        target: first.target,
        expectedIncidentId: first.incidentId,
        requestId: "retry",
      })
      const second = yield* parked(first.incidentId)
      for (const incident of [first, second]) {
        expect(log.about(incident.incidentId)).toMatchObject([
          {
            annotations: {
              ...first.target,
              childChartName: payment.name,
              childInstanceId: child.instanceId,
            },
          },
        ])
      }
    }).pipe(Effect.provide(diagnostics().pipe(Layer.provideMerge(log.logger))))
  }),
)

it.live(backend + ": work that keeps failing to save is logged once while it is tried again", () =>
  Effect.gen(function* () {
    const log = journal()
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const { db } = yield* driverStorage
      let calls = 0
      yield* payment.register({
        activities: {
          Pay: () =>
            Effect.gen(function* () {
              if (++calls === 1) return boom("first-secret")
              // The second machine's incident is refused, so it cannot be recorded.
              if (calls === 2)
                yield* db.sql`CREATE UNIQUE INDEX one_incident ON ${db.table("park_incidents")}(chart_name)`
              if (calls === 5) yield* db.sql`DROP INDEX one_incident`
              return boom("pay-secret")
            }).pipe(Effect.orDie),
        },
      })
      const parked = (count: number) =>
        ops.listParked(payment.name).pipe(
          Effect.repeat({
            until: (rows) => rows.length === count,
            schedule: Schedule.spaced("50 millis"),
          }),
          Effect.timeout("15 seconds"),
        )
      yield* engine.start(payment.name, "first")
      yield* parked(1)
      yield* engine.start(payment.name, "a")
      yield* parked(2)
      yield* Effect.sleep(200)
      expect(calls).toBe(5)
      expect(log.about("pay-secret")).toMatchObject([{ message: expect.stringMatching(/run again/) }])
      expect(log.about("first-secret")).toEqual([])
      expect(log.about("StatechartOps/incident")).toHaveLength(2)
    }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
  }),
)

it.live(
  backend + ": a failure whose transaction rolls back is logged with the incident that is saved",
  () =>
    Effect.gen(function* () {
      const log = journal()
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        const store = yield* driverStorage
        const messages = yield* MessageStorage.MessageStorage
        const storage: { -readonly [K in keyof typeof messages]: (typeof messages)[K] } = messages
        const who = { chartName: payment.name, instanceId: "a" }
        const { withTransaction } = storage
        let lost: string | null | undefined
        storage.withTransaction = (body) => {
          const unit = withTransaction(
            Effect.tap(body, () =>
              Effect.gen(function* () {
                if (lost) return
                lost = (yield* Effect.orDie(store.head(who)))?.incident_id
                if (!lost) return
                return yield* Effect.die(
                  new Engine.StorageError({
                    ...who,
                    operation: "SQL/SerializationError",
                    phase: "BeforeCommit",
                    evidence: [],
                  }),
                )
              }),
            ),
          )
          // PostgreSQL already runs an aborted transaction again.
          return postgres ? unit : retryTransaction(unit)
        }
        yield* payment.register({ activities: { Pay: () => boom("rolled-back-secret") } })
        yield* engine.start(payment.name, "a")
        const [incident] = yield* ops
          .listParked(payment.name)
          .pipe(
            Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("20 millis") }),
            Effect.timeout("4 seconds"),
          )
        expect(lost).toBeTruthy()
        expect(incident!.incidentId).not.toBe(lost)
        expect(log.about("rolled-back-secret")).toEqual([])
        expect(log.about("StatechartOps/incident")).toMatchObject([
          {
            level: "ERROR",
            annotations: {
              ...who,
              incidentId: incident!.incidentId,
              origin: "Activity",
              seq: incident!.seq,
            },
          },
        ])
      }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
    }),
)

const Ask = Schema.TaggedStruct("Ask", {})
const Told = Schema.TaggedStruct("Told", {})
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = deskRules(this, ({ invoke, on }) => [invoke(Pay), on(Pay.Done), on(Ask).emit(Told)])
}
const desk = Statechart.make(Desk, { accepts: [Ask] })

for (const [work, what, original] of [
  ["Activity", "is saved without confirmation", false],
  ["Activity", "is saved without confirmation", true],
  ["notification", "is rolled back", false],
  ["Activity", "is rolled back", false],
  ["Activity", "is rolled back", true],
] as const) {
  const title = `${backend}: a failed ${work} is logged once when its incident ${what}`
  it.live(title + (original ? " with diagnostic logging" : ""), () =>
    Effect.gen(function* () {
      const log = journal()
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { db } = yield* driverStorage
        const client: { -readonly [K in keyof typeof db.sql]: (typeof db.sql)[K] } = db.sql
        const { afterCommit, withTransaction } = client
        let calls = 0
        let broken = false
        const saving = Effect.map(
          Effect.orDie(
            work === "notification"
              ? db.sql`SELECT 1 FROM ${db.table("duties")} WHERE failures>0`
              : db.sql`SELECT 1 FROM ${db.table("heads")} WHERE incident_id IS NOT NULL`,
          ),
          (rows) => rows.length > 0 && !broken,
        )
        const lose = Effect.suspend(() => {
          broken = true
          return Effect.die(new Error("connection lost"))
        })
        // Break the first transaction that saves the incident, before or just
        // after it commits. Work that was not saved succeeds the second time.
        if (what === "is rolled back")
          client.withTransaction = (body) =>
            Effect.flatMap(Effect.serviceOption(Entity.CurrentAddress), (machine) =>
              withTransaction(
                Effect.tap(body, () =>
                  Option.isNone(machine) && work !== "notification"
                    ? Effect.void
                    : Effect.flatMap(saving, (found) => (found ? lose : Effect.void)),
                ),
              ),
            )
        else
          client.afterCommit = (effect) =>
            Effect.flatMap(saving, (found) => afterCommit(found ? lose : effect))
        const once = Effect.sync(() => (++calls === 1 ? boom("restart-secret") : 1))
        yield* desk.register({
          activities: { Pay: () => (work === "Activity" ? once : Effect.never) },
          emits: { Told: () => Effect.asVoid(once) },
        })
        yield* engine.start(desk.name, "a")
        if (work === "notification") yield* engine.send(desk.name, "a", Ask.make({}))
        const entry =
          work === "Activity" && !original
            ? yield* Effect.sync(() => log.about("could not confirm")).pipe(
                Effect.repeat({ until: (entries) => entries.length > 0, schedule: Schedule.spaced(20) }),
                Effect.timeout("4 seconds"),
                Effect.map((entries) => entries[0]!),
              )
            : yield* only(log, "restart-secret")
        expect(entry.message).toMatch(
          work === "Activity" ? /could not confirm/ : /failed|saved|retry|exhausted/i,
        )
        expect(entry.annotations).toMatchObject({ chartName: "Desk", instanceId: "a" })
        expect(entry.annotations).not.toHaveProperty("incidentId")
        expect(broken).toBe(true)
      }).pipe(Effect.provide((original ? diagnostics() : services()).pipe(Layer.provideMerge(log.logger))))
      if (work === "Activity") {
        expect(log.about("could not confirm")).toMatchObject([{ level: "ERROR" }])
        if (!original) expect(log.about("restart-secret")).toEqual([])
      }
    }),
  )
}
