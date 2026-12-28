import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Layer, Schedule, Schema, SchemaGetter } from "effect"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { journal } from "../../motive/test/author-errors.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const backend = postgres ? "PostgreSQL" : "SQLite"
let serial = 0
const services = () => {
  const prefix = "mc_delivery_" + ++serial
  return layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
    Layer.provideMerge(database({ prefix })),
  )
}
let encoded = 0
const Text = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((text: string) => text),
    encode: SchemaGetter.transform((text: string) => {
      encoded++
      return text
    }),
  }),
)
const Note = Schema.TaggedStruct("Note", { prefix: Text, ast: Schema.String })
const Leave = Schema.TaggedStruct("Leave", {})
const Work = Activity.make("Work", { success: Schema.Void, sends: [Note], emits: [Note] })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Open, Shut])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Work),
    on(Note).update(Desk, ({ target, event }) => ({ log: target.log + event.prefix + event.ast })),
    on(Work.Done, Shut),
    on(Leave, Shut),
  ])
}
class Shut extends State.Done<Shut>()("Shut") {}
const desk = Statechart.make(Desk, { accepts: [Leave] })
const id = "one"
const note = Note.make({ prefix: "a", ast: "b" })
const finished = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(desk.name, id)
  const done = yield* engine
    .snapshot(desk.name, id)
    .pipe(
      Effect.repeat({ until: (s) => s._tag === "Done", schedule: Schedule.spaced("20 millis") }),
      Effect.timeout("6 seconds"),
    )
  return done.states[0]
})

for (const kind of ["send", "emit"] as const)
  for (const fault of ["outage", "lost confirmation"] as const)
    it.live(backend + " recovers an Activity " + kind + " during " + fault, () => {
      const log = journal()
      return Effect.gen(function* () {
        const store = yield* driverStorage
        const commit = store.commit.bind(store)
        const sql: { -readonly [K in keyof typeof store.db.sql]: (typeof store.db.sql)[K] } = store.db.sql
        const after = sql.afterCommit
        let tries = 0
        let runs = 0
        let answered = 0
        let emitted = 0
        encoded = 0
        store.commit = (who, change) => {
          const event = change.step.event_json
          if (kind === "send" ? event !== JSON.stringify(note) : !event.includes('"ActivityEmit"'))
            return commit(who, change)
          tries++
          if (fault === "outage" && tries <= 2)
            return Effect.fail(
              new Engine.StorageError({
                ...who,
                operation: "commit",
                phase: "BeforeCommit",
                evidence: [],
              }),
            )
          if (fault === "lost confirmation" && tries === 1) {
            // Save the transaction but omit the local Decision it would give the worker.
            return Effect.flatMap(Effect.serviceOption(sql.transactionService), (saving) => {
              sql.afterCommit = (effect) =>
                Effect.flatMap(Effect.serviceOption(sql.transactionService), (current) =>
                  saving._tag === "Some" && current._tag === "Some" && current.value === saving.value
                    ? Effect.void
                    : after(effect),
                )
              return commit(who, change)
            })
          }
          return commit(who, change)
        }
        yield* desk.register({
          activities: {
            Work: ({ send, emit }) =>
              Effect.gen(function* () {
                if (++runs === 1) {
                  if (kind === "send") yield* send(note)
                  else yield* emit(note)
                  answered++
                }
                yield* send(Note, { prefix: "c", ast: "d" })
              }),
          },
          emits: {
            Note: () =>
              Effect.sync(() => {
                emitted++
              }),
          },
        })
        const last = yield* finished
        expect(yield* (yield* Engine.StatechartOps).listParked(desk.name)).toEqual([])
        const restart = kind === "send" && fault === "lost confirmation"
        expect(runs).toBe(restart ? 2 : 1)
        expect(answered).toBe(restart ? 0 : 1)
        expect(tries).toBe(fault === "outage" ? 3 : 1)
        expect(last).toMatchObject({ log: kind === "send" ? "abcd" : "cd" })
        if (kind === "emit") {
          yield* Effect.sync(() => emitted).pipe(
            Effect.repeat({ until: (n) => n > 0, schedule: Schedule.spaced("10 millis") }),
            Effect.timeout("3 seconds"),
          )
          expect(emitted).toBe(1)
        }
        expect(encoded).toBe(2)
        expect(log.about("DeliveryGap")).toEqual([])
        expect(log.about("waiting to deliver")).toMatchObject([{ level: "WARN" }])
      }).pipe(Effect.provide(services().pipe(Layer.provideMerge(log.logger))))
    })

it.live(backend + " refuses Activity messages inside a transaction before encoding or waiting", () =>
  Effect.gen(function* () {
    const { sql } = (yield* driverStorage).db
    const errors: unknown[] = []
    encoded = 0
    yield* desk.register({
      activities: {
        Work: ({ send, emit }) =>
          Effect.gen(function* () {
            for (const message of [Effect.asVoid(send(note)), send(note, { discard: true }), emit(note)]) {
              const answer = yield* Effect.exit(sql.withTransaction(message))
              if (Exit.isFailure(answer)) errors.push(Cause.squash(answer.cause))
            }
            yield* send(note)
          }),
      },
    })
    expect(yield* finished).toMatchObject({ log: "ab" })
    expect(errors).toHaveLength(3)
    for (const error of errors)
      expect(error).toMatchObject({
        _tag: "RequestRoutingUnavailable",
        operation: "AwaitedPacketDuringTransaction",
      })
    expect(encoded).toBe(1)
  }).pipe(Effect.provide(services())),
)

for (const end of ["leave", "interrupt"])
  it.live(backend + " stops retrying a blocked message on " + end, () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const store = yield* driverStorage
      const commit = store.commit.bind(store)
      const refused = yield* Deferred.make<void>()
      const stopped = yield* Deferred.make<void>()
      let calls = 0
      store.commit = (who, change) => {
        if (change.step.event_json !== JSON.stringify(note)) return commit(who, change)
        calls++
        return Effect.andThen(
          Deferred.succeed(refused, undefined),
          Effect.fail(
            new Engine.StorageError({ ...who, operation: "commit", phase: "BeforeCommit", evidence: [] }),
          ),
        )
      }
      yield* desk.register({
        activities: {
          Work: ({ send }) =>
            send(note).pipe(
              Effect.asVoid,
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            ),
        },
      })
      yield* engine.start(desk.name, id)
      yield* Deferred.await(refused)
      if (end === "leave") yield* engine.send(desk.name, id, Leave.make({}))
      else yield* engine.interrupt(desk.name, id)
      yield* Deferred.await(stopped)
      const total = calls
      yield* Effect.sleep(200)
      expect(calls).toBe(total)
      expect(yield* (yield* Engine.StatechartOps).listParked(desk.name)).toEqual([])
    }).pipe(Effect.provide(services()), Effect.timeout("6 seconds")),
  )
