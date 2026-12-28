import { expect, it, vi } from "vitest"
import { Deferred, Effect, Fiber, Layer, Logger, Option, Schema } from "effect"
import { Statement } from "effect/sql"
import {
  Activity,
  Migration,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { StatechartMigration, type Storage, driverStorage } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

function until<A, E>(read: Effect.Effect<A, E>, test: (value: A) => boolean) {
  return Effect.gen(function* () {
    while (true) {
      const value = yield* read
      if (test(value)) return value
      yield* Effect.sleep(5)
    }
  })
}

const Alpha = Schema.TaggedStruct("Alpha", {})
const Beta = Schema.TaggedStruct("Beta", {})
const rules = Rules.of<typeof Notify>()
class Notify extends State.Atomic<Notify>()("Notify") {
  static rules = rules(this, ({ entry }) => [entry().emit(Alpha).emit(Beta).emit(Alpha)])
}
const notify = Statechart.make(Notify)
const target = { chartName: notify.name, instanceId: "double" }
it("retains exhausted lanes across restart and redrives each in order without parking", async () => {
  const host = () => layerSingle({ clusterPrefix: "notify_cluster" })
  await Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* Deferred.make<void>()
      const second = yield* Deferred.make<void>()
      const failed = yield* Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        const engine = yield* Engine.StatechartEngine
        const fail = (other: Deferred.Deferred<void>, self: Deferred.Deferred<void>, label: string) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(self, undefined)
            yield* Deferred.await(other)
            return yield* Effect.die(new Error(label))
          })
        yield* notify.register(
          {
            emits: { Alpha: () => fail(first, second, "alpha"), Beta: () => fail(second, first, "beta") },
          },
          { redelivery: { maxAttempts: 1 } },
        )
        yield* engine.start(notify.name, target.instanceId)
        const store = yield* driverStorage
        const rows = yield* until(
          store.duties.list(target),
          (jobs) => jobs.filter((j) => j.status === "exhausted").length === 2,
        )
        expect(rows.map((j) => [j.destination, j.status])).toEqual([
          ["Alpha", "exhausted"],
          ["Beta", "exhausted"],
          ["Alpha", "pending"],
        ])
        expect(yield* ops.listParked(notify.name)).toEqual([])
        expect((yield* engine.snapshot(notify.name, target.instanceId))._tag).toBe("Running")
        return rows
      }).pipe(Effect.provide(host()))
      const observed: string[] = []
      yield* Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        const store = yield* driverStorage
        const deliver = (value: string) =>
          Effect.sync(() => {
            observed.push(value)
          })
        yield* notify.register({ emits: { Alpha: () => deliver("a"), Beta: () => deliver("b") } })
        const a = failed[0]!.id,
          b = failed[1]!.id
        yield* Effect.flip(ops.redriveOutbox(notify.name, "another", [a]))
        yield* Effect.flip(ops.redriveOutbox(notify.name, target.instanceId, [a, "missing"]))
        expect(yield* store.duties.list(target)).toEqual(failed)
        yield* ops.redriveOutbox(notify.name, target.instanceId, [a])
        const rest = yield* until(store.duties.list(target), (jobs) => jobs.length === 1)
        expect(rest[0]?.id).toBe(b)
        expect(observed).toEqual(["a", "a"])
        yield* Effect.flip(ops.redriveOutbox(notify.name, target.instanceId, [a]))
        yield* ops.redriveOutbox(notify.name, target.instanceId, [b])
        yield* until(store.duties.list(target), (list) => !list.length)
        expect(observed).toEqual(["a", "a", "b"])
        expect(yield* ops.listParked(notify.name)).toEqual([])
      }).pipe(Effect.provide(host()))
    }).pipe(Effect.provide(database({ prefix: "notify" })), Effect.timeout("10 seconds")),
  )
}, 15000)

const Letter = Activity.make("Letter", { success: Schema.Void })
class Sender extends State.Atomic<Sender>()("Sender") {
  static rules = Rules.of<typeof Sender>()(this, ({ invoke, on }) => [invoke(Letter), on(Letter.Done)])
}
const sender = Statechart.make(Sender)
it.each([
  ["half an emoji", "job-\ud800", "job-\ufffd"],
  ["the spelling of half an emoji", "job-\\ud800", "job-\ud800"],
  ["a quote and a NUL", 'job-"\0', 'job-"'],
])(
  "keeps a request ID with %s while its redrive runs and after it",
  async (instanceId, requestId, other) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const machine = { chartName: sender.name, instanceId }
        const post = yield* Deferred.make<void>()
        let attempts = 0
        yield* sender.register({
          activities: { Letter: () => (++attempts === 1 ? Effect.die("lost") : Deferred.await(post)) },
        })
        yield* engine.start(sender.name, machine.instanceId)
        const [parked] = yield* until(ops.listParked(sender.name), (items) => items.length > 0)
        const request = { target: machine, expectedIncidentId: parked!.incidentId, requestId }
        expect(yield* ops.redriveParked(request)).toMatchObject({ requestId, outcome: "Queued" })
        expect((yield* store.head(machine))?.resolving).toBe(requestId)
        expect(yield* ops.disposition(machine, other)).toBeUndefined()
        yield* Deferred.succeed(post, undefined)
        const done = yield* until(
          ops.disposition(machine, requestId),
          (value) => value?.outcome === "ReplayCommitted",
        )
        expect(done?.requestId).toBe(requestId)
        expect(yield* ops.redriveParked(request)).toEqual(done)
        expect((yield* store.head(machine))?.resolving).toBeNull()
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: "request_c" }).pipe(
            Layer.provideMerge(database({ prefix: "request" })),
          ),
        ),
        Effect.timeout("10 seconds"),
      ),
    )
  },
  15000,
)

const Chunk = Schema.TaggedStruct("Chunk", { text: Schema.String })
const Transfer = Activity.make("Transfer", { success: Schema.Void, sends: [Chunk] })
const transferRules = Rules.of<typeof Transferring>()
class Transferring extends State.Compound<Transferring>()("Transferring", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Receiving, Received])
}
class Receiving extends State.Atomic<Receiving>()("Receiving") {
  static rules = transferRules(this, ({ invoke, on }) => [
    invoke(Transfer),
    on(Chunk).update(Transferring, ({ event, target }) => ({ text: target.text + event.text })),
    on(
      Transfer.Done,
      Received,
      Query.gen(function* () {
        return (yield* Transferring).text
      }),
    ),
  ])
}
class Received extends State.Done<Received>()("Received", Schema.String) {}
const transferring = Statechart.make(Transferring)
it("stores an Activity's event once and applies it once when the same message arrives again", async () => {
  const text = "x".repeat(1000)
  const transfer = { chartName: transferring.name, instanceId: "transfer" }
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const mailbox = yield* Mailbox
      const store = yield* driverStorage
      const resume = yield* Deferred.make<void>()
      yield* transferring.register({
        activities: {
          Transfer: ({ send }) =>
            Effect.gen(function* () {
              yield* send(Chunk.make({ text }))
              yield* Deferred.await(resume)
              yield* send(Chunk.make({ text: "y" }))
            }),
        },
      })
      yield* engine.start(transfer.chartName, transfer.instanceId)
      const before = yield* until(store.head(transfer), (head) => head?.seq === 2)
      const messages = yield* store.db.sql<{ payload: string }>`SELECT payload FROM transfer_c_messages`
      const [body, ...others] = messages
        .map((row) => (JSON.parse(row.payload) as { body?: string }).body ?? "")
        .filter((json) => json.includes(text))
      expect(others).toEqual([])
      expect(body!.split(text)).toHaveLength(2)
      const { answer } = yield* mailbox.request(transfer, JSON.parse(body!))
      expect(answer).toMatchObject({ type: "Step", outcome: "Duplicate", committed: false })
      expect(yield* store.head(transfer)).toEqual(before)
      yield* Deferred.succeed(resume, undefined)
      const done = yield* until(
        engine.snapshot(transfer.chartName, transfer.instanceId),
        (s) => s._tag !== "Running",
      )
      expect(done).toMatchObject({ _tag: "Done", result: text + "y" })
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "transfer_c" }).pipe(
          Layer.provideMerge(database({ prefix: "transfer" })),
        ),
      ),
      Effect.timeout("10 seconds"),
    ),
  )
}, 15000)

const Again = Retry.make("Again", { version: "r1" })
const childRules = Rules.of<typeof Child>()
class Child extends State.Compound<Child>()("Child") {
  static states = States.make(() => [Start, Failed])
}
class Start extends State.Atomic<Start>()("Start") {
  static rules = childRules(this, ({ always }) => [always(Failed, () => "busy")])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
const child = Statechart.make(Child)
const parentRules = Rules.of<typeof Parent>()
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [Watch, Exhausted])
}
class Watch extends State.Atomic<Watch>()("Watch") {
  static rules = parentRules(this, ({ spawn, on }) => [
    spawn(child).retry(Again),
    on(child.Error, Exhausted, ({ event }) => event.error),
  ])
}
class Exhausted extends State.Done<Exhausted>()("Exhausted", Schema.String) {}
const parent = Statechart.make(Parent)
it("lists every parked machine when a later release recorded an operation this one does not know", async () => {
  const cause = [{ kind: "Fail", index: 0, operation: "RecordedByALaterRelease" }]
  await Effect.runPromise(
    Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      const fail = () => Effect.die(new Error("no"))
      yield* sender.register({ activities: { Letter: fail } })
      yield* engine.start(sender.name, "later")
      yield* engine.start(sender.name, "ordinary")
      const parked = yield* until(ops.listParked(sender.name), (items) => items.length === 2)
      const { target, incidentId } = parked.find((item) => item.target.instanceId === "later")!
      yield* db.sql`UPDATE ${db.table("park_incidents")} SET cause_json=${JSON.stringify(cause)}
        WHERE incident_id=${incidentId}`
      const listed = yield* ops.listParked(sender.name)
      expect(listed.map((item) => item.target.instanceId).sort()).toEqual(["later", "ordinary"])
      expect((yield* ops.incident(target, incidentId))?.cause).toEqual(cause)
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "later_release_c" }).pipe(
          Layer.provideMerge(database({ prefix: "later_release" })),
        ),
      ),
    ),
  )
})

it("retries a failed child under a fresh birth and a budget owned by the parent", async () => {
  const services = layerSingle({ clusterPrefix: "child_retry_c" }).pipe(
    Layer.provideMerge(database({ prefix: "child_retry" })),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const { db } = store
      const { sql } = db
      yield* child.register()
      yield* parent.register({ retries: { Again: () => ({ times: 1 }) } })
      yield* engine.start(parent.name, "budget")
      const terminal = yield* engine.awaitTerminal(parent.name, "budget")
      expect(Option.getOrThrow(terminal.at(Exhausted)).value).toBe("busy")
      const births = yield* sql<{
        attempt: number
        child_instance: string
      }>`SELECT attempt,child_instance FROM ${db.table("births")} ORDER BY attempt`
      expect(births.map((b) => b.attempt)).toEqual([1, 2])
      expect(new Set(births.map((b) => b.child_instance)).size).toBe(2)
    }).pipe(Effect.provide(services), Effect.timeout("8 seconds")),
  )
}, 12000)

const Doomed = Activity.make("Doomed", { success: Schema.Void })
const doomRules = Rules.of<typeof Mail>()
class Mail extends State.Compound<Mail>()("Mail") {
  static states = States.make(() => [Busy, Sent])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = doomRules(this, ({ invoke, on }) => [invoke(Doomed), on(Doomed.Done, Sent)])
}
class Sent extends State.Done<Sent>()("Sent") {}
const mail = Statechart.make(Mail)
for (const interrupt of [true, false]) {
  it(
    (interrupt ? "interrupts" : "redrives") + " a failed Activity under the expected incident",
    async () => {
      const prefix = interrupt ? "park_kill" : "park_go"
      const services = layerSingle({ clusterPrefix: prefix + "c" }).pipe(
        Layer.provideMerge(database({ prefix })),
      )
      await Effect.runPromise(
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const engine = yield* Engine.StatechartEngine
          let attempts = 0
          yield* mail.register({
            activities: {
              Doomed: () => Effect.suspend(() => (++attempts === 1 ? Effect.die("failed") : Effect.void)),
            },
          })
          yield* engine.start(mail.name, prefix)
          const [entry] = yield* until(ops.listParked(mail.name), (items) => items.length === 1)
          const input = {
            target: entry!.target,
            expectedIncidentId: entry!.incidentId,
            requestId: "request",
          }
          const resolve = interrupt ? ops.interruptParked : ops.redriveParked
          yield* resolve(input)
          const result = yield* until(
            ops.disposition(input.target, input.requestId),
            (v) => !!v && v.outcome !== "Queued",
          )
          expect(result?.outcome).toBe(interrupt ? "Interrupted" : "ReplayCommitted")
          expect(yield* resolve(input)).toEqual(result)
          expect((yield* engine.snapshot(mail.name, prefix))._tag).toBe(interrupt ? "Interrupted" : "Done")
          expect(attempts).toBe(interrupt ? 1 : 2)
        }).pipe(Effect.provide(services), Effect.timeout("6 seconds")),
      )
    },
    10000,
  )
}

const Append = Schema.TaggedStruct("Append", { n: Schema.Int })
const Broken = Schema.TaggedStruct("Broken", {})
const inboxRules = Rules.of<typeof Inbox>()
let poison = true
class Inbox extends State.Atomic<Inbox>()("Inbox", {
  received: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = inboxRules(this, ({ invoke, on }) => [
    invoke(Letter),
    on(Letter.Done),
    on(Append).update(Inbox, ({ state, event }) => {
      if (event.n === 1 && poison) throw new Error("poisoned first delivery")
      return { received: state.received + event.n }
    }),
  ])
}
const inbox = Statechart.make(Inbox, { accepts: [Append] })

it("retains the failed head, drains in order and admits new mail behind the suffix", async () => {
  const services = layerSingle({ clusterPrefix: "fifo_c" }).pipe(
    Layer.provideMerge(database({ prefix: "fifo" })),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      const { sql } = store.db
      const mailbox = yield* Mailbox
      const ready = yield* RecoveryReadiness
      const recipient = { chartName: inbox.name, instanceId: "inbox" }
      const source = { chartName: "Sender", instanceId: "elsewhere" }
      const grant = yield* store.reserve(source)
      let broken = true
      poison = true
      yield* inbox.register({
        activities: { Letter: () => Effect.suspend(() => (broken ? Effect.die("paused") : Effect.void)) },
      })
      yield* engine.start(inbox.name, recipient.instanceId)
      const [first] = yield* until(ops.listParked(inbox.name), (rows) => rows.length > 0)
      // Two distinct committed sender intents, routed to one parked recipient.
      const send = (n: number) =>
        Effect.gen(function* () {
          const id = "append-" + n
          yield* store.duties.enqueue([
            {
              id,
              chart_name: source.chartName,
              instance_id: source.instanceId,
              seq: n,
              action_index: 0,
              kind: "Send",
              source: "Step",
              destination: recipient.instanceId,
              lane: null,
              next_deliver_at: null,
              payload_json: JSON.stringify({
                kind: "Send",
                target: recipient,
                address: "Append",
                event: { _tag: "Append", n },
              }),
            },
          ])
          const [job] = yield* store.duties.claim(grant, 0)
          const result = yield* mailbox.request(recipient, {
            kind: "Work",
            id,
            epoch: grant.epoch,
            attempt: job!.attempts,
          })
          expect(result.answer.type).toEqual("Deferred")
        })
      // The turns of the held deliveries. The first one is 1.
      const turns = Effect.map(
        sql<{ action_index: number }>`SELECT action_index FROM fifo_duties
        WHERE chart_name=${recipient.chartName} AND source='Held' ORDER BY action_index`,
        (rows) => rows.map((row) => row.action_index - 1000000000),
      )
      yield* send(1)
      yield* send(2)
      // Hold the suffix behind a durable eligibility condition. No wall clock
      // delay decides which mailbox entry wins.
      yield* sql`UPDATE fifo_duties SET next_deliver_at=9007199254740991 WHERE id='append-2'`
      broken = false
      yield* ops.redriveParked({
        target: recipient,
        expectedIncidentId: first!.incidentId,
        requestId: "first",
      })
      const [second] = yield* until(
        ops.listParked(inbox.name),
        (rows) => !!rows[0] && rows[0].incidentId !== first!.incidentId,
      )
      expect(second?.duties.find((j) => j.id === "append-1")?.state).toBe("Failed")
      expect(yield* turns).toEqual([1, 2])
      poison = false
      yield* ops.redriveParked({
        target: recipient,
        expectedIncidentId: second!.incidentId,
        requestId: "second",
      })
      yield* until(ops.disposition(recipient, "second"), (row) => row?.outcome === "ReplayCommitted")
      expect(yield* turns).toEqual([2])
      yield* send(3)
      const cmd = (n: number) => ({ _tag: "Append", n })
      yield* engine.send(inbox.name, "inbox", cmd(4), { discard: true, messageId: "discarded" })
      yield* until(turns, (rows) => rows.length === 3)
      const later = yield* Effect.forkChild(
        engine.send(inbox.name, "inbox", cmd(5), { messageId: "awaited" }),
      )
      yield* until(
        sql`SELECT 1 FROM fifo_c_messages WHERE processed=true AND payload LIKE '%awaited%' LIMIT 1`,
        (rows) => rows.length > 0,
      )
      const received = Effect.map(
        engine.snapshot(inbox.name, "inbox"),
        (frame) => Option.getOrThrow(frame.at(Inbox)).received,
      )
      expect(yield* received).toBe("1")
      yield* sql`UPDATE fifo_duties SET next_deliver_at=NULL WHERE id='append-2'`
      yield* ready.awaitReady
      expect((yield* Fiber.join(later)).outcome).toBe("Handled")
      expect(yield* received).toBe("12345")
      expect(yield* turns).toHaveLength(0)
      expect(yield* engine.send(inbox.name, "inbox", cmd(4), { messageId: "discarded" })).toMatchObject({
        key: "discarded",
      })
      const steps = yield* store.inspect.steps(recipient)
      const intents = steps
        .map((step) => step.provenance)
        .filter((p) => p._tag === "CommittedIntent" && p.owner.chartName === source.chartName)
      expect(intents).toHaveLength(3)
      for (const n of [1, 2, 3])
        expect(intents[n - 1]).toMatchObject({
          _tag: "CommittedIntent",
          owner: source,
          seq: n,
        })
    }).pipe(Effect.provide(services), Effect.timeout("12 seconds")),
  )
}, 15000)

const Listen = Activity.make("Listen", { success: Schema.Void })
const watchRules = Rules.of<typeof Survey>()
class Survey extends State.Compound<Survey>()("Survey") {
  static states = States.make(() => [Listening, Heard])
}
class Listening extends State.Atomic<Listening>()("Listening") {
  static rules = watchRules(this, ({ invoke, on }) => [
    invoke(Letter),
    on(Letter.Done),
    invoke(Listen),
    on(Listen.Done, Heard),
  ])
}
class Heard extends State.Done<Heard>()("Heard") {}
const survey = Statechart.make(Survey)

it("interrupts a blocked sibling when Park commits and resumes it under its original work identity", async () => {
  const services = layerSingle({ clusterPrefix: "listen_c" }).pipe(
    Layer.provideMerge(database({ prefix: "listen" })),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const started = yield* Deferred.make<void>()
      const released = yield* Deferred.make<void>()
      const attempts: string[] = []
      let broken = true
      yield* survey.register({
        activities: {
          Listen: ({ idempotencyKey }) =>
            Effect.gen(function* () {
              attempts.push(idempotencyKey)
              if (attempts.length > 1) return
              yield* Deferred.succeed(started, undefined)
              return yield* Effect.never.pipe(Effect.ensuring(Deferred.succeed(released, undefined)))
            }),
          Letter: () =>
            Effect.gen(function* () {
              yield* Deferred.await(started)
              if (broken) return yield* Effect.die("sibling")
            }),
        },
      })
      yield* engine.start(survey.name, "watch")
      const [incident] = yield* until(ops.listParked(survey.name), (r) => r.length === 1)
      expect(incident?.duties.map((d) => d.state).sort()).toEqual(["Deferred", "Failed"])
      yield* Deferred.await(released)
      broken = false
      yield* ops.redriveParked({
        target: incident!.target,
        expectedIncidentId: incident!.incidentId,
        requestId: "resume",
      })
      yield* until(ops.disposition(incident!.target, "resume"), (r) => r?.outcome === "ReplayCommitted")
      expect((yield* engine.awaitTerminal(survey.name, "watch"))._tag).toBe("Done")
      expect(attempts).toHaveLength(2)
      expect(attempts[1]).toBe(attempts[0])
    }).pipe(Effect.provide(services), Effect.timeout("6 seconds")),
  )
}, 10000)

const closingRules = Rules.of<typeof Closing>()
class Closing extends State.Compound<Closing>()("Closing") {
  static states = States.make(() => [Finishing, Finished])
}
class Finishing extends State.Atomic<Finishing>()("Finishing") {
  static rules = closingRules(this, ({ entry, always, on }) => [
    entry().emit(Broken),
    always(Finished),
    on(Append),
  ])
}
class Finished extends State.Done<Finished>()("Finished") {}
const closing = Statechart.make(Closing, { accepts: [Append] })
it("preserves the committed terminal status when redriving an exhausted emit", async () => {
  const services = layerSingle({ clusterPrefix: "finished_c" }).pipe(
    Layer.provideMerge(database({ prefix: "finished" })),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      const attempts: string[] = []
      yield* closing.register(
        {
          emits: {
            Broken: ({ idempotencyKey }) =>
              Effect.suspend(() => {
                attempts.push(idempotencyKey)
                return attempts.length === 1 ? Effect.die("failed notification") : Effect.void
              }),
          },
        },
        { redelivery: { maxAttempts: 1 } },
      )
      const request = { target: { chartName: closing.name, instanceId: "already-done" } }
      yield* engine.start(closing.name, "already-done")
      const [job] = yield* until(
        store.duties.list(request.target),
        (rows) => rows[0]?.status === "exhausted",
      )
      expect((yield* engine.snapshot(closing.name, "already-done"))._tag).toBe("Done")
      yield* ops.redriveOutbox(closing.name, "already-done", [job!.id])
      yield* until(store.duties.list(request.target), (list) => list.length === 0)
      const key = Identity.digest(job!.id)
      expect(attempts).toEqual([key, key])
      expect(yield* ops.listParked(closing.name)).toEqual([])
      expect((yield* engine.snapshot(closing.name, "already-done"))._tag).toBe("Done")
      expect(yield* store.head(request.target)).toMatchObject({ seq: 1, status: "done" })
      expect(
        yield* Effect.flip(engine.send(closing.name, "already-done", { _tag: "Append", n: 1 })),
      ).toMatchObject({ _tag: "InstanceEnded", status: "done" })
    }).pipe(Effect.provide(services), Effect.timeout("6 seconds")),
  )
}, 10000)

const Act = Schema.TaggedStruct("Act", {})
const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Atomic<Kid>()("Kid") {
  static rules = kidRules(this, ({ entry, on }) => [entry().emit(Broken), on(Act)])
}
const kid = Statechart.make(Kid, { accepts: [Act] })
const guardianRules = Rules.of<typeof Guardian>()
class Guardian extends State.Atomic<Guardian>()("Guardian") {
  static rules = guardianRules(this, ({ spawn, on }) => [spawn(kid), on(Act).send(kid.events.Act)])
}
const guardian = Statechart.make(Guardian, { accepts: [Act] })
const exhaustedChild = (store: Storage, chartName: string) => {
  const { db } = store
  return Effect.map(
    until(
      db.sql<{
        id: string
        instance_id: string
      }>`SELECT id,instance_id FROM ${db.table("duties")} WHERE chart_name=${chartName} AND status='exhausted'`,
      (rows) => rows.length > 0,
    ),
    (rows) => ({ chartName, instanceId: rows[0]!.instance_id, id: rows[0]!.id }),
  )
}
for (const interrupt of [false, true]) {
  it(
    "redrives a child notification across restart " +
      (interrupt ? "after cancellation" : "before cancellation"),
    async () => {
      const prefix = interrupt ? "stop_interrupt" : "stop_replay"
      const host = () => layerSingle({ clusterPrefix: prefix + "_c" })
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* driverStorage
          const attempts: string[] = []
          const install = Effect.gen(function* () {
            yield* kid.register(
              {
                emits: {
                  Broken: ({ idempotencyKey }) =>
                    Effect.suspend(() => {
                      attempts.push(idempotencyKey)
                      return attempts.length === 1 ? Effect.die("transient") : Effect.void
                    }),
                },
              },
              { redelivery: { maxAttempts: 1 } },
            )
            yield* guardian.register()
          })
          const request = yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const ops = yield* Engine.StatechartOps
            yield* install
            yield* engine.start(guardian.name, "owner")
            const child = yield* exhaustedChild(store, kid.name)
            expect(yield* ops.listParked(kid.name)).toEqual([])
            yield* engine.send(guardian.name, "owner", { _tag: "Act" })
            yield* until(store.head(child), (h) => h?.seq === 2)
            if (interrupt) {
              yield* engine.interrupt(guardian.name, "owner")
              yield* until(store.head(child), (h) => h?.status === "cancelled")
            }
            return child
          }).pipe(Effect.provide(host()))
          const target = request
          yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const ops = yield* Engine.StatechartOps
            yield* install
            yield* ops.redriveOutbox(kid.name, target.instanceId, [target.id])
            yield* until(store.duties.list(target), (list) => !list.length)
            if (!interrupt) yield* engine.interrupt(guardian.name, "owner")
            yield* until(store.head(target), (r) => r?.status === "cancelled")
            expect(yield* ops.listParked(kid.name)).toEqual([])
            expect(
              yield* Effect.flip(engine.send(target.chartName, target.instanceId, { _tag: "Act" })),
            ).toMatchObject({ _tag: "InstanceEnded" })
          }).pipe(Effect.provide(host()))
          yield* Effect.gen(function* () {
            yield* install
            yield* (yield* RecoveryReadiness).awaitReady
            expect(yield* store.head(target)).toMatchObject({
              status: "cancelled",
              seq: 3,
              resolving: null,
            })
            expect(attempts).toEqual([attempts[0], attempts[0]])
          }).pipe(Effect.provide(host()))
        }).pipe(Effect.provide(database({ prefix })), Effect.timeout("10 seconds")),
      )
    },
    15000,
  )
}

const postRules = Rules.of<typeof Post>()
class Post extends State.Atomic<Post>()("Post") {
  static rules = postRules(this, ({ spawn }) => [spawn(inbox)])
}
const post = Statechart.make(Post)
it("cancels a child after a discarded event commits", async () => {
  const errors: string[] = []
  const logger = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      if (logLevel === "Error") errors.push(String(message))
    }),
  ]).pipe(Layer.fresh)
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      yield* inbox.register({ activities: { Letter: () => Effect.never } })
      yield* post.register()
      yield* engine.start(post.name, "one")
      const { db } = store
      const [row] = yield* until(
        db.sql<{
          instance_id: string
        }>`SELECT instance_id FROM ${db.table("heads")} WHERE chart_name=${inbox.name}`,
        (rows) => !!rows.length,
      )
      const target = { chartName: inbox.name, instanceId: row!.instance_id }
      // A busy child still consumes an accepted event before its parent leaves.
      yield* engine.send(inbox.name, target.instanceId, { _tag: "Append", n: 2 }, { discard: true })
      yield* until(store.head(target), (h) => h?.seq === 2)
      yield* engine.interrupt(post.name, "one")
      yield* until(store.head(target), (row) => row?.status === "cancelled")
      expect(yield* ops.listParked(inbox.name)).toEqual([])
      // The machine has ended, so nobody needs to hear of its last event.
      expect(errors.filter((message) => message.includes("Dropped"))).toEqual([])
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "left_c" }).pipe(
          Layer.provideMerge(database({ prefix: "left" })),
          Layer.provideMerge(logger),
        ),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)

const Report = Schema.TaggedStruct("Report", { n: Schema.Int })
const reporterRules = Rules.of<typeof Reporter>()
class Reporter extends State.Atomic<Reporter>()("Reporter") {
  static rules = reporterRules(this, ({ entry }) => [
    entry()
      .emit(Report, () => ({ n: 1 }))
      .emit(Report, () => ({ n: 2 }))
      .emit(Report, () => ({ n: 3 })),
  ])
}
const reporter = Statechart.make(Reporter)
const refused = new Set<number>()
const ledgerRules = Rules.of<typeof Ledger>()
class Ledger extends State.Atomic<Ledger>()("Ledger", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = ledgerRules(this, ({ spawn, on }) => [
    spawn(reporter),
    on(reporter.emits.Report).update(Ledger, ({ state, event }) => {
      if (refused.has(event.n)) throw new Error("cannot apply " + event.n)
      return { log: state.log + event.n }
    }),
  ])
}
const ledger = Statechart.make(Ledger)
it("keeps held deliveries in order when a later one fails after an earlier one succeeds", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      const owner = { chartName: ledger.name, instanceId: "one" }
      refused.add(1).add(2)
      yield* reporter.register()
      yield* ledger.register()
      yield* engine.start(ledger.name, "one")
      yield* until(store.duties.list(owner), (jobs) => jobs.filter((j) => j.source === "Held").length === 3)
      let expectedIncidentId = ""
      for (const n of [1, 2]) {
        const [incident] = yield* until(
          ops.listParked(ledger.name),
          (rows) => !!rows[0] && rows[0].incidentId !== expectedIncidentId,
        )
        expectedIncidentId = incident!.incidentId
        refused.delete(n)
        yield* ops.redriveParked({ target: owner, expectedIncidentId, requestId: "retry-" + n })
      }
      yield* until(ops.disposition(owner, "retry-2"), (d) => d?.outcome === "ReplayCommitted")
      yield* until(store.duties.list(owner), (jobs) => !jobs.length)
      expect(Option.getOrThrow((yield* engine.snapshot(ledger.name, "one")).at(Ledger)).log).toBe("123")
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "reheld_c" }).pipe(Layer.provideMerge(database({ prefix: "reheld" }))),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)

const Ping = Schema.TaggedStruct("Ping", {})
const Progress = Schema.TaggedStruct("Progress", {})
const Upload = Activity.make("Upload", { success: Schema.Void, sends: [Progress] })
const Silence = Timer.relative("Silence")
const uploadRules = Rules.of<typeof Uploads>()
class Uploads extends State.Compound<Uploads>()("Uploads") {
  static states = States.make(() => [Uploading, GaveUp])
  static rules = uploadRules(this, ({ spawn, on }) => [spawn(reporter), on(reporter.emits.Report)])
}
class Uploading extends State.Compound<Uploading>()("Uploading") {
  static states = States.make(() => [Quiet, Moving])
  static rules = uploadRules(this, ({ invoke, on }) => [invoke(Upload), on(Upload.Done, GaveUp)])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = uploadRules(this, ({ on }) => [on(Progress, Moving)])
}
class Moving extends State.Atomic<Moving>()("Moving") {
  static rules = uploadRules(this, ({ arm, on }) => [
    arm(Silence),
    on(Silence.Done, GaveUp).when(() => {
      if (refused.has(0)) throw new Error("cannot give up")
      return true
    }),
    on(Silence.Done),
  ])
}
class GaveUp extends State.Atomic<GaveUp>()("GaveUp") {
  static rules = uploadRules(this, ({ on }) => [on(Ping)])
}
const uploads = Statechart.make(Uploads, { accepts: [Ping] })
const schedule = "shift".repeat(500)
const shiftRules = Rules.of<typeof Shift>()
class Shift extends State.Compound<Shift>()("Shift", {
  schedule: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(schedule))),
}) {
  static states = States.make(() => [Ready, Open, Closed])
  static rules = shiftRules(this, ({ spawn }) => [spawn(reporter)])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = shiftRules(this, ({ on }) => [
    on(reporter.emits.Report, Open).when(({ event }) => {
      if (refused.has(event.n)) throw new Error("cannot apply " + event.n)
      return true
    }),
  ])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = shiftRules(this, ({ arm, on }) => [
    arm(Silence),
    on(Silence.Done, Closed),
    on(reporter.emits.Report, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = shiftRules(this, ({ on }) => [on(Ping)])
}
const shift = Statechart.make(Shift, { accepts: [Ping] })
/** Hold a timer that fired while the second delivery ahead of it waits. */
const heldTimer = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  const store = yield* driverStorage
  const { sql } = store.db
  const duties = store.db.table("duties")
  const owner = { chartName: shift.name, instanceId: "one" }
  const held = Effect.map(store.duties.list(owner), (jobs) => jobs.filter((j) => j.source === "Held"))
  refused.add(1)
  yield* reporter.register()
  yield* shift.register({ timers: { Silence: () => 1 } })
  yield* engine.start(shift.name, "one")
  yield* until(held, (jobs) => jobs.length === 3)
  // The first delivery arms the timer. Keep the second waiting until it fires.
  yield* sql`UPDATE ${duties} SET next_deliver_at=9007199254740991
    WHERE id=(SELECT id FROM ${duties} WHERE source='Held' ORDER BY action_index LIMIT 1 OFFSET 1)`
  const [incident] = yield* until(ops.listParked(shift.name), (rows) => rows.length > 0)
  refused.delete(1)
  yield* ops.redriveParked({
    target: owner,
    expectedIncidentId: incident!.incidentId,
    requestId: "retry",
  })
  yield* until(held, (jobs) => jobs.some((j) => j.kind === "Timer"))
  const drain = Effect.gen(function* () {
    yield* sql`UPDATE ${duties} SET next_deliver_at=NULL WHERE source='Held'`
    yield* (yield* RecoveryReadiness).awaitReady
    yield* until(store.duties.list(owner), (jobs) => !jobs.length)
    return yield* engine.send(shift.name, "one", Ping.make({}))
  })
  return { sql, owner, held, drain }
})
it("frees the queue when a held delivery retires a timer behind it", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { drain } = yield* heldTimer
      expect((yield* drain).outcome).toBe("Handled")
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "tickets_c" }).pipe(
          Layer.provideMerge(database({ prefix: "tickets" })),
        ),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)
for (const action of ["cancel", "retain"]) {
  it(
    "migrates a machine to " + action + " a timer that is held behind other deliveries",
    async () => {
      const prefix = "timer_" + action
      await Effect.runPromise(
        Effect.gen(function* () {
          const { sql, owner, held, drain } = yield* heldTimer
          const cancel = action === "cancel"
          const revised = schedule + action
          const declaration = Migration.make({
            from: shift,
            to: shift,
            migrationId: action,
            rejection: Schema.Never,
            migrate: (source) => {
              expect(source.snapshot.data[0]).toMatchObject({ schedule })
              const timer = Option.getOrThrow(source.timer(Silence))
              return shift.restore({
                _tag: "Running",
                configuration: [new Shift({ schedule: revised }), cancel ? new Closed() : new Open()],
                dispositions: [
                  cancel ? Migration.cancel(timer) : Migration.retain(timer, Silence),
                  Migration.retain(Option.getOrThrow(source.child(reporter)), reporter),
                ],
              })
            },
          })
          const { instanceId } = owner
          expect(yield* StatechartMigration.migrate({ declaration, instanceId })).toMatchObject({
            _tag: "Migrated",
          })
          const kinds = ["ChildEmit", "ChildEmit", ...(cancel ? [] : ["Timer"])]
          const fields = sql`SELECT value_json FROM ${sql(prefix + "_head_fields")}`
          expect(yield* fields).toEqual([{ value_json: JSON.stringify(revised) }])
          expect((yield* held).map((job) => job.kind).sort()).toEqual(kinds)
          expect((yield* drain).outcome).toBe("Handled")
          expect((yield* (yield* driverStorage).head(owner))?.head_json).toContain(revised)
        }).pipe(
          Effect.provide(
            layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }))),
          ),
          Effect.timeout("8 seconds"),
        ),
      )
    },
    12000,
  )
}
/** Park an upload once it is ready and redrive it. The second attempt never finishes. */
const redriven = (
  attempt: (
    progress: Effect.Effect<unknown, Engine.MalformedEvent>,
  ) => Effect.Effect<never, Engine.MalformedEvent>,
  ready: Effect.Effect<unknown> = Effect.void,
) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    let runs = 0
    yield* reporter.register()
    yield* uploads.register({
      timers: { Silence: () => 50 },
      activities: {
        Upload: ({ send }) =>
          Effect.suspend(() => {
            if (++runs === 1) return Effect.andThen(ready, Effect.die("network"))
            return attempt(send(Progress.make({})))
          }),
      },
    })
    yield* engine.start(uploads.name, "one")
    const [incident] = yield* until(ops.listParked(uploads.name), (rows) => rows.length === 1)
    const { target: owner, incidentId: expectedIncidentId } = incident!
    const retry = { target: owner, expectedIncidentId, requestId: "retry" }
    expect(yield* ops.redriveParked(retry)).toMatchObject({ outcome: "Queued" })
    return { engine, ops, owner, retry }
  })
it("ends a redrive when a timer retires the work it selected", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { engine, ops, owner, retry } = yield* redriven(Effect.andThen(Effect.never))
      const done = yield* until(ops.disposition(owner, "retry"), (d) => d?.outcome !== "Queued")
      expect(done).toMatchObject({ outcome: "ReplayCommitted", pending: [] })
      expect((yield* engine.send(uploads.name, "one", Ping.make({}))).outcome).toBe("Handled")
      expect(yield* ops.redriveParked(retry)).toEqual(done)
    }).pipe(
      Effect.provide(
        // The timer's own wake-up has to do it, not a later scan for forgotten work.
        layerSingle({ clusterPrefix: "retired_c", recoveryIntervalMillis: 60_000 }).pipe(
          Layer.provideMerge(database({ prefix: "retired" })),
        ),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)
it("interrupts a machine while the Activity it retried is still running", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const stopped = yield* Deferred.make<void>()
      const { engine, ops, owner, retry } = yield* redriven(() =>
        Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
          Effect.ensuring(Deferred.succeed(stopped, undefined)),
        ),
      )
      yield* Deferred.await(started)
      const again = { ...retry, requestId: "again" }
      expect((yield* Effect.flip(ops.redriveParked(again)))._tag).toBe("ParkIncidentConflict")
      expect(yield* ops.interruptParked({ ...retry, requestId: "stop" })).toMatchObject({
        outcome: "Interrupted",
      })
      yield* Deferred.await(stopped)
      expect(yield* ops.disposition(owner, "retry")).toMatchObject({ outcome: "Superseded", pending: [] })
      expect((yield* engine.snapshot(uploads.name, "one"))._tag).toBe("Interrupted")
      expect(yield* ops.listParked(uploads.name)).toEqual([])
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "hung_c" }).pipe(Layer.provideMerge(database({ prefix: "hung" }))),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)

/** Delay some duties, as a full batch or a slow recipient would. */
function delay(store: Storage, kinds: readonly string[]) {
  const { duties, db } = store
  const enqueue = duties.enqueue.bind(duties)
  const later = 9007199254740991
  const spy = vi
    .spyOn(duties, "enqueue")
    .mockImplementation((rows) =>
      enqueue(rows.map((row) => (kinds.includes(row.kind) ? { ...row, next_deliver_at: later } : row))),
    )
  return Effect.suspend(() => {
    spy.mockRestore()
    return db.sql`UPDATE ${db.table("duties")} SET next_deliver_at=NULL WHERE next_deliver_at=${later}`
  })
}
/** Run a redriven upload while three older deliveries are held. */
const behind = Effect.gen(function* () {
  const store = yield* driverStorage
  const release = delay(store, ["ChildEmit"])
  const go = yield* Deferred.make<void>()
  // A machine that parks before its child is born starts it after the redrive,
  // which here waits for the child's deliveries.
  const reports = store.db.sql`SELECT id FROM ${store.db.table("duties")} WHERE kind='ChildEmit'`
  const upload = yield* redriven(
    (progress) => Deferred.await(go).pipe(Effect.andThen(progress), Effect.andThen(Effect.never)),
    Effect.orDie(until(reports, (rows) => rows.length === 3)),
  )
  yield* release
  yield* (yield* RecoveryReadiness).awaitReady
  const jobs = store.duties.list(upload.owner)
  yield* until(jobs, (rows) => rows.filter((j) => j.source === "Held").length === 3)
  const drain = Effect.gen(function* () {
    yield* until(jobs, (rows) => !rows.length)
    return yield* upload.engine.send(uploads.name, "one", Ping.make({}))
  })
  return { ...upload, store, drain, proceed: Deferred.succeed(go, undefined) }
})
it("redrives a timer that failed while older deliveries were held", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      refused.add(0)
      const { ops, owner, retry, proceed, drain } = yield* behind
      yield* proceed
      const [incident] = yield* until(
        ops.listParked(uploads.name),
        ([row]) => !!row && row.incidentId !== retry.expectedIncidentId,
      )
      refused.delete(0)
      yield* ops.redriveParked({
        target: owner,
        expectedIncidentId: incident!.incidentId,
        requestId: "timer",
      })
      yield* until(ops.disposition(owner, "timer"), (d) => d?.outcome === "ReplayCommitted")
      expect((yield* drain).outcome).toBe("Handled")
    }).pipe(
      Effect.ensuring(Effect.sync(() => refused.delete(0))),
      Effect.provide(
        layerSingle({ clusterPrefix: "behind_c" }).pipe(Layer.provideMerge(database({ prefix: "behind" }))),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)
it("does not read held deliveries again on each event of a running redrive", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { ops, owner, store, proceed, drain, retry } = yield* behind
      // Repeating a pending request checks for completion. Only admission
      // needs the owner's hydrated checkpoint.
      const head = vi.spyOn(store, "head")
      expect((yield* ops.redriveParked(retry)).outcome).toBe("Queued")
      expect(
        head.mock.calls.filter(([who]) => who.chartName === owner.chartName).map(([, lock]) => lock),
      ).toEqual(["write"])
      head.mockRestore()
      const list = vi.spyOn(store.duties, "list")
      yield* proceed
      yield* until(ops.disposition(owner, "retry"), (d) => d?.outcome === "ReplayCommitted")
      expect(list).not.toHaveBeenCalled()
      list.mockRestore()
      expect((yield* drain).outcome).toBe("Handled")
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "reread_c" }).pipe(Layer.provideMerge(database({ prefix: "reread" }))),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)
it.skipIf(postgres)("looks up a redrive in live work without SQLite statistics", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const grant = yield* store.reserve({ chartName: "Inbox", instanceId: "one" })
      yield* sql`UPDATE resolving_heads SET status='parked', incident_id='i', resolving='"retry"'`
      // Explain the real claim before ANALYZE. Sorting the live candidates is fine.
      const lookups = new Map<string, readonly unknown[]>()
      const capture = Statement.CurrentTransformer.of((statement) =>
        Effect.sync(() => {
          const [text, values] = statement.compile()
          if (text.startsWith("SELECT id,kind")) lookups.set(text, values)
          return statement
        }),
      )
      yield* store.duties.claim(grant, 0).pipe(Effect.provideService(Statement.CurrentTransformer, capture))
      expect(lookups.size).toBe(1)
      for (const [text, values] of lookups) {
        const plan = yield* sql.unsafe<{ detail: string }>("EXPLAIN QUERY PLAN " + text, values)
        const details = plan.map((row) => row.detail).join("\n")
        expect(details).toMatch(/SEARCH .* USING .*INDEX resolving_live_work/)
      }
    }).pipe(Effect.provide(database({ prefix: "resolving" }))),
  )
})
it.skipIf(postgres)(
  "finds the next held delivery without sorting the whole queue on SQLite",
  async () => {
    const lookups = new Map<string, readonly unknown[]>()
    const capture = Statement.CurrentTransformer.of((statement) =>
      Effect.sync(() => {
        const [text, values] = statement.compile()
        if (/^(SELECT\s+(\(SELECT id|id,kind|action_index)|DELETE).*source='Held'/s.test(text))
          lookups.set(text, values)
        return statement
      }),
    )
    await Effect.runPromise(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const { sql } = store.db
        const duties = store.db.table("duties")
        const owner = { chartName: inbox.name, instanceId: "one" }
        poison = false
        yield* inbox.register({ activities: { Letter: () => Effect.void } })
        yield* engine.start(inbox.name, "one")
        yield* until(store.duties.list(owner), (jobs) => !jobs.length)
        yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10000)
        INSERT INTO ${duties}(id,chart_name,instance_id,seq,action_index,kind,source,destination,lane,
          payload_json,status,next_deliver_at)
        SELECT 'held-'||i,${owner.chartName},${owner.instanceId},1,1000000000+i,'Send','Held','one','deferred',
          '{}','pending',9007199254740991 FROM n`
        yield* sql`ANALYZE`
        yield* engine.send(inbox.name, "one", Append.make({ n: 2 }), { discard: true })
        // They admit the send, choose its place, work off the line, and choose what to run.
        yield* until(
          Effect.sync(() => lookups.size),
          (size) => size === 4,
        )
        for (const [text, values] of lookups) {
          const plan = yield* sql.unsafe<{ detail: string }>("EXPLAIN QUERY PLAN " + text, values)
          const details = plan.map((row) => row.detail).join("\n")
          expect(details).toMatch(/USING .*INDEX lookup_held /)
          expect(details).not.toMatch(/TEMP B-TREE|SCAN lookup_duties/)
        }
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: "lookup_c" }).pipe(
            Layer.provideMerge(database({ prefix: "lookup" })),
          ),
        ),
        Effect.provideService(Statement.CurrentTransformer, capture),
        Effect.timeout("8 seconds"),
      ),
    )
  },
  12000,
)
const courierRules = Rules.of<typeof Courier>()
class Courier extends State.Atomic<Courier>()("Courier") {
  static rules = courierRules(this, ({ entry }) => [
    entry()
      .emit(Report, () => ({ n: 1 }))
      .emit(Broken),
  ])
}
const briefRules = Rules.of<typeof Brief>()
class Brief extends State.Compound<Brief>()("Brief") {
  static states = States.make(() => [Telling, Told])
}
class Telling extends State.Atomic<Telling>()("Telling") {
  static rules = briefRules(this, ({ entry, always }) => [
    entry()
      .emit(Report, () => ({ n: 1 }))
      .emit(Broken),
    always(Told),
  ])
}
class Told extends State.Done<Told>()("Told") {}
const courier = Statechart.make(Courier)
const brief = Statechart.make(Brief)
const text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", { running: text, finished: text }) {
  static rules = deskRules(this, ({ spawn, on }) => [
    spawn(courier),
    spawn(brief),
    on(courier.emits.Report).update(Desk, ({ state }) => ({ running: state.running + "report, " })),
    on(courier.Defect).update(Desk, ({ state }) => ({ running: state.running + "interrupted" })),
    on(brief.emits.Report).update(Desk, ({ state }) => ({ finished: state.finished + "report, " })),
    on(brief.Done).update(Desk, ({ state }) => ({ finished: state.finished + "done" })),
  ])
}
const desk = Statechart.make(Desk)
it("delivers subscribed reports and completion despite exhausted child notifications", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      const resume = delay(store, ["ChildEmit", "ChildOutcome"])
      let broken = true
      const emits = { Broken: () => Effect.suspend(() => (broken ? Effect.die("mail") : Effect.void)) }
      yield* courier.register({ emits }, { redelivery: { maxAttempts: 1 } })
      yield* brief.register({ emits }, { redelivery: { maxAttempts: 1 } })
      yield* desk.register()
      yield* engine.start(desk.name, "desk")
      const children = yield* Effect.forEach([courier.name, brief.name], (name) =>
        exhaustedChild(store, name),
      )
      yield* resume
      const heard = yield* until(
        Effect.map(engine.snapshot(desk.name, "desk"), (frame) => Option.getOrThrow(frame.at(Desk))),
        (data) => data.running === "report, " && data.finished.endsWith("done"),
      )
      expect(heard).toMatchObject({ running: "report, ", finished: "report, done" })
      broken = false
      for (const child of children) {
        yield* ops.redriveOutbox(child.chartName, child.instanceId, [child.id])
        yield* until(store.duties.list(child), (jobs) => !jobs.length)
        expect(yield* ops.listParked(child.chartName)).toEqual([])
      }
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "heard_c" }).pipe(Layer.provideMerge(database({ prefix: "heard" }))),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Shared = Pool.slot("Shared")
class Bank extends State.Atomic<Bank>()("Bank") {
  static rules = Rules.of<typeof Bank>()(this, ({ provide }) => [provide(Pool, { capacity: 1 })])
}
const bank = Statechart.make(Bank)
const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ slot: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const borrowerRules = Rules.of<typeof Borrower>()
class Borrower extends State.Atomic<Borrower>()("Borrower") {
  static rules = borrowerRules(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ slot: Pool.acquire("k") })).using(Shared),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const borrower = Statechart.make(Borrower)
const pool = bank.resource(Pool)
it("keeps a grant fenced until the previous release is redriven", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      const holding = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const waiting = yield* Deferred.make<void>()
      let broken = true
      const binding = Pool.of({
        acquire: ({ key }) => Effect.succeed(key),
        release: () => Effect.void,
        releaseGrant: () => Effect.suspend(() => (broken ? Effect.die("cleanup") : Effect.void)),
      })
      yield* bank
        .register(undefined, { access: [pool.authorize({ input: () => true })] })
        .pipe(Effect.provide(Pool.toLayer(binding)))
      yield* borrower.register(
        {
          activities: {
            Borrow: ({ meta }) =>
              meta.instanceId === "first"
                ? Effect.andThen(Deferred.succeed(holding, undefined), Deferred.await(finish))
                : Effect.asVoid(Deferred.succeed(waiting, undefined)),
          },
        },
        { slots: { Shared: pool.instance(Statechart.id("bank")) }, redelivery: { maxAttempts: 1 } },
      )
      yield* engine.start(bank.name, "bank")
      yield* engine.start(borrower.name, "first")
      yield* Deferred.await(holding)
      yield* engine.start(borrower.name, "second")
      const resume = delay(store, ["Wake"])
      yield* Deferred.succeed(finish, undefined)
      const owner = { chartName: borrower.name, instanceId: "first" }
      const jobs = yield* until(store.duties.list(owner), (rows) =>
        rows.some((d) => d.kind === "Release" && d.status === "exhausted"),
      ).pipe(Effect.timeout("3 seconds"))
      expect(jobs.map((d) => d.kind).sort()).toEqual(["Release", "Wake"])
      expect(yield* ops.listParked(borrower.name)).toEqual([])
      broken = false
      yield* resume
      yield* (yield* Mailbox).wake(owner)
      yield* until(store.duties.list(owner), (rows) => !rows.some((d) => d.kind === "Wake"))
      expect(yield* Deferred.isDone(waiting)).toBe(false)
      yield* ops.redriveOutbox(borrower.name, owner.instanceId, [
        jobs.find((d) => d.kind === "Release")!.id,
      ])
      yield* Deferred.await(waiting)
      yield* until(store.duties.list(owner), (rows) => !rows.length)
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "woken_c" }).pipe(Layer.provideMerge(database({ prefix: "woken" }))),
      ),
      Effect.timeout("8 seconds"),
    ),
  )
}, 12000)
