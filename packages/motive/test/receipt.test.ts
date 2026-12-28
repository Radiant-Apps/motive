import { expect, it } from "@effect/vitest"
import {
  Cause,
  Stream,
  Scheduler,
  Deferred,
  Effect,
  Fiber,
  Option,
  PrimaryKey,
  Schema,
  SchemaGetter,
} from "effect"
import * as Diary from "../src/Diary.js"
import { TestClock } from "effect/testing"
import {
  Namespace,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  View,
} from "@radiantops/motive"

class Submit
  extends Schema.TaggedClass<Submit, { readonly brand: unique symbol }>()("Submit", {
    id: Schema.NonEmptyString,
    edit: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const Legal = Namespace.make("Legal", [Submit])
const Editorial = Namespace.make("Editorial", [Submit])
const append = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = append(this, ({ on }) => [
    on(Legal.Submit).update(Desk, ({ event, target }) => ({ text: target.text + event.edit })),
    on(Editorial.Submit).update(Desk, ({ event, target }) => ({
      text: target.text + "(" + event.edit + ")",
    })),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Legal, Editorial] })
const text = desk.select(
  Query.gen(function* () {
    return (yield* Desk).text
  }),
)
const remote = View.make(desk)
  .withSend([Legal.Submit, Editorial.Submit])
  .withView("text", text, { schema: Schema.String, error: Schema.Never })
it.effect(
  "recover the original position of A after B, distinguish conflicting bytes and expire even after pruning",
  () =>
    Effect.gen(function* () {
      yield* desk.register()
      const id = Statechart.id("lost")
      const client = (yield* desk.client)(id)
      yield* client.start()
      const editor = yield* View.client(remote, "lost")
      const A = { id: "one", edit: "A" }
      const first = yield* editor.send.Legal.Submit(A)
      const second = yield* editor.send.Legal.Submit({ id: "two", edit: "B" })
      expect(first.position.seq).toBe(2)
      expect((yield* client.timeline()).entries.map((row) => row.seq)).toEqual([3])
      expect(yield* editor.send.Legal.Submit({ edit: "A", id: "one" })).toEqual(first)
      expect((yield* Effect.flip(editor.send.Legal.Submit({ id: "one", edit: "B" })))._tag).toBe("Conflict")
      expect(yield* editor.read("text", { after: second.position })).toEqual(Option.some("AB"))
      const twin = yield* editor.send.Editorial.Submit(A)
      expect(twin.position.seq).toBe(4)
      yield* TestClock.adjust(100)
      expect((yield* Effect.flip(client.send.Legal.Submit(A)))._tag).toBe("ReceiptExpired")
      expect(yield* editor.read("text")).toEqual(Option.some("AB(A)"))
      expect((yield* client.snapshot).seq).toBe(4)
    }).pipe(Effect.provide(Engine.layerMemoryWith({ receiptLifetimeMillis: 100, timelineRetention: 1 }))),
)
it.effect("concurrent duplicate sends retain one decision per instance, including discard admission", () =>
  Effect.gen(function* () {
    yield* desk.register()
    for (const name of ["a", "b"]) {
      const c = (yield* desk.client)(Statechart.id(name))
      const command = { id: "same", edit: "A" }
      yield* c.send.Legal.Submit(command, { discard: true })
      const results = yield* Effect.all(
        Array.from({ length: 64 }, () => c.send.Legal.Submit(command)),
        { concurrency: "unbounded" },
      )
      yield* TestClock.adjust(0)
      expect(results.map((r) => r._tag === "Handled" && r.position.seq)).toEqual(Array(64).fill(2))
      expect(yield* c.read(text)).toEqual(Option.some("A"))
      expect((yield* c.snapshot).seq).toBe(2)
    }
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const Push = Schema.TaggedStruct("Push", { n: Schema.Int })
const Slow = Schema.TaggedStruct("Slow", { n: Schema.Int })
const Fast = Schema.TaggedStruct("Fast", { n: Schema.Int })
const publish = Rules.of<typeof Sender>()
class Sender extends State.Atomic<Sender>()("Sender") {
  static rules = publish(this, ({ on }) => [
    on(Push)
      .emit(Slow, ({ event }) => ({ n: event.n }))
      .emit(Fast, ({ event }) => ({ n: event.n })),
  ])
}
const sender = Statechart.make(Sender, { accepts: [Push] })
it.effect(
  "a blocked emit delays later deliveries to that destination while other handlers and the mailbox proceed",
  () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>()
      const slow: number[] = [],
        fast: number[] = [],
        stamps: string[] = []
      yield* sender.register({
        emits: {
          Slow: ({ event, stamp }) =>
            Effect.gen(function* () {
              if (event.n === 1) yield* Deferred.await(release)
              slow.push(event.n)
              stamps.push(stamp.seq + "/" + stamp.actionIndex)
            }),
          Fast: ({ event }) =>
            Effect.sync(() => {
              fast.push(event.n)
            }),
        },
      })
      const c = (yield* sender.client)(Statechart.id("deliver"))
      for (const n of [1, 2, 3]) yield* c.send.Push({ n })
      yield* TestClock.adjust(0)
      expect((yield* c.snapshot).seq).toBe(4)
      expect(fast).toEqual([1, 2, 3])
      expect(slow).toEqual([])
      yield* Deferred.succeed(release, undefined)
      yield* TestClock.adjust(0)
      expect(slow).toEqual([1, 2, 3])
      expect(stamps).toEqual(["2/0", "3/0", "4/0"])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a scheduler yield between checking and storing a receipt cannot repeat birth or admission", () =>
  Effect.gen(function* () {
    yield* desk.register()
    const h = (yield* desk.client)(Statechart.id("overlap"))
    const many = <A, E>(e: Effect.Effect<A, E>) =>
      Effect.all(
        Array.from({ length: 16 }, () => e),
        { concurrency: "unbounded" },
      )
    const starts = yield* many(h.start())
    expect(starts.filter((s) => s.outcome === "Started")).toHaveLength(1)
    const replies = yield* many(h.send.Legal.Submit({ id: "same", edit: "A" }))
    expect(replies.map((r) => r._tag === "Handled" && r.position.seq)).toEqual(Array(16).fill(2))
    expect(yield* h.read(text)).toEqual(Option.some("A"))
  }).pipe(Effect.provide(Engine.layerMemory), Effect.provideService(Scheduler.MaxOpsBeforeYield, 8)),
)

it.effect(
  "handle reads capture a monotonic causal position on execution, even after an old receipt replays",
  () =>
    Effect.gen(function* () {
      const driver = yield* Engine.StatechartEngine
      yield* desk.register()
      yield* driver.start("Desk", "reader")
      const positions: number[] = []
      const peer = View.bind(
        remote,
        {
          ...driver,
          readView: (surface, id, view, opts) => {
            positions.push(opts?.after?.seq ?? -1)
            return driver.readView(surface, id, view, opts)
          },
          observeView: (surface, id, view, opts) => {
            positions.push(opts?.after?.seq ?? -1)
            return driver.observeView(surface, id, view, opts)
          },
        },
        "reader",
      )
      const before = peer.read("text")
      const changes = peer.observe("text")
      const a = yield* peer.send.Legal.Submit({ id: "a", edit: "A" })
      const b = yield* peer.send.Legal.Submit({ id: "b", edit: "B" })
      expect(yield* peer.send.Legal.Submit({ id: "a", edit: "A" })).toEqual(a)
      expect(yield* before).toEqual(Option.some("AB"))
      expect(yield* Stream.runHead(changes)).toEqual(Option.some(Option.some("AB")))
      expect(yield* peer.read("text", { after: a.position })).toEqual(Option.some("AB"))
      expect(positions).toEqual([b.position.seq, b.position.seq, b.position.seq])
      const dropped = yield* driver.send(
        "Desk",
        "reader",
        { _tag: "Legal/Submit", id: "c", edit: "C" },
        { discard: true },
      )
      expect(dropped).toBeUndefined()
      yield* TestClock.adjust(0)
      expect(yield* peer.read("text")).toEqual(Option.some("ABC"))
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a handle passes on every reason that the engine failed for", () =>
  Effect.gen(function* () {
    const driver = yield* Engine.StatechartEngine
    const target = { chartName: "Desk", instanceId: "reader" }
    const failed = Effect.failCause(
      Cause.fromReasons<Engine.InstanceNotStarted | Engine.InstanceParked>([
        Cause.makeFailReason(new Engine.InstanceNotStarted(target)),
        Cause.makeFailReason(new Engine.InstanceParked({ ...target, incidentId: "stuck" })),
        Cause.makeInterruptReason(1),
      ]),
    )
    const changed = { ...driver, readView: () => failed, observeView: () => Stream.fromEffect(failed) }
    const peer = View.bind(remote, changed, "reader")
    for (const request of [peer.read("text"), Stream.runDrain(peer.observe("text"))]) {
      const cause = yield* Effect.flip(Effect.sandbox(request))
      expect(
        cause.reasons.map((reason) => (Cause.isFailReason(reason) ? reason.error._tag : reason._tag)),
      ).toEqual(["InstanceNotStarted", "InstanceParked", "Interrupt"])
    }
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("discard rejects receipt conflicts and expiry at admission without parking a healthy root", () =>
  Effect.gen(function* () {
    yield* desk.register()
    const c = (yield* desk.client)(Statechart.id("discard"))
    const command = { id: "edit-1", edit: "A" }
    const options = { discard: true } as const
    yield* c.send.Legal.Submit(command)
    yield* c.send.Legal.Submit(command, options)
    expect((yield* Effect.flip(c.send.Legal.Submit({ ...command, edit: "other" }, options)))._tag).toBe(
      "Conflict",
    )
    yield* TestClock.adjust(10)
    expect((yield* Effect.flip(c.send.Legal.Submit(command, options)))._tag).toBe("ReceiptExpired")
    yield* c.send.Legal.Submit({ id: "edit-2", edit: "B" })
    expect(yield* c.read(text)).toEqual(Option.some("AB"))
    expect((yield* c.snapshot).seq).toBe(3)
    yield* c.interrupt
    expect((yield* Effect.flip(c.send.Legal.Submit({ id: "new", edit: "C" }, options)))._tag).toBe(
      "InstanceEnded",
    )
    expect(yield* (yield* Engine.StatechartOps).listParked(desk.name)).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemoryWith({ receiptLifetimeMillis: 10 }))),
)
it.effect(
  "a keyed replay after termination needs only bounded schema-encoded evidence, even at zero history",
  () =>
    Effect.gen(function* () {
      yield* desk.register()
      const engine = yield* Engine.StatechartEngine
      const payload = { _tag: "Legal/Submit", id: "once", edit: "unretained".repeat(10000) }
      const opts = { messageId: "once" }
      const send = (event: typeof payload) => engine.send(desk.name, "compact", event, opts)
      const first = yield* send(payload)
      if (!("result" in first)) throw Error("Expected native decision")
      const other = yield* send({ ...payload, _tag: "Editorial/Submit" })
      if (!("result" in other)) throw Error("Expected second destination")
      expect(first.meta.messageId).not.toBe(other.meta.messageId)
      expect(other.position.seq).toBe(3)
      yield* engine.interrupt(desk.name, "compact")
      expect((yield* engine.timeline(desk.name, "compact")).entries).toEqual([])
      const replay = yield* send(payload)
      const json = JSON.stringify(replay)
      expect(json.length).toBeLessThan(400)
      expect(json).not.toContain("unretained")
      expect(yield* Schema.decodeUnknownEffect(Engine.CommandReceipt)(JSON.parse(json))).toEqual(replay)
      expect(replay).toMatchObject({
        outcome: "Handled",
        position: first.position,
        address: payload._tag,
        key: "once",
        contentDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      })
      expect((yield* Effect.flip(send({ ...payload, edit: "changed" })))._tag).toBe("Conflict")
      expect((yield* Effect.flip(send({ ...payload, edit: "" })))._tag).toBe("MalformedEvent")
      yield* TestClock.adjust(10)
      expect((yield* Effect.flip(send(payload)))._tag).toBe("ReceiptExpired")
    }).pipe(Effect.provide(Engine.layerMemoryWith({ timelineRetention: 0, receiptLifetimeMillis: 10 }))),
)

const RecordEdit = Schema.TaggedStruct("RecordEdit", {
  steps: Schema.Array(Schema.Struct({ value: Schema.String })),
})
const record = Rules.of<typeof Recorder>()
class Recorder extends State.Atomic<Recorder>()("Recorder") {
  static rules = record(this, ({ on }) => [on(RecordEdit)])
}
const recorder = Statechart.make(Recorder, { accepts: [RecordEdit] })
it.effect("timeline keeps its own deeply immutable encoded event and leaves caller data mutable", () =>
  Effect.gen(function* () {
    yield* recorder.register()
    const engine = yield* Engine.StatechartEngine
    const event = { _tag: "RecordEdit", steps: [{ value: "original" }] }
    const send = engine.send(recorder.name, "snapshot", event, { messageId: "edit" })
    yield* send
    event.steps[0]!.value = "mutated"
    event.steps.push({ value: "added" })
    expect((yield* Effect.flip(send))._tag).toBe("Conflict")
    const row = (yield* engine.timeline(recorder.name, "snapshot")).entries[1]!
    const original = { _tag: "RecordEdit", steps: [{ value: "original" }] }
    expect(row.event).toEqual(original)
    const data = row.event as typeof event
    expect([data, data.steps, data.steps[0]].every(Object.isFrozen)).toBe(true)
    expect(yield* engine.send(recorder.name, "snapshot", original, { messageId: "edit" })).toMatchObject({
      position: { seq: 2 },
    })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "the receipt sweeper retires payload identity and success on idle instances at the exact deadline",
  () =>
    Effect.gen(function* () {
      yield* desk.register()
      const e = yield* Engine.StatechartEngine
      yield* e.start(desk.name, "idle")
      const head = yield* e.snapshot(desk.name, "idle")
      const store: Pick<Diary.Cell, "receipts"> = {}
      const k = {
        key: "a sensitive user key",
        address: "Legal/Submit",
        index: "a".repeat(64),
        digest: "b".repeat(64),
      }
      Diary.remember(store, k, head, 0, 10)
      Diary.remember(store, { ...k, index: "c".repeat(64) }, head, 0, 20)
      const records = store.receipts!
      yield* Diary.sweep(records, yield* Effect.scope)
      yield* TestClock.adjust(9)
      expect(records.entries.get(k.index)).toHaveProperty("position")
      yield* TestClock.adjust(1)
      expect(records.entries.get(k.index)).toBeNull()
      expect(records.pending.size).toBe(1)
      yield* TestClock.adjust(10)
      expect([...records.entries.values()]).toEqual([null, null])
      expect(records.pending.size).toBe(0)
      expect(records.sweeping).toBe(false)
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a refused command can be retried with its original key after the listener becomes active", () =>
  Effect.gen(function* () {
    const Unlock = Schema.TaggedStruct("Unlock", {})
    const tree = Rules.of<typeof Locked>()
    class Locked extends State.Atomic<Locked>()("Locked", {
      open: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
    }) {
      static rules = tree(this, ({ on }) => [
        on(Unlock).update(Locked, () => ({ open: true })),
        on(Submit).when(({ state }) => state.open),
      ])
    }
    const chart = Statechart.make(Locked, { accepts: [Submit, Unlock] })
    yield* chart.register()
    const h = (yield* chart.client)(Statechart.id("retry"))
    const send = h.send.Submit({ id: "edit", edit: "a" })
    expect((yield* send)._tag).toBe("Refused")
    yield* h.send.Unlock()
    expect(yield* send).toMatchObject({ _tag: "Handled", position: { seq: 3 } })
    expect(yield* send).toMatchObject({ _tag: "Handled", position: { seq: 3 } })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("discard rechecks lifecycle when the owner ends during admission decoding", () =>
  Effect.gen(function* () {
    const decoding = yield* Deferred.make<void>()
    const ready = yield* Deferred.make<void>()
    const encoded = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value: string) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(decoding, undefined)
            yield* Deferred.await(ready)
            return value
          }),
        ),
        encode: SchemaGetter.transform((value) => value),
      }),
    )
    const Command = Schema.TaggedStruct("Command", { value: encoded })
    const table = Rules.of<typeof Owner>()
    class Owner extends State.Atomic<Owner>()("Owner") {
      static rules = table(this, ({ on }) => [on(Command)])
    }
    const owner = Statechart.make(Owner, { accepts: [Command] })
    const e = yield* Engine.StatechartEngine
    yield* owner.register()
    yield* e.start(owner.name, "ending")
    const pending = yield* Effect.forkScoped(
      Effect.flip(
        e.send(
          owner.name,
          "ending",
          { _tag: "Command", value: "message" },
          { discard: true, messageId: "once" },
        ),
      ),
    )
    yield* Deferred.await(decoding)
    yield* e.interrupt(owner.name, "ending")
    yield* Deferred.succeed(ready, undefined)
    expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "InstanceEnded", status: "interrupted" })
    expect((yield* e.snapshot(owner.name, "ending")).seq).toBe(2)
    expect(yield* (yield* Engine.StatechartOps).listParked(owner.name)).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "raw unkeyed events carrying EventPrimaryKeyTypeId replay on awaited and discarded sends (I-ENG-037)",
  () =>
    Effect.gen(function* () {
      yield* recorder.register()
      yield* desk.register()
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(recorder.name, "sym")
      const withSym = (value: string, key: string) => ({
        _tag: "RecordEdit",
        steps: [{ value }],
        [Engine.EventPrimaryKeyTypeId]: key,
      })
      const first = yield* engine.send(recorder.name, "sym", withSym("one", "sym-awaited"))
      expect(first).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      const replay = yield* engine.send(recorder.name, "sym", withSym("one", "sym-awaited"))
      expect(replay).toMatchObject({ outcome: "Handled", key: "sym-awaited", position: { seq: 2 } })
      expect(
        (yield* Effect.flip(engine.send(recorder.name, "sym", withSym("other", "sym-awaited"))))._tag,
      ).toBe("Conflict")
      expect(
        (yield* Effect.flip(
          engine.send(recorder.name, "sym", withSym("one", "sym-awaited"), { messageId: "different" }),
        ))._tag,
      ).toBe("MalformedEvent")

      yield* engine.send(recorder.name, "sym", withSym("two", "sym-discard"), { discard: true })
      yield* TestClock.adjust(0)
      expect((yield* engine.snapshot(recorder.name, "sym")).seq).toBe(3)
      const discardReplay = yield* engine.send(recorder.name, "sym", withSym("two", "sym-discard"))
      expect(discardReplay).toMatchObject({ outcome: "Handled", key: "sym-discard", position: { seq: 3 } })
      expect(
        (yield* Effect.flip(
          engine.send(recorder.name, "sym", withSym("changed", "sym-discard"), { discard: true }),
        ))._tag,
      ).toBe("Conflict")

      yield* TestClock.adjust(10)
      expect(
        (yield* Effect.flip(engine.send(recorder.name, "sym", withSym("one", "sym-awaited"))))._tag,
      ).toBe("ReceiptExpired")
      expect(
        (yield* Effect.flip(
          engine.send(recorder.name, "sym", withSym("two", "sym-discard"), { discard: true }),
        ))._tag,
      ).toBe("ReceiptExpired")

      // PrimaryKey events still reject conflicting EventPrimaryKeyTypeId on awaited and discarded sends.
      yield* engine.start(desk.name, "sym-desk")
      const mismatched = {
        _tag: "Legal/Submit",
        id: "real-id",
        edit: "A",
        [Engine.EventPrimaryKeyTypeId]: "wrong-id",
      }
      expect((yield* Effect.flip(engine.send(desk.name, "sym-desk", mismatched)))._tag).toBe(
        "MalformedEvent",
      )
      expect(
        (yield* Effect.flip(engine.send(desk.name, "sym-desk", mismatched, { discard: true })))._tag,
      ).toBe("MalformedEvent")
      expect((yield* engine.snapshot(desk.name, "sym-desk")).seq).toBe(1)
    }).pipe(Effect.provide(Engine.layerMemoryWith({ receiptLifetimeMillis: 10 }))),
)

for (const options of [{}, { readAfterTimeoutMillis: 100 }])
  it.effect(
    "bounds only the wait for a memory View position at " +
      (options.readAfterTimeoutMillis ?? 30_000) +
      "ms",
    () =>
      Effect.gen(function* () {
        yield* desk.register()
        const driver = yield* Engine.StatechartEngine
        const id = "reader"
        yield* driver.start(desk.name, id)
        const after = { chart: desk.name, instance: id, seq: 2 }
        const pending = yield* Effect.forkScoped(driver.readView(remote, id, "text", { after }), {
          startImmediately: true,
        })
        const observer = yield* Effect.forkScoped(
          Stream.runHead(driver.observeView(remote, id, "text", { after })),
        )
        yield* TestClock.adjust((options.readAfterTimeoutMillis ?? 30_000) - 1)
        expect(pending.pollUnsafe()).toBeUndefined()
        yield* TestClock.adjust(1)
        expect(yield* Effect.flip(Fiber.join(pending))).toMatchObject({
          _tag: "PositionMismatch",
          floor: 2,
        })
        expect(observer.pollUnsafe()).toBeUndefined()
        const client = yield* View.client(remote, id)
        yield* client.send.Legal.Submit({ id: "1", edit: "A" })
        expect(Option.getOrThrow(yield* Fiber.join(observer)).position).toEqual(after)
        const guarded = View.make(desk).withView("text", text, {
          schema: Schema.String,
          error: Schema.String,
          authorize: () => Effect.andThen(Effect.sleep(31_000), Effect.fail("denied")),
        })
        const slow = yield* Effect.forkScoped(driver.readView(guarded, id, "text", { after }), {
          startImmediately: true,
        })
        yield* TestClock.adjust(31_000)
        expect(yield* Effect.flip(Fiber.join(slow))).toMatchObject({
          _tag: "ViewRefused",
          reason: "denied",
        })
      }).pipe(Effect.provide(Engine.layerMemoryWith(options))),
  )
