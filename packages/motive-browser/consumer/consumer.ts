import { Effect, Layer, Option, Queue } from "effect"
import { Selection, StatechartEngine as Engine, type SendResult, type Statechart } from "@radiantops/motive"
import {
  type BrowserGeneration,
  BrowserInspect,
  BrowserStatechartClient,
  type IndexedDbStorageService,
  IndexedDbStore,
  IndexedDbStoreAccessError,
  RecoveryReadiness,
  type PortLike,
  type PortMessageEvent,
} from "@radiantops/motive-browser"
import {
  BrowserWireVersion,
  IndexedDbStorage,
  Protocol,
  deriveBrowserEventPrimaryKey,
  type ClientWireMessage,
  type WireInspectHead,
  type WireRequestOp,
  type WireSendReply,
  type WorkerWireMessage,
} from "@radiantops/motive-browser/internal"
import {
  DeskChart,
  Editorial,
  Legal,
  TicketChart,
  assignedBanner,
  bindDesk,
  bindTicket,
  registrations,
  resident,
  serve,
  storage,
  worker,
} from "./exporter.js"

type Matches<A, B> = [A, B] extends [B, A] ? (0 extends 1 & A ? false : true) : false
type Prove<A extends true> = A
type Ticket = Effect.Success<ReturnType<typeof bindTicket>>
type Desk = Effect.Success<ReturnType<typeof bindDesk>>
type Page = Engine.StatechartEngine | Engine.StatechartOps | BrowserInspect
type Generation = Page | BrowserGeneration | RecoveryReadiness
type Bindings =
  | Statechart.Binding<typeof TicketChart.root, typeof TicketChart>
  | Statechart.Binding<typeof DeskChart.root, typeof DeskChart>
type WorkerError = Engine.StorageError | Engine.GenerationProtocolFailure
type ApprovalError = Exclude<Engine.SendError, Engine.GenerationOutcomeUnknown>
type Banner = { subject: string; assignments: number; assignee: string }

export function calls(ticket: Ticket, desk: Desk) {
  return {
    assign: ticket.send.Assign({ assignee: "Ada" }),
    read: ticket.read(assignedBanner),
    legal: desk.send.Legal.Approve({ id: "same" }),
    editorial: desk.send.Editorial.Approve({ id: "same" }),
  }
}
type Calls = ReturnType<typeof calls>
export type Proof = [
  Prove<Matches<Layer.Success<typeof resident>, Page>>,
  Prove<Matches<Layer.Error<typeof resident>, Engine.GenerationProtocolFailure>>,
  Prove<Matches<Layer.Services<typeof resident>, never>>,
  Prove<Matches<Layer.Success<typeof worker>, Generation | Bindings>>,
  Prove<Matches<Layer.Error<typeof worker>, WorkerError>>,
  Prove<Matches<Layer.Services<typeof worker>, IndexedDbStorageService>>,
  Prove<Matches<Layer.Success<typeof storage>, IndexedDbStorageService | BrowserInspect>>,
  Prove<Matches<Layer.Error<typeof storage>, IndexedDbStoreAccessError>>,
  Prove<Matches<Layer.Services<typeof storage>, never>>,
  Prove<Matches<Extract<keyof typeof IndexedDbStore, "createStores">, never>>,
  Prove<Matches<Extract<keyof typeof IndexedDbStore, "ensureStores">, never>>,
  Prove<Matches<Effect.Services<ReturnType<typeof serve>>, never>>,
  Prove<Matches<Effect.Error<ReturnType<typeof serve>>, WorkerError | IndexedDbStoreAccessError>>,
  Prove<Matches<Ticket, Statechart.Client<typeof TicketChart>>>,
  Prove<Matches<Desk, Statechart.Client<typeof DeskChart>>>,
  Prove<Matches<Effect.Services<ReturnType<typeof bindTicket>>, Engine.StatechartEngine>>,
  Prove<Matches<Effect.Error<ReturnType<typeof bindTicket>>, Engine.DeclareError>>,
  Prove<Matches<keyof Ticket["send"], "Assign" | "Reassign">>,
  Prove<Matches<keyof Desk["send"], "Legal" | "Editorial">>,
  Prove<Matches<Parameters<Ticket["send"]["Assign"]>, [props: { readonly assignee: string }]>>,
  Prove<Matches<Parameters<Desk["send"]["Legal"]["Approve"]>, [props: { readonly id: string }]>>,
  Prove<Matches<Selection.ResultOf<typeof assignedBanner>["assignee"], string>>,
  Prove<Matches<Effect.Success<Calls["assign"]>, SendResult>>,
  Prove<Matches<Effect.Error<Calls["assign"]>, Engine.SendError>>,
  Prove<Matches<Effect.Services<Calls["assign"]>, never>>,
  Prove<Matches<Effect.Success<Calls["read"]>, Option.Option<Banner>>>,
  Prove<Matches<Effect.Error<Calls["read"]>, Engine.SnapshotError>>,
  Prove<Matches<Effect.Services<Calls["read"]>, never>>,
  Prove<Matches<Effect.Success<Calls["legal"]>, SendResult>>,
  Prove<Matches<Effect.Error<Calls["legal"]>, ApprovalError>>,
  Prove<Matches<Effect.Services<Calls["legal"]>, never>>,
  Prove<Matches<Effect.Success<Calls["editorial"]>, SendResult>>,
  Prove<Matches<Effect.Error<Calls["editorial"]>, ApprovalError>>,
  Prove<Matches<Effect.Services<Calls["editorial"]>, never>>,
]

const legalKey = deriveBrowserEventPrimaryKey("Legal/Approve", "same")
const editorialKey = deriveBrowserEventPrimaryKey("Editorial/Approve", "same")
const bareKey = deriveBrowserEventPrimaryKey("Approve", "same")
if (new Set([legalKey, editorialKey, bareKey]).size !== 3) throw Error("Approval keys collided")

// Execute the page's requests on a real engine. Only the worker port and
// inspection timestamp are synthetic. The page sees structured clones.
function execute(engine: Engine.StatechartEngine["Service"], op: WireRequestOp) {
  return Effect.gen(function* () {
    switch (op.op) {
      case "Start":
        return yield* engine.start(op.chartName, op.instanceId, op.input)
      case "Send": {
        const { chartName, instanceId, event, messageId, primaryKeyHeader } = op
        if (chartName === DeskChart.name) {
          const address = typeof event === "object" && event && "_tag" in event ? event._tag : undefined
          const key =
            address === "Legal/Approve"
              ? legalKey
              : address === "Editorial/Approve"
                ? editorialKey
                : undefined
          if (!key || messageId !== "same" || primaryKeyHeader !== key) throw Error("Wrong approval header")
        }
        const ack = yield* engine.send(chartName, instanceId, event, {
          ...(messageId !== undefined && { messageId }),
        })
        if (ack.outcome !== "Handled") return { kind: ack.outcome } satisfies WireSendReply
        if ("key" in ack) return { kind: "Receipt", receipt: ack } satisfies WireSendReply
        const { outcome, committed, microsteps, trace, family, snapshot } = ack.result
        return {
          kind: "Step",
          position: ack.position,
          meta: ack.meta,
          outcome,
          committed,
          microsteps,
          trace: trace ?? [],
          family,
          snapshot: yield* Protocol.encodeWireSnapshot(snapshot),
        } satisfies WireSendReply
      }
      case "Snapshot":
        return yield* Protocol.encodeWireSnapshot(yield* engine.snapshot(op.chartName, op.instanceId))
      case "InspectHeadCheckpoint": {
        const snapshot = yield* engine.snapshot(op.target.chartName, op.target.instanceId)
        const { seq, headJson } = yield* Protocol.encodeWireSnapshot(snapshot)
        return {
          ...op.target,
          seq,
          headJson,
          epoch: 1,
          lineageJson: "{}",
          birthDigest: null,
          resolving: null,
          through: 0,
          status: snapshot._tag.toLowerCase(),
          updatedAtMs: 0,
          incidentId: null,
        } satisfies WireInspectHead
      }
      default:
        throw Error("Unexpected request " + op.op)
    }
  })
}

const smoke = Effect.gen(function* () {
  const unavailable = yield* Effect.result(
    IndexedDbStorage.make({ database: "smoke", namespace: "main", durability: "strict" }),
  )
  if (
    unavailable._tag !== "Failure" ||
    !(unavailable.failure instanceof IndexedDbStoreAccessError) ||
    unavailable.failure.reason !== "IndexedDBUnavailable"
  )
    throw Error("Expected explicit failure without IndexedDB")

  const engine = yield* Engine.StatechartEngine
  const requests = yield* Queue.unbounded<ClientWireMessage>()
  const listeners = new Set<(event: PortMessageEvent) => void>()
  let closed = 0
  const port: PortLike = {
    addEventListener(type, listener) {
      if (type === "message") listeners.add(listener)
    },
    removeEventListener(type, listener) {
      if (type === "message") listeners.delete(listener)
    },
    postMessage(data) {
      const parsed = Protocol.parseClientWireMessage(structuredClone(data))
      if (parsed._tag !== "Valid") throw Error("Invalid client message")
      Queue.offerUnsafe(requests, parsed.message)
    },
    close() {
      closed++
    },
  }
  function respond(data: WorkerWireMessage) {
    for (const listener of listeners) listener({ data: structuredClone(data) })
  }
  const generation = "desk-1"
  const header = { __motiveBrowser: BrowserWireVersion, generation } as const
  const responder = Effect.forever(
    Effect.gen(function* () {
      const message = yield* Queue.take(requests)
      if (message.kind === "Hello")
        return respond({
          ...header,
          kind: "Welcome",
          charts: [TicketChart.name, DeskChart.name],
          storeId: "desk",
        })
      if (message.generation !== generation) throw Error("Wrong generation")
      if (message.kind === "Heartbeat") return respond({ ...header, kind: "HeartbeatAck" })
      if (message.kind !== "Request") throw Error("Unexpected message " + message.kind)
      const value = yield* execute(engine, message.op)
      respond({ ...header, kind: "Response", requestId: message.requestId, ok: true, value })
    }),
  )
  const page = BrowserStatechartClient.layerResident({
    workerUrl: "/desk.worker.js",
    workerName: "ticket-desk",
    workerFactory: () => ({ port }),
  })
  const visit = Effect.gen(function* () {
    const ticket = yield* bindTicket("42")
    const desk = yield* bindDesk("reviews")
    const { assign, read, legal, editorial } = calls(ticket, desk)
    const start = yield* ticket.start({ subject: "Missing invoice" })
    if (start.outcome !== "Started" || Option.isSome(yield* read)) throw Error("Wrong initial ticket")
    const reply = yield* assign
    const banner = Option.getOrThrow(yield* read)
    if (
      reply._tag !== "Handled" ||
      reply.position.seq !== 2 ||
      banner.assignee !== "Ada" ||
      banner.subject !== "Missing invoice" ||
      banner.assignments !== 1
    )
      throw Error("Wrong assignment")
    const head = Option.getOrThrow(
      yield* (yield* BrowserInspect).headCheckpoint({
        chartName: ticket.chartName,
        instanceId: ticket.id,
      }),
    )
    if (head.seq !== reply.position.seq || head.status !== "running") throw Error("Wrong head")
    yield* desk.start()
    const first = yield* legal
    const legalApproval = yield* desk.read(DeskChart.at(Legal.Approved).select())
    const editorialApproval = DeskChart.at(Editorial.Approved).select()
    if (
      Option.getOrThrow(legalApproval).id !== "same" ||
      Option.isSome(yield* desk.read(editorialApproval))
    )
      throw Error("Legal approval crossed placements")
    const second = yield* editorial
    if (
      first._tag !== "Handled" ||
      first.position.seq !== 2 ||
      second._tag !== "Handled" ||
      second.position.seq !== 3 ||
      Option.getOrThrow(yield* desk.read(editorialApproval)).id !== "same"
    )
      throw Error("Approvals did not commit independently")
    return head
  })
  const head = yield* Effect.raceFirst(visit.pipe(Effect.provide(page)), responder)
  if (closed !== 1 || listeners.size !== 0) throw Error("Leaked page connection")
  const committed = yield* engine.snapshot(head.chartName, head.instanceId)
  const wire = yield* Protocol.encodeWireSnapshot(committed)
  const restored = yield* Protocol.decodeWireSnapshot(TicketChart, head.instanceId, wire)
  const selection = Option.getOrThrow(Selection.option(assignedBanner, restored))
  if (
    restored.seq !== head.seq ||
    wire.headJson !== JSON.stringify(head.head) ||
    selection.assignee !== "Ada"
  )
    throw Error("Snapshot did not round-trip")
  return { sequence: restored.seq, ...selection, storage: unavailable.failure.reason, approvals: 2 }
})

const memory = registrations.pipe(Layer.provideMerge(Engine.layerMemory))
console.log(await Effect.runPromise(smoke.pipe(Effect.scoped, Effect.provide(memory))))
