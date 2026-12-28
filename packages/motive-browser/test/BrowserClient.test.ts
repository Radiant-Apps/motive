import { expect, it } from "@effect/vitest"
import { expectTypeOf, vi } from "vitest"
import {
  Activity,
  Component,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  View,
} from "@radiantops/motive"
import { compile, Engine, Identity, Kernel, Snapshot, type Declaration } from "@radiantops/motive/driver"
import {
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  PrimaryKey,
  Schema,
  Scope,
  Stream,
} from "effect"
import { TestClock } from "effect/testing"
import * as Ticket from "../../motive/fixtures/Ticket.js"
import * as BrowserCodec from "../src/BrowserCodec.js"
import * as Client from "../src/BrowserStatechartClient.js"
import * as Protocol from "../src/Protocol.js"
import { BrowserInspect } from "../src/StorageContract.js"
import {
  BrowserWireVersion,
  deriveBrowserEventPrimaryKey,
  type ClientWireMessage,
  type PortLike,
  type PortMessageEvent,
  type WireRequestOp,
  type WireSendReply,
  type WireStreamOp,
  type WorkerWireMessage,
} from "../src/WireContract.js"

type Live = ReturnType<typeof Client.layerResident>
expectTypeOf<Layer.Error<Live>>().toEqualTypeOf<Engine.GenerationProtocolFailure>()
expectTypeOf<Layer.Success<Live>>().toEqualTypeOf<
  Engine.StatechartEngine | Engine.StatechartOps | BrowserInspect
>()
const options = { workerUrl: "/resident.js", workerName: "drafts" }
const version = { __motiveBrowser: BrowserWireVersion }
class Save
  extends Schema.TaggedClass<Save, { readonly brand: unique symbol }>()("Save", {
    key: Schema.String,
    edit: Schema.Struct({ n: Schema.Int, note: Schema.optional(Schema.String) }),
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.key
  }
}
const Add = Schema.TaggedStruct("Add", { n: Schema.Int })
const rules = Rules.of<typeof Draft>()
class Draft extends State.Atomic<Draft>()("Draft", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Save).update(Draft, ({ state, event }) => ({ count: state.count + event.edit.n })),
    on(Add).update(Draft, ({ state, event }) => ({ count: state.count + event.n })),
  ])
}
const draft = Statechart.make(Draft, { accepts: [Save, Add] })
const root = Statechart.id("x")
const name = draft.name
const target = { chartName: name, instanceId: root }
const surface = View.make(draft)
  .withView(
    "parity",
    draft.select(
      Query.gen(function* () {
        return (yield* Draft).count % 2
      }),
    ),
    { schema: Schema.Int, error: Schema.Never },
  )
  // @effect-diagnostics-next-line schemaNumber:off
  .withView("endless", draft.select(Query.of<number>(NaN)), { schema: Schema.Number, error: Schema.Never })
const parentRules = Rules.of<typeof Parent>()
class Parent extends State.Atomic<Parent>()("Parent") {
  static rules = parentRules(this, ({ spawn }) => [spawn(draft)])
}
const parent = Statechart.make(Parent)
class Approve
  extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
    key: Schema.String,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.key
  }
}
const Review = Component.make(({ namespace }) => {
  const e = namespace([Approve])
  const review = Rules.of<typeof Review>()
  class Review extends State.Atomic<Review>()("Review") {
    static rules = review(this, ({ on }) => [on(e.Approve)])
  }
  return Review
})
class Legal extends Review.as<Legal>()("Legal") {}
class Editorial extends Review.as<Editorial>()("Editorial") {}
class Desk extends State.Parallel<Desk>()("Desk") {
  static states = States.make(() => [Legal, Editorial])
}
const desk = Statechart.make(Desk, { accepts: [Legal.events.Approve, Editorial.events.Approve] })
const charts = new Map<string, Declaration>([
  [name, draft],
  [parent.name, parent],
  [desk.name, desk],
])
const payload = (frame: Snapshot.Frame) => Effect.runSync(Protocol.encodeWireSnapshot(frame))
type Request = Extract<ClientWireMessage, { kind: "Request" }>
type Command = Extract<WireRequestOp, { op: "Send" }>
type Failure = "before" | "after" | "retire"
const asWire = (message: WorkerWireMessage) => message
class Port implements PortLike {
  readonly messages = new Set<(event: PortMessageEvent) => void>()
  readonly errors = new Set<(event: PortMessageEvent) => void>()
  readonly streams = new Map<string, WireStreamOp>()
  closes = 0
  constructor(
    readonly server: WorkerHarness,
    readonly generation: string,
  ) {}
  addEventListener(type: "message" | "messageerror", f: (event: PortMessageEvent) => void) {
    ;(type === "message" ? this.messages : this.errors).add(f)
  }
  removeEventListener(type: "message" | "messageerror", f: (event: PortMessageEvent) => void) {
    ;(type === "message" ? this.messages : this.errors).delete(f)
  }
  close() {
    this.closes++
    this.streams.clear()
  }
  postMessage(data: unknown) {
    const parsed = Protocol.parseClientWireMessage(structuredClone(data))
    if (parsed._tag !== "Valid") throw new Error("Invalid client message")
    this.server.receive(this, parsed.message)
  }
  deliver(raw: unknown) {
    for (const f of this.messages) f({ data: structuredClone(raw) })
  }
  crash() {
    for (const f of this.errors) f({})
  }
}

function barrier() {
  let gate = Deferred.makeUnsafe<void>()
  return {
    signal() {
      Deferred.doneUnsafe(gate, Effect.void)
      gate = Deferred.makeUnsafe()
    },
    until: (predicate: () => boolean) =>
      Effect.gen(function* () {
        while (!predicate()) yield* Deferred.await(gate)
      }),
  }
}
class WorkerHarness {
  readonly ports: Port[] = []
  readonly history = new Map<string, Snapshot.Frame[]>()
  readonly receipts = new Map<string, Engine.CommandReceipt>()
  readonly commits: Command[] = []
  readonly sends: Command[] = []
  readonly messages: ClientWireMessage[] = []
  readonly waiting: { port: Port; request: Request }[] = []
  readonly progress = barrier()
  readonly visibility = {
    visibilityState: "visible",
    listeners: new Set<() => void>(),
    addEventListener(_: "visibilitychange", f: () => void) {
      this.listeners.add(f)
    },
    removeEventListener(_: "visibilitychange", f: () => void) {
      this.listeners.delete(f)
    },
    show() {
      for (const f of this.listeners) f()
    },
  }
  generation = 1
  hold = false
  undoJson = "[]"
  failNext: Failure | undefined
  streamError: Engine.Fault | undefined
  jump: number | undefined
  mismatch = false
  revision = 1
  get current() {
    return "generation-" + this.generation
  }
  get frames() {
    return this.history.get(name + "/" + root) ?? []
  }
  get last() {
    return this.frames.at(-1)!
  }
  get opens() {
    return this.messages.filter((m) => m.kind === "StreamOpen")
  }
  get active() {
    return this.ports.filter((p) => !p.closes)
  }
  readonly factory = () => {
    const port = new Port(this, this.current)
    this.ports.push(port)
    return { port }
  }
  handoff(kind: "retire" | "crash" = "crash") {
    this.generation++
    for (const p of this.active) {
      if (kind === "crash") p.crash()
      else p.deliver(asWire({ ...version, kind: "Retiring", generation: p.generation }))
    }
  }
  receive(p: Port, m: ClientWireMessage) {
    this.messages.push(m)
    this.progress.signal()
    const header = { ...version, generation: p.generation }
    switch (m.kind) {
      case "Hello":
        p.deliver(asWire({ ...header, kind: "Welcome", charts: [...charts.keys()], storeId: "store" }))
        return
      case "Heartbeat":
        p.deliver(asWire({ ...header, kind: "HeartbeatAck" }))
        return
      case "RetireAck":
        return
      case "StreamClose":
        p.streams.delete(m.streamId)
        return
      case "StreamOpen": {
        const op = m.op
        if (this.streamError) {
          p.deliver(
            asWire({
              ...header,
              kind: "StreamEnd",
              streamId: m.streamId,
              error: Protocol.encodeWireFault(this.streamError),
            }),
          )
          return
        }
        p.streams.set(m.streamId, op)
        const history = this.history.get(op.chartName + "/" + op.instanceId) ?? []
        const start = op.op === "Changes" && op.after ? op.after.seq : history.length - 1
        for (const frame of history.slice(start)) this.publish(p, m.streamId, op, frame)
        return
      }
      case "Request":
        if (m.op.op === "Send") this.sends.push(m.op)
        if (this.hold) {
          this.waiting.push({ port: p, request: m })
          return
        }
        this.process(p, m)
        return
      default:
        return m satisfies never
    }
  }
  publish(p: Port, streamId: string, op: WireStreamOp, frame: Snapshot.Frame) {
    if (frame.chartName !== op.chartName || frame.instanceId !== op.instanceId || !p.streams.has(streamId))
      return
    const seq = this.jump ?? frame.seq
    const snapshot = { ...payload(frame), seq: this.mismatch ? seq + 1 : seq }
    p.deliver(
      asWire({
        ...version,
        generation: p.generation,
        kind: "StreamFrame",
        streamId,
        frame: op.op === "Changes" ? { snapshot, cursor: { seq } } : { snapshot, revision: this.revision },
      }),
    )
  }
  record(frame: Snapshot.Frame) {
    const key = frame.chartName + "/" + frame.instanceId
    const rows = this.history.get(key) ?? []
    rows.push(frame)
    this.history.set(key, rows)
    for (const port of this.active) for (const [id, op] of port.streams) this.publish(port, id, op, frame)
  }
  boot(chart: Declaration = draft, id: string = root) {
    const frame = Kernel.boot(compile(chart), undefined, { instanceId: id }).snapshot
    this.record(frame)
    for (const child of frame.children) this.boot(draft, Identity.child(child))
    return frame
  }
  release(index = 0) {
    const item = this.waiting.splice(index, 1)[0]!
    if (!item.port.closes) this.process(item.port, item.request)
  }
  process(p: Port, m: Request) {
    const failure = this.failNext
    this.failNext = undefined
    if (failure === "before" || failure === "retire") {
      this.handoff(failure === "before" ? "crash" : "retire")
      return
    }
    const value = this.execute(m.op)
    if (failure === "after") {
      this.handoff()
      return
    }
    const header = {
      ...version,
      kind: "Response",
      generation: p.generation,
      requestId: m.requestId,
    } as const
    p.deliver(
      asWire(
        Engine.Fault.is(value)
          ? { ...header, ok: false, error: Protocol.encodeWireFault(value) }
          : { ...header, ok: true, value },
      ),
    )
  }
  execute(op: WireRequestOp): unknown {
    const head =
      "instanceId" in op ? this.history.get(op.chartName + "/" + op.instanceId)?.at(-1) : undefined
    const summary = { ...target, status: "running", seq: 1, updatedAtMs: 517, incidentId: null }
    switch (op.op) {
      case "Start": {
        const frame = head ?? this.boot(charts.get(op.chartName), op.instanceId)
        return {
          outcome: head ? "AlreadyStarted" : "Started",
          position: { chart: frame.chartName, instance: frame.instanceId, seq: frame.seq },
        }
      }
      case "Send": {
        const raw = op.event
        if (!head) return { kind: "NotStarted" }
        if (!raw || typeof raw !== "object" || !("_tag" in raw) || typeof raw._tag !== "string")
          return new Engine.MalformedEvent(target)
        const address = raw._tag
        const key = JSON.stringify([op.chartName, op.instanceId, address, op.messageId])
        const prior = this.receipts.get(key)
        if (prior) return { kind: "Receipt", receipt: prior } satisfies WireSendReply
        const step = Kernel.step(
          head.program,
          head,
          { _tag: "Event", address, event: { ...raw, _tag: address.split("/").at(-1) } },
          { trace: true },
        )
        if (!step.committed) return { kind: "Refused" }
        this.commits.push(op)
        this.record(step.snapshot)
        const position = { chart: op.chartName, instance: op.instanceId, seq: step.snapshot.seq }
        if (op.messageId !== undefined)
          this.receipts.set(key, {
            outcome: "Handled",
            address,
            position,
            key: op.messageId,
            contentDigest: Identity.digest(JSON.stringify(raw)),
          })
        const { meta, trace, outcome, family, committed, microsteps } = step
        return op.discard
          ? undefined
          : ({
              kind: "Step",
              position,
              meta,
              outcome,
              committed,
              microsteps,
              trace: trace ?? [],
              family,
              snapshot: payload(step.snapshot),
            } satisfies WireSendReply)
      }
      case "Snapshot":
        return head ? payload(head) : new Engine.InstanceNotStarted(target)
      case "ResourceLedger":
        return { snapshot: payload(head!), revision: this.revision }
      case "Interrupt": {
        const decision = Kernel.step(head!.program, head!, { _tag: "Interrupt" })
        if (decision.committed) this.record(decision.snapshot)
        return payload(decision.snapshot)
      }
      case "Timeline":
        return { entries: [] }
      case "ListParked":
        return []
      case "Disposition":
      case "Incident":
        return null
      case "RedriveOutbox":
        return null
      case "RedriveParked":
      case "InterruptParked":
        return {
          target: op.request.target,
          requestId: op.request.requestId ?? "generated",
          incidentId: op.request.expectedIncidentId,
          outcome: "Queued",
          pending: [],
          seq: 1,
        }
      case "InspectHeadCheckpoint":
        return {
          ...summary,
          headJson: "{}",
          epoch: 1,
          lineageJson: "{}",
          birthDigest: null,
          resolving: null,
          through: 0,
        }
      case "InspectMembers":
        return [{ mountId: "m", memberKey: '"k"', memberJson: "{}" }]
      case "InspectSteps":
        return [
          {
            seq: 1,
            occurredAtMs: 300,
            undoJson: this.undoJson,
            eventJson: "{}",
            provenanceJson: '{"_tag":"ExternalAdmission","admissionId":"request"}',
            traceJson: "[]",
          },
        ]
      case "InspectOutboxPending":
        return [
          {
            id: "a",
            seq: 1,
            actionIndex: 0,
            kind: "Emit",
            source: "Step",
            destination: "alerts",
            status: "pending",
            attempts: 0,
            ...target,
            lane: null,
            claimEpoch: null,
            payloadJson: "{}",
            nextDeliverAtMs: 41.5,
          },
          {
            id: "b",
            seq: 1,
            actionIndex: 1,
            kind: "Event",
            source: "Held",
            destination: "root",
            status: "pending",
            attempts: 0,
            ...target,
            lane: null,
            claimEpoch: null,
            payloadJson: "{}",
            nextDeliverAtMs: null,
          },
        ]
      case "InspectInstancesByStatus":
        return [{ ...summary, incidentId: "incident" }]
      case "InspectParkJournal":
        return [{ incidentId: "incident", seq: 1, occurredAtMs: 408, causeJson: "[]" }]
      default:
        return op satisfies never
    }
  }
}

function tab(server: WorkerHarness, declare = true) {
  return Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), (s) => Scope.close(s, Exit.void))
    const ctx = yield* Layer.buildWithScope(
      Client.layerResident({
        ...options,
        workerFactory: server.factory,
        visibilityTarget: server.visibility,
        heartbeatIntervalMs: 100,
      }),
      scope,
    )
    const engine = Context.get(ctx, Engine.StatechartEngine)
    if (declare) yield* engine.declare(draft)
    return {
      ctx,
      engine,
      ops: Context.get(ctx, Engine.StatechartOps),
      inspect: Context.get(ctx, BrowserInspect),
      close: Scope.close(scope, Exit.void),
    }
  })
}
function save(key: string, n = 1) {
  return { _tag: "Save", key, edit: { n } }
}
function add(n = 1) {
  return { _tag: "Add", n }
}
function checkCount(frame: Snapshot.Frame) {
  return Option.getOrThrow(frame.at(Draft)).count
}

it.effect("requires a secure context, SharedWorker, Web Locks and a nonempty worker name", () =>
  Effect.gen(function* () {
    try {
      for (const missing of ["secure", "worker", "locks", "name"]) {
        vi.stubGlobal("isSecureContext", missing !== "secure")
        vi.stubGlobal("SharedWorker", missing === "worker" ? undefined : class {})
        vi.stubGlobal("navigator", { locks: missing === "locks" ? undefined : { request() {} } })
        const error = yield* Effect.flip(
          Layer.build(
            Client.layerResident({ ...options, workerName: missing === "name" ? "" : options.workerName }),
          ),
        )
        expect(error).toBeInstanceOf(Engine.GenerationProtocolFailure)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  }),
)

it("distinguishes alien messages, malformed frames and schema-backed wire failures", () => {
  const future = { __motiveBrowser: BrowserWireVersion + 1, extra: true }
  const greeting = { kind: "Greeting", versions: [BrowserWireVersion + 1], status: "resting" }
  // Hello and Greeting are read whatever their version, and nothing else is.
  expect(Protocol.parseClientWireMessage({ ...future, kind: "Hello", clientId: "tab" })._tag).toBe("Valid")
  expect(Protocol.parseWorkerWireMessage({ ...future, ...greeting })._tag).toBe("Valid")
  expect(Protocol.parseWorkerWireMessage({ ...future, kind: "HeartbeatAck", generation: "g" })._tag).toBe(
    "Ignore",
  )
  for (const parse of [Protocol.parseClientWireMessage, Protocol.parseWorkerWireMessage])
    for (const raw of [null, 99, {}, Object.create(version), version, { ...version, kind: "Later" }])
      expect(parse(raw)._tag).toBe("Ignore")
  for (const parsed of [
    Protocol.parseWorkerWireMessage({ ...version, kind: "Response", ok: true }),
    Protocol.parseWorkerWireMessage({ ...future, ...greeting, versions: 2 }),
    Protocol.parseClientWireMessage({ ...version, kind: "Hello", clientId: 1 }),
  ])
    expect(parsed._tag).toBe("Malformed")
  const command = { ...target, address: "Save", key: "a" }
  const faults: Engine.Fault[] = [
    new Engine.Conflict(command),
    new Engine.ReceiptExpired(command),
    new Engine.InstanceNotStarted(target),
    new Engine.InstanceParked({ ...target, incidentId: "p" }),
    new Engine.MalformedEvent(target),
    new Engine.GenerationProtocolFailure({ generation: "g", reason: "test" }),
    new Engine.GenerationOutcomeUnknown({ ...target, operation: "Send", generation: "g" }),
    new Engine.ChangesHistoryGap({ ...target, expected: 8, observed: 9 }),
    new Engine.StorageError({ ...target, phase: "Read", operation: "load", evidence: [] }),
  ]
  for (const fault of faults) {
    Object.defineProperty(fault, "privatePayload", { value: "do not expose", enumerable: true })
    const raw = Protocol.encodeWireFault(fault)
    expect(JSON.stringify(raw)).not.toMatch(/stack|privatePayload|do not expose/)
    expect(Protocol.decodeWireFault(raw)).toBeInstanceOf(fault.constructor)
  }
  expect(Protocol.decodeWireFault({ _tag: "Conflict" }, "g")).toBeInstanceOf(
    Engine.GenerationProtocolFailure,
  )
  expect(
    Protocol.decodeWireFaultFor(Engine.StartError, Protocol.encodeWireFault(faults[0]!), "g"),
  ).toBeInstanceOf(Engine.GenerationProtocolFailure)
})

it.effect("two independent tabs share commits and each closes only its own port", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    const a = yield* tab(worker),
      b = yield* tab(worker)
    expect(worker.ports).toHaveLength(0)
    worker.failNext = "retire"
    yield* a.engine.start(name, root)
    yield* b.engine.send(name, root, add(2))
    expect(checkCount(yield* a.engine.snapshot(name, root))).toBe(2)
    expect(worker.messages.filter((m) => m.kind === "RetireAck")).toHaveLength(1)
    worker.hold = true
    const pending = yield* Effect.forkChild(a.engine.snapshot(name, root))
    yield* worker.progress.until(() => worker.waiting.length === 1)
    yield* a.close
    expect(Exit.isFailure(yield* Fiber.await(pending))).toBe(true)
    worker.hold = false
    expect(worker.ports.map((p) => p.closes)).toEqual([1, 1, 0])
    expect(worker.ports[1]!.messages.size).toBe(0)
    expect(checkCount(yield* b.engine.snapshot(name, root))).toBe(2)
    expect(worker.visibility.listeners.size).toBe(1)
  }),
)

it.effect("declares a spawned child's codecs and sends to its derived identity", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    const a = yield* tab(worker, false)
    const handle = (yield* parent.client.pipe(Effect.provide(a.ctx)))(root)
    yield* handle.start()
    const child = yield* handle.child(draft)
    expect(child.id).toMatch(/^child-/)
    yield* child.send.Add({ n: 3 })
    expect(checkCount(yield* child.snapshot)).toBe(3)
    expect(worker.sends[0]?.instanceId).toBe(child.id)
  }),
)

it.effect("keyed loss recovers the frozen command and original receipt", () =>
  Effect.gen(function* () {
    for (const failure of ["before", "after", "retire"] as const) {
      const worker = new WorkerHarness()
      worker.boot()
      const { engine } = yield* tab(worker)
      const event = save("original", 7)
      worker.hold = true
      const fiber = yield* Effect.forkChild(Effect.result(engine.send(name, root, event)))
      yield* worker.progress.until(() => worker.waiting.length === 1)
      event.key = "changed"
      event.edit.n = 99
      worker.hold = false
      worker.failNext = failure
      worker.release()
      const result = yield* Fiber.join(fiber)
      expect(result._tag, "keyed sends must survive worker loss").toBe("Success")
      if (result._tag === "Success")
        expect(result.success).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      expect(worker.sends).toHaveLength(2)
      expect(worker.sends[1]).toEqual(worker.sends[0])
      expect(worker.sends[1]).toMatchObject({
        event: save("original", 7),
        messageId: "original",
        primaryKeyHeader: deriveBrowserEventPrimaryKey("Save", "original"),
      })
      expect(worker.commits).toHaveLength(1)
      expect(checkCount(worker.last)).toBe(7)
    }
  }),
)

it.effect("qualified component keys stay distinct and raw event identities never invent a header", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness(),
      a = yield* tab(worker)
    const client = (yield* desk.client.pipe(Effect.provide(a.ctx)))(root)
    yield* client.start()
    yield* client.send.Legal.Approve({ key: "same" })
    yield* client.send.Editorial.Approve({ key: "same" })
    const headers = worker.sends.map((op) => op.primaryKeyHeader)
    expect(headers).toEqual(
      ["Legal/Approve", "Editorial/Approve"].map((address) =>
        deriveBrowserEventPrimaryKey(address, "same"),
      ),
    )
    expect(new Set(headers).size).toBe(2)
    expect(headers).not.toContain(deriveBrowserEventPrimaryKey("Approve", "same"))
    worker.boot()
    worker.failNext = "after"
    yield* a.engine.send(name, root, { ...add(), [Engine.EventPrimaryKeyTypeId]: "raw" })
    expect(worker.sends.slice(2).map((s) => s.messageId)).toEqual(["raw", "raw"])
    for (const command of worker.sends.slice(2)) expect(command).not.toHaveProperty("primaryKeyHeader")
    expect(checkCount(worker.last)).toBe(1)
    for (const invalid of [
      new Save({ key: "ok", edit: { n: 1 } }),
      { ...add(), bad: [undefined] },
      add(Infinity),
      { _tag: "Save" },
    ])
      expect(yield* Effect.flip(a.engine.send(name, root, invalid))).toBeInstanceOf(Engine.MalformedEvent)
  }),
)

it.effect("posted unkeyed commands report uncertainty and discard never resends", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { engine, ops } = yield* tab(worker)
    const parked = { target, expectedIncidentId: "incident" }
    const effects: Effect.Effect<void, Engine.Fault>[] = [
      Effect.asVoid(engine.send(name, root, add())),
      Effect.asVoid(engine.interrupt(name, root)),
      Effect.asVoid(ops.redriveParked(parked)),
      Effect.asVoid(ops.interruptParked(parked)),
    ]
    for (const effect of effects) {
      const generation = worker.current
      worker.failNext = "before"
      const failure = yield* Effect.flip(effect)
      expect(failure).toMatchObject({ _tag: "GenerationOutcomeUnknown", generation })
      expect(failure.message).toContain("inspect current state")
    }
    worker.failNext = "retire"
    expect((yield* ops.redriveParked({ ...parked, requestId: "r" })).requestId).toBe("r")
    for (const keyed of [true, false]) {
      const size = worker.sends.length
      worker.failNext = "after"
      const failure = yield* Effect.flip(
        engine.send(name, root, keyed ? save("a") : add(), { discard: true }),
      )
      expect(failure._tag).toBe(keyed ? "GenerationDisconnected" : "GenerationOutcomeUnknown")
      expect(worker.sends.length - size).toBe(1)
    }
  }),
)

it.effect("resumes changes strictly after delivery and rejects a 7 to 9 jump", () =>
  Effect.gen(function* () {
    for (const jump of [9, 7, 6, undefined]) {
      const worker = new WorkerHarness()
      worker.boot()
      const { engine } = yield* tab(worker)
      for (let i = 0; i < 6; i++) yield* engine.send(name, root, add())
      const seen: number[] = []
      const read = yield* Effect.forkChild(
        engine.changes(name, root).pipe(
          Stream.tap((change) =>
            Effect.sync(() => {
              seen.push(change.cursor.seq)
              worker.progress.signal()
            }),
          ),
          Stream.take(2),
          Stream.runDrain,
          Effect.result,
        ),
      )
      yield* worker.progress.until(() => seen.length === 1)
      worker.handoff("retire")
      worker.jump = jump
      yield* (yield* tab(worker)).engine.send(name, root, add())
      const result = yield* Fiber.join(read)
      expect(worker.opens.at(-1)?.op).toMatchObject({ after: { seq: 7 } })
      if (jump !== undefined) {
        expect(result._tag, "non-contiguous successor cursor must fail").toBe("Failure")
        if (result._tag === "Failure")
          expect(result.failure).toMatchObject({
            _tag: "GenerationProtocolFailure",
            generation: "generation-2",
          })
        expect(seen).toEqual([7])
      } else expect(seen).toEqual([7, 8])
    }
  }),
)

it.effect("propagates stream history and storage errors and rejects mismatched snapshots", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { engine } = yield* tab(worker)
    for (const fault of [
      new Engine.ChangesHistoryGap({ ...target, expected: 7, observed: 9 }),
      new Engine.StorageError({ ...target, operation: "read", phase: "Read", evidence: [] }),
    ]) {
      worker.streamError = fault
      expect(yield* Effect.flip(Stream.runHead(engine.changes(name, root)))).toBeInstanceOf(
        fault.constructor,
      )
    }
    worker.streamError = undefined
    worker.mismatch = true
    expect(yield* Effect.flip(Stream.runHead(engine.changes(name, root)))).toBeInstanceOf(
      Engine.GenerationProtocolFailure,
    )
  }),
)

it.effect("projects views at a causal floor and suppresses unchanged values across succession", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { ctx, engine } = yield* tab(worker, false)
    const view = yield* View.client(surface, root).pipe(Effect.provide(ctx))
    const floor = { chart: name, instance: root, seq: 2 }
    const read = yield* Effect.forkChild(view.read("parity", { after: floor, positioned: true }))
    const observed = yield* Effect.forkChild(
      view.observe("parity", { after: floor, positioned: true }).pipe(Stream.take(2), Stream.runCollect),
    )
    yield* worker.progress.until(() => worker.opens.length === 2)
    worker.handoff()
    yield* engine.send(name, root, add())
    expect((yield* Fiber.join(read)).position.seq).toBe(2)
    yield* engine.send(name, root, add(2))
    worker.handoff("retire")
    yield* engine.send(name, root, add())
    expect((yield* Fiber.join(observed)).map((v) => [v.position.seq, Option.getOrThrow(v.value)])).toEqual([
      [2, 1],
      [4, 0],
    ])
    for (const after of [
      { ...floor, seq: 0 },
      { ...floor, instance: "wrong" },
      { ...floor, chart: "wrong" },
    ])
      expect(yield* Effect.flip(engine.readView(surface, root, "parity", { after }))).toBeInstanceOf(
        Engine.PositionMismatch,
      )
    expect(yield* Effect.flip(engine.readView(surface, root, "missing"))).toBeInstanceOf(Engine.UnknownView)
    yield* engine.interrupt(name, root)
    expect(
      yield* Effect.flip(engine.readView(surface, root, "parity", { after: { ...floor, seq: 9 } })),
    ).toBeInstanceOf(Engine.PositionMismatch)
  }),
)

it.effect("keeps observing a View value that cannot be compared with the last one", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { ctx, engine } = yield* tab(worker, false)
    const view = yield* View.client(surface, root).pipe(Effect.provide(ctx))
    const frames = yield* view.observe("endless").pipe(
      Stream.tap(() => engine.send(name, root, add())),
      Stream.take(2),
      Stream.runCollect,
    )
    expect(frames).toEqual([Option.some(NaN), Option.some(NaN)])
  }),
)

it.effect("deduplicates ledger versions across worker replacement", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { engine } = yield* tab(worker)
    const seen: number[] = []
    const read = yield* Effect.forkChild(
      engine.observeLedger(name, root).pipe(
        Stream.take(2),
        Stream.runForEach((l) =>
          Effect.sync(() => {
            seen.push(l.revision)
            worker.progress.signal()
          }),
        ),
      ),
    )
    yield* worker.progress.until(() => seen.length === 1)
    worker.handoff()
    yield* worker.progress.until(() => worker.opens.length === 2)
    worker.revision++
    for (const p of worker.active) for (const [id, op] of p.streams) worker.publish(p, id, op, worker.last)
    yield* Fiber.join(read)
    expect(seen).toEqual([1, 2])
  }),
)

it.effect("a malformed message stops the tab and its streams, and other traffic does not", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const tabs = [yield* tab(worker), yield* tab(worker)]
    worker.hold = true
    const reads = yield* Effect.forkChild(
      Effect.forEach(tabs, (t) => Effect.flip(t.engine.snapshot(name, root)), {
        concurrency: "unbounded",
      }),
    )
    const subscriptions = yield* Effect.forkChild(
      Effect.forEach(tabs, (t) => Effect.flip(Stream.runDrain(t.engine.changes(name, root))), {
        concurrency: "unbounded",
      }),
    )
    yield* worker.progress.until(() => worker.waiting.length === 2 && worker.opens.length === 2)
    for (const p of worker.ports) {
      p.deliver({ kind: "plugin" })
      expect(p.closes).toBe(0)
      p.deliver({ ...version, kind: "Response", ok: true })
      p.crash()
    }
    for (const failure of [...(yield* Fiber.join(reads)), ...(yield* Fiber.join(subscriptions))])
      expect(failure).toMatchObject({ _tag: "GenerationProtocolFailure", generation: "generation-1" })
    for (const t of tabs)
      expect(yield* Effect.flip(t.engine.snapshot(name, root))).toBeInstanceOf(
        Engine.GenerationProtocolFailure,
      )
    expect(worker.ports.map((p) => p.closes)).toEqual([1, 1])
  }),
)

it.effect("a tab reads a later release, and asks for a reload when it speaks no shared version", () =>
  Effect.gen(function* () {
    const greeting = { kind: "Greeting", status: "later" }
    const worker = new WorkerHarness()
    worker.boot()
    const page = yield* tab(worker)
    yield* page.engine.snapshot(name, root)
    const [port] = worker.ports
    port!.deliver({ ...version, ...greeting, versions: [BrowserWireVersion, 99], extra: true })
    port!.deliver({ ...version, kind: "Later", generation: port!.generation })
    port!.deliver({ __motiveBrowser: 99, kind: "Response", ok: "maybe" })
    yield* page.engine.snapshot(name, root)
    expect(worker.ports).toHaveLength(1)
    port!.deliver({ __motiveBrowser: 99, ...greeting, versions: [99] })
    const failure = { _tag: "GenerationProtocolFailure", reason: "ReloadRequired" }
    expect(yield* Effect.flip(page.engine.snapshot(name, root))).toMatchObject(failure)
    // Another connection would only start this release's worker again.
    expect(yield* Effect.flip(page.engine.snapshot(name, root))).toMatchObject(failure)
    expect(worker.ports).toHaveLength(1)
  }),
)

it.effect("visibility and periodic heartbeats follow the current generation and stop at scope close", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    const a = yield* tab(worker)
    yield* a.engine.start(name, root)
    worker.visibility.visibilityState = "hidden"
    worker.visibility.show()
    worker.visibility.visibilityState = "visible"
    worker.visibility.show()
    yield* TestClock.adjust(100)
    worker.handoff()
    yield* a.engine.snapshot(name, root)
    yield* TestClock.adjust(100)
    yield* a.close
    yield* TestClock.adjust(100)
    expect(worker.messages.filter((m) => m.kind === "Heartbeat").map((m) => m.generation)).toEqual([
      "generation-1",
      "generation-1",
      "generation-2",
    ])
  }),
)

it.effect("inspection refuses an unknown undo operation in a version-one worker reply", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.undoJson = JSON.stringify({
      fields: [{ path: ["note"], spliceV2: [1] }],
      removed: [],
      replaced: [],
      changed: [],
    })
    const { inspect } = yield* tab(worker, false)
    expect(yield* Effect.flip(inspect.steps(target))).toBeInstanceOf(Engine.GenerationProtocolFailure)
  }),
)

it.effect("inspection decodes UTC and optional fields and retries every read", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    const { inspect } = yield* tab(worker, false)
    worker.failNext = "retire"
    const head = Option.getOrThrow(yield* inspect.headCheckpoint(target))
    expect(DateTime.toEpochMillis(head.updatedAt)).toBe(517)
    expect(head.incidentId).toEqual(Option.none())
    worker.failNext = "before"
    expect((yield* inspect.members(target))[0]).toEqual({ mountId: "m", memberKey: "k", member: {} })
    worker.failNext = "before"
    expect(DateTime.toEpochMillis((yield* inspect.steps({ ...target, fromSeq: 1 }))[0]!.occurredAt)).toBe(
      300,
    )
    worker.failNext = "before"
    expect(yield* inspect.outboxPending(target)).toMatchObject([
      {
        source: "Step",
        nextDeliverAt: Option.some(DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => 41.5)),
      },
      { source: "Held", nextDeliverAt: Option.none() },
    ])
    worker.failNext = "before"
    expect(
      (yield* inspect.instancesByStatus({ chartName: name, status: "running" }))[0]!.incidentId,
    ).toEqual(Option.some("incident"))
    worker.failNext = "before"
    expect(DateTime.toEpochMillis((yield* inspect.parkJournal(target))[0]!.occurredAt)).toBe(408)
    expect(worker.ports).toHaveLength(7)
  }),
)
// Separate streams ensure adding a fault site does not silently change the
// workload or the scheduling choices for a failing seed.
function random(seed: number, salt: number) {
  let state = (seed ^ salt) >>> 0
  return (limit: number) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return Math.floor(((state >>> 0) / 4294967296) * limit)
  }
}
it.effect("seeded multi-tab succession matches a command and cursor model", () =>
  Effect.gen(function* () {
    const sometimes = { postCommitReceipt: 0, unkeyedUnknown: 0, streamResume: 0, concurrentDelivery: 0 }
    const seeds = 240
    for (let seed = 1; seed <= seeds; seed++) {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const workload = random(seed, 0x355fc137),
            faults = random(seed, 0x98d5b7ef),
            schedule = random(seed, 0xbc409551)
          const worker = new WorkerHarness()
          const clients = yield* Effect.forEach(Array.from({ length: 2 + (seed % 2) }), () =>
            Effect.map(tab(worker), (a) => a.engine),
          )
          const pick = () => clients[workload(clients.length)]!
          worker.failNext = faults(2) ? "after" : "retire"
          yield* pick().start(name, root)
          const seen: number[] = []
          const reader = yield* Effect.forkChild(
            pick()
              .changes(name, root)
              .pipe(
                Stream.runForEach((change) =>
                  Effect.sync(() => {
                    seen.push(change.cursor.seq)
                    worker.progress.signal()
                  }),
                ),
              ),
          )
          yield* worker.progress.until(() => seen.length === 1)
          let count = 0,
            seq = 1
          const keys = new Set<string>()
          for (let round = 0; round < 4; round++) {
            const at = workload(clients.length),
              left = clients[at]!,
              right = clients[(at + 1) % clients.length]!
            const key = seed + "/" + round,
              n = 1 + workload(8),
              delta = 1 + workload(9)
            const input = save(key, n)
            const failure = ([undefined, "before", "after", "retire"] as const)[faults(4)]
            worker.hold = true
            const keyed = yield* Effect.forkChild(Effect.result(left.send(name, root, input)))
            const plain = yield* Effect.forkChild(Effect.result(right.send(name, root, add(delta))))
            yield* worker.progress.until(() => worker.waiting.length === 2)
            input.key = "overwritten"
            input.edit.n = -99
            const first = schedule(2)
            const firstOp = worker.waiting[first]!.request.op
            const keyedFirst = firstOp.op === "Send" && firstOp.messageId !== undefined
            if (worker.waiting[0]!.port === worker.waiting[1]!.port)
              throw new Error("Expected independent tabs")
            worker.hold = false
            worker.failNext = failure
            worker.release(first)
            worker.release()
            const saved = yield* Fiber.join(keyed)
            const added = yield* Fiber.join(plain)
            const label = "seed " + seed + " round " + round
            // A killed generation loses both replies. Only the first delivery can
            // already have committed, and only the keyed delivery will be repeated.
            const plainCommitted = !failure || (!keyedFirst && failure === "after")
            const expectedReceipt = seq + 1 + Number(plainCommitted && !keyedFirst)
            keys.add(key)
            count += n + (plainCommitted ? delta : 0)
            seq += 1 + Number(plainCommitted)
            if (
              saved._tag === "Failure" ||
              saved.success.outcome !== "Handled" ||
              saved.success.position.seq !== expectedReceipt
            )
              throw new Error(label + " keyed receipt")
            if (failure === "after" && keyedFirst && "contentDigest" in saved.success)
              sometimes.postCommitReceipt++
            if (failure) {
              if (added._tag !== "Failure" || added.failure._tag !== "GenerationOutcomeUnknown")
                throw new Error(label + " unknown unkeyed outcome")
              sometimes.unkeyedUnknown++
            } else {
              if (added._tag !== "Success" || added.success.outcome !== "Handled")
                throw new Error(label + " concurrent response")
              sometimes.concurrentDelivery++
            }
            expect(worker.receipts.size).toBe(keys.size)
            expect(worker.commits.filter((op) => op.messageId === key).map((op) => op.event)).toEqual([
              save(key, n),
            ])
            if (workload(2)) yield* pick().start(name, root)
            if (faults(3) === 0) worker.failNext = "before"
            const snapshot = yield* pick().snapshot(name, root)
            expect([snapshot.seq, checkCount(snapshot)]).toEqual([seq, count])
            yield* worker.progress.until(() => seen.length >= seq)
            expect(seen).toEqual(Array.from({ length: seq }, (_, i) => i + 1))
            if (failure && worker.opens.some((m) => m.op.op === "Changes" && m.op.after !== undefined))
              sometimes.streamResume++
          }
          yield* TestClock.adjust(schedule(4))
          worker.failNext = faults(2) ? "after" : undefined
          const end = yield* Effect.result(pick().interrupt(name, root))
          if (end._tag === "Failure") expect(end.failure._tag).toBe("GenerationOutcomeUnknown")
          yield* Fiber.join(reader)
          expect(seen).toEqual(Array.from({ length: seq + 1 }, (_, i) => i + 1))
          expect(worker.last._tag).toBe("Interrupted")
        }),
      )
    }
    globalThis.console.log("Browser DST", JSON.stringify({ seeds, sometimes }))
    for (const value of Object.values(sometimes)) expect(value).toBeGreaterThan(0)
  }),
)
it.effect(
  "restores history into real state classes, validates terminal results and rejects corrupt heads",
  () =>
    Effect.gen(function* () {
      const program = compile(Ticket.TicketChart)
      let frame = Kernel.boot(program, { ticketId: "42" }, { instanceId: root }).snapshot
      for (const event of [
        Ticket.Assign.make({ assignee: "Sam" }),
        Ticket.Pause.make({ reason: "review" }),
        Ticket.Resume.make({}),
        Ticket.Resolve.make({ summary: "done" }),
      ]) {
        const next = Kernel.step(program, frame, { _tag: "Event", event }).snapshot
        frame = yield* Protocol.decodeWireSnapshot(program, root, yield* Protocol.encodeWireSnapshot(next))
        expect(frame.configuration).toEqual(next.configuration)
        expect(frame.states[0]).toBeInstanceOf(Ticket.Ticket)
      }
      expect(frame.value).toEqual({ assignee: "Sam", summary: "done" })
      const wire = yield* Protocol.encodeWireSnapshot(frame)
      for (const headJson of [
        "invalid JSON",
        wire.headJson.replace('"version":1', '"version":2'),
        wire.headJson.replace('"status":"Done"', '"status":"Running"'),
      ]) {
        const error = yield* Effect.flip(
          Protocol.decodeWireSnapshot(program, root, { ...wire, headJson }, { phase: "Reply" }),
        )
        expect(error).toMatchObject({ _tag: "CheckpointIncompatible", phase: "Reply", seq: frame.seq })
      }
    }),
)

it.effect("a missing or stale plan cannot describe a chart with mounted work", () =>
  Effect.gen(function* () {
    const frame = Kernel.boot(compile(parent), undefined, { instanceId: root }).snapshot
    const child = frame.children[0]!
    const mountId = frame.program.mounts[child.mount]!.id
    const stale = { _tag: "Start", mountId, ref: "other" } as const
    for (const step of [{}, { plan: [stale] }]) {
      const error = yield* Effect.flip(Protocol.decodeWirePlan(frame, step))
      expect(error).toMatchObject({
        _tag: "CheckpointIncompatible",
        phase: "Reply",
        artifact: "Plan",
        seq: frame.seq,
      })
    }
    const bare = Kernel.boot(compile(draft), undefined, { instanceId: root }).snapshot
    expect((yield* Protocol.decodeWirePlan(bare, {})).plan).toEqual([])
  }),
)

it.effect("shares one weighted provider image and child family keys across client and worker codecs", () =>
  Effect.gen(function* () {
    const members = draft.each("Drafts")
    const pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).classify(
      Resource.ServiceClass.make(["fast", "normal"]),
    )
    const read = Activity.make("Read", {
      input: Schema.Struct({ slot: pool.Input }),
      success: Schema.String,
    })
    const table = Rules.of<typeof Workspace>()
    class Workspace extends State.Atomic<Workspace>()("Workspace") {
      static rules = table(this, ({ provide, invoke, on, spawn }) => [
        provide(pool, {
          discipline: Resource.Discipline.weightedFair({ weights: { fast: 3, normal: 1 } }),
        }),
        invoke(read, () => ({ slot: pool.acquire("a", { serviceClass: "fast" }) })),
        on(read.Done),
        on(read.Error),
        spawn(members, () => ["", "__proto__", "draft"]),
      ])
    }
    const chart = Statechart.make(Workspace)
    const before = Kernel.boot(compile(chart), undefined, { instanceId: root }).snapshot
    const wire = yield* Protocol.encodeWireSnapshot(before)
    const row = wire.providers[0]!
    const reg = yield* chart.registration({ activities: { Read: () => Effect.succeed("read") } }).pipe(
      Effect.provide(
        pool.toLayer(
          pool.of({
            acquire: () => Effect.succeed("value"),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    )
    const worker = yield* BrowserCodec.encodeWireSnapshot(reg, before)
    expect(wire.providers).toEqual(worker.providers)
    expect(JSON.parse(row.ledgerJson)).toMatchObject({
      capacity: null,
      retention: [],
      entries: [{ requester: { instanceId: root }, finish: ["1", "3"] }],
    })
    for (const frame of [
      yield* Protocol.decodeWireSnapshot(chart, root, worker),
      yield* BrowserCodec.decodeWireSnapshot(reg, root, wire),
    ]) {
      const book = frame.facets.providers[row.providerId]!.ledger
      expect(book.capacity).toBe(Infinity)
      expect(book.entries[0]?.finish).toEqual([1n, 3n])
      expect(new Set(frame.children.map((m) => m.key))).toEqual(new Set(["", "__proto__", "draft"]))
      expect(frame.activities[0]?.claims?.[0]?.key).toBe("a")
    }
    const decode = (change: object) =>
      Protocol.decodeWireSnapshot(chart, root, {
        ...wire,
        providers: [{ ...row, ledgerJson: JSON.stringify({ ...JSON.parse(row.ledgerJson), ...change }) }],
      })
    const [entry] = JSON.parse(row.ledgerJson).entries
    for (const finish of [
      undefined,
      {},
      ["1", "0"],
      ["2", "6"],
      ["01", "3"],
      ["0", "1"],
      ["1", "3", "1"],
    ]) {
      expect(yield* Effect.flip(decode({ entries: [{ ...entry, finish }] }))).toBeInstanceOf(
        Engine.CheckpointIncompatible,
      )
    }
    expect(yield* Effect.flip(decode({ totals: { fast: ["1", "3"], normal: ["0", "1"] } }))).toBeInstanceOf(
      Engine.CheckpointIncompatible,
    )
    const missingOwner = row.ledgerJson.replace('"requester":', '"missing":')
    expect(
      yield* Effect.flip(
        Protocol.decodeWireSnapshot(chart, root, {
          ...wire,
          providers: [{ ...row, ledgerJson: missingOwner }],
        }),
      ),
    ).toBeInstanceOf(Engine.CheckpointIncompatible)
    expect(
      yield* Effect.flip(
        Protocol.decodeWireSnapshot(chart, root, {
          ...wire,
          members: [...wire.members, wire.members[0]!],
        }),
      ),
    ).toBeInstanceOf(Engine.CheckpointIncompatible)
  }),
)

it.effect("correlates reversed replies on a single lazy connection and ignores cancelled work", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { engine } = yield* tab(worker)
    worker.hold = true
    const a = yield* Effect.forkChild(engine.send(name, root, add(4), { messageId: "first" }))
    yield* worker.progress.until(() => worker.waiting.length === 1)
    const b = yield* Effect.forkChild(engine.send(name, root, add(8), { messageId: "second" }))
    yield* worker.progress.until(() => worker.waiting.length === 2)
    expect(worker.ports).toHaveLength(1)
    worker.release(1)
    worker.release()
    expect(yield* Fiber.join(a)).toMatchObject({ position: { seq: 3 } })
    expect(yield* Fiber.join(b)).toMatchObject({ position: { seq: 2 } })
    const interrupted = yield* Effect.forkChild(engine.send(name, root, save("cancelled")))
    yield* worker.progress.until(() => worker.waiting.length === 1)
    yield* Fiber.interrupt(interrupted)
    worker.handoff()
    worker.hold = false
    expect(checkCount(yield* engine.snapshot(name, root))).toBe(12)
    expect(worker.sends.filter((m) => m.messageId === "cancelled")).toHaveLength(1)
  }),
)

it.effect("bounds a slow subscriber and restarts its producer from the last consumed cursor", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { engine } = yield* tab(worker)
    for (let i = 0; i < 72; i++) worker.execute({ op: "Send", ...target, event: add() })
    const seen = yield* engine.changes(name, root, { after: { seq: 1 } }).pipe(
      Stream.take(72),
      Stream.map((change) => change.cursor.seq),
      Stream.runCollect,
    )
    expect(seen).toEqual(Array.from({ length: 72 }, (_, i) => i + 2))
    expect(worker.opens.map((m) => (m.op.op === "Changes" ? m.op.after?.seq : undefined))).toEqual([
      1, 33, 65,
    ])
    expect(worker.active[0]?.streams.size).toBe(0)
  }),
)

it.effect("a tab times out at a future View position after 30 seconds", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { engine } = yield* tab(worker)
    const after = { chart: name, instance: root, seq: 2 }
    const pending = yield* Effect.forkChild(engine.readView(surface, root, "parity", { after }))
    yield* worker.progress.until(() => worker.opens.length === 1)
    yield* TestClock.adjust(29_999)
    expect(pending.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(1)
    expect(yield* Effect.flip(Fiber.join(pending))).toMatchObject({ _tag: "PositionMismatch", floor: 2 })
    yield* engine.send(name, root, add())
    expect((yield* engine.readView(surface, root, "parity", { after })).position).toEqual(after)
  }),
)

it.effect("omits undefined optional event fields before sending a keyed command from a tab", () =>
  Effect.gen(function* () {
    const worker = new WorkerHarness()
    worker.boot()
    const { ctx } = yield* tab(worker)
    const client = (yield* draft.client.pipe(Effect.provide(ctx)))(root)
    const edit = { n: 1, note: undefined }
    yield* client.send.Save({ key: "a", edit })
    expect(worker.sends[0]?.event).toStrictEqual({ _tag: "Save", key: "a", edit: { n: 1 } })
    expect(Object.hasOwn(edit, "note")).toBe(true)
    yield* client.send.Save({ key: "a", edit: { n: 1 } })
    expect(worker.commits).toHaveLength(1)
  }),
)
