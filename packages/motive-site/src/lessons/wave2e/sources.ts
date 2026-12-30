// Generated from charts by wave2e.test.ts --update.
export const sources = {
  capture: `import {
  Activity,
  Provenance,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import type { StepMeta } from "@radiantops/motive/driver"
import { Effect, Layer, Option, Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", { amountCents: Schema.Int })
export const CheckRisk = Activity.make("CheckRisk", {
  input: Schema.Struct({ amountCents: Schema.Int }),
  success: Schema.Struct({ approved: Schema.Literal(true) }),
})
export const Hold = Timer.relative("Hold")

const rules = Rules.of<typeof Capture>()
export class Capture extends State.Compound<Capture>()("Capture") {
  static states = States.make(() => [Open, Authorizing, Reserved, Expired])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Reserve, Authorizing, ({ event }) => ({ amountCents: event.amountCents })),
  ])
}
export class Authorizing extends State.Atomic<Authorizing>()("Authorizing", {
  amountCents: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CheckRisk, ({ state }) => ({ amountCents: state.amountCents })),
    on(CheckRisk.Done, Reserved, ({ state }) => ({ amountCents: state.amountCents })),
  ])
}
export class Reserved extends State.Atomic<Reserved>()("Reserved", {
  amountCents: Schema.Int,
}) {
  static rules = rules(this, ({ arm, on }) => [arm(Hold), on(Hold.Done, Expired)])
}
export class Expired extends State.Done<Expired>()("Expired") {}
export const CaptureChart = Statechart.make(Capture, { accepts: Reserve })
export const simulation = Simulator.make(CaptureChart, { name: "42", timers: { Hold: "10 seconds" } })

const BaseContext = Schema.Struct({
  caseId: Schema.String,
  desk: Schema.String,
  route: Schema.Struct({ region: Schema.String }),
})
const DeskOverride = Schema.Struct({
  desk: Schema.String,
  route: Schema.Struct({ lane: Schema.Int }),
})

export function correlate<A, E, R>(send: Effect.Effect<A, E, R>) {
  return send.pipe(
    Provenance.annotateCorrelation(DeskOverride, {
      desk: "refunds",
      route: { lane: 2 },
    }),
    Provenance.withCorrelation(BaseContext, {
      caseId: "C7",
      desk: "sales",
      route: { region: "west" },
    }),
  )
}

export const runCaptureTrace = Effect.gen(function* () {
  const observed: Array<{
    stage: string
    meta: StepMeta
    ambient: Option.Option<Provenance.CorrelationEnvelope>
    fromProvenance: Option.Option<Provenance.CorrelationEnvelope>
  }> = []
  const observe = (stage: string, meta: StepMeta, provenance: StatechartEngine.Provenance) =>
    Effect.gen(function* () {
      const ambient = yield* Provenance.CurrentCorrelation
      const fromProvenance = Provenance.correlationOf(provenance)
      observed.push({ stage, meta, ambient, fromProvenance })
    })

  const context = yield* CaptureChart.toLayer({
    activities: {
      CheckRisk: ({ meta, provenance }) =>
        Effect.as(observe("CheckRisk", meta, provenance), { approved: true as const }),
    },
    timers: {
      Hold: ({ meta, provenance }) => Effect.as(observe("Hold", meta, provenance), "20 millis" as const),
    },
  }).pipe(
    Layer.provideMerge(StatechartEngine.layerMemory),
    Layer.build,
    Provenance.withCorrelation(BaseContext, {
      caseId: "REG-ONLY",
      desk: "bootstrap",
      route: { region: "unused" },
    }),
  )

  return yield* Effect.gen(function* () {
    const client = (yield* CaptureChart.client)(Statechart.id("42"))
    yield* client.start()
    yield* correlate(client.send.Reserve({ amountCents: 4900 }))
    yield* client.awaitTerminal
    const { entries } = yield* client.timeline({ fromSeq: 1, limit: 10 })
    const rows = entries.map((row) => ({
      chartName: CaptureChart.name,
      instanceId: "42",
      seq: row.seq,
      occurredAt: row.occurredAt,
      event: row.event,
      state: row.snapshot.configuration,
      provenance: row.provenance,
    }))
    return { observed, rows }
  }).pipe(Effect.provide(context))
}).pipe(Effect.scoped)
`,
  coordinator: `import { Activity, type Child, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Cause, Effect, Result, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Replace = Schema.TaggedStruct("Replace", {})
const indexer = Rules.of<typeof Indexer>()
export class Indexer extends State.Compound<Indexer>()("Indexer") {
  static states = States.make(() => [Indexing, Finished, Failed])
}
export class Indexing extends State.Atomic<Indexing>()("Indexing") {
  static rules = indexer(this, ({ on }) => [
    on(Finish, Finished, () => "indexed"),
    on(Fail, Failed, () => "offline"),
  ])
}
export class Finished extends State.Done<Finished>()("Finished", Schema.String) {}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const IndexerChart = Statechart.make(Indexer, { accepts: [Finish, Fail] })

export const FetchRecord = Activity.make("FetchRecord", { success: Schema.String, error: Schema.String })
export const IndexerSite: Child.Named<typeof IndexerChart.spec, "IndexerSite", "single"> =
  IndexerChart.as("IndexerSite")
const rules = Rules.of<typeof Coordinator>()
export class Coordinator extends State.Parallel<Coordinator>()("Coordinator") {
  static states = States.make(() => [ActivityLane, ChildLane])
}
export class ActivityLane extends State.Compound<ActivityLane>()("ActivityLane") {
  static states = States.make(() => [Fetching, Fetched, Unavailable])
}
export class Fetching extends State.Atomic<Fetching>()("Fetching") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FetchRecord),
    on(Replace, Fetching).reenter(),
    on(FetchRecord.Done, Fetched, ({ event }) => ({ record: event.value })),
    on(FetchRecord.Error, Unavailable, ({ event }) => ({ reason: event.error })),
  ])
}
export class Fetched extends State.Atomic<Fetched>()("Fetched", {
  record: Schema.String,
}) {}
export class Unavailable extends State.Atomic<Unavailable>()("Unavailable", { reason: Schema.String }) {}
export class ChildLane extends State.Compound<ChildLane>()("ChildLane") {
  static states = States.make(() => [Delegating, Indexed, Blocked])
}
export class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(IndexerSite),
    on(IndexerSite.Done, Indexed, ({ event }) => ({ result: event.value })),
    on(IndexerSite.Error, Blocked, ({ event }) => ({ reason: event.error })),
  ])
}
export class Indexed extends State.Atomic<Indexed>()("Indexed", { result: Schema.String }) {}
export class Blocked extends State.Atomic<Blocked>()("Blocked", { reason: Schema.String }) {}
export const CoordinatorChart = Statechart.make(Coordinator, { accepts: Replace })
export default CoordinatorChart

export const start = Simulator.make(CoordinatorChart)
export const alternatives = Effect.gen(function* () {
  const sim = yield* start
  const ref = sim.snapshot.activities[0]!.ref
  const success = sim.resolve(FetchRecord, "record 42", { ref })
  const failure = sim.reject(FetchRecord, Cause.fail("timeout"), { ref })
  const replaced = Result.getOrThrow(sim.send(Replace.make({})))
  const late = replaced.resolve(FetchRecord, "old record", { ref })
  const indexed = sim.resolveChild(IndexerSite, "indexed")
  const blocked = sim.rejectChild(IndexerSite, Cause.fail("offline"))
  return { success, failure, late, indexed, blocked }
})
`,
  document: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { PrimaryKey, Schema } from "effect"

type PublishBrand = { readonly brand: unique symbol }
export class Publish extends Schema.TaggedClass<Publish, PublishBrand>()("Publish", {
  request: Schema.String,
  edition: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}
export const IndexRequested = Schema.TaggedStruct("IndexRequested", {
  edition: Schema.Int,
})
const rules = Rules.of<typeof Document>()

export class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Draft, Published])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(Publish, Published).emit(IndexRequested, ({ event }) => ({ edition: event.edition })),
  ])
}
export class Published extends State.Atomic<Published>()("Published") {}

export const DocumentChart = Statechart.make(Document, { accepts: Publish })
`,
  door: `import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const OpenDoor = Schema.TaggedStruct("OpenDoor", {})
export const CloseDoor = Schema.TaggedStruct("CloseDoor", {})
export const Lock = Schema.TaggedStruct("Lock", {})
const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open, Locked])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, Open), on(Lock, Locked)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed)])
}
export class Locked extends State.Atomic<Locked>()("Locked") {}

export const DoorChart = Statechart.make(Door, { accepts: [OpenDoor, CloseDoor, Lock] })

export const start = Simulator.make(DoorChart, { name: "side-door" })
export const compare = Effect.gen(function* () {
  const saved = yield* start
  const opened = Result.getOrThrow(saved.send(OpenDoor.make({})))
  const locked = Result.getOrThrow(saved.send(Lock.make({})))
  const refused = Result.getOrThrow(locked.send(OpenDoor.make({})))
  const last = refused.trace.at(-1)
  const fork = yield* Simulator.fromSnapshot(DoorChart, opened.snapshot, {
    startAt: opened.now,
  })
  return { saved, opened, locked, last, fork }
})
`,
  heartbeat: `import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime, Effect } from "effect"

const Beat = Timer.relative("Beat")
const rules = Rules.of<typeof Heartbeat>()

class Heartbeat extends State.Atomic<Heartbeat>()("Heartbeat") {
  static rules = rules(this, ({ arm, on }) => [arm(Beat), on(Beat.Done).restart(Beat)])
}

const HeartbeatChart = Statechart.make(Heartbeat)

export function heartbeat(duration: number) {
  return Simulator.make(HeartbeatChart, { timers: { Beat: duration } })
}

export const listen = Effect.gen(function* () {
  const regular = yield* heartbeat(100)
  const immediate = yield* heartbeat(0)
  return {
    threeBeats: regular.advanceTo(DateTime.makeUnsafe(310)),
    runaway: immediate.advance(0),
  }
})
`,
  reconstruct: `import { Provenance, type StatechartEngine } from "@radiantops/motive"
import { Option } from "effect"

interface Position {
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
}
export interface IndexedStep extends Position {
  readonly provenance: StatechartEngine.Provenance
}
export type ChainLink =
  | { kind: "Step"; row: IndexedStep; hasCorrelation: boolean }
  | { kind: "PrunedAncestor"; target: Position; actionIndex: number }

const keyOf = ({ chartName, instanceId, seq }: Position) => JSON.stringify([chartName, instanceId, seq])

export function reconstructChain(rows: readonly IndexedStep[], start: Position) {
  const byKey = new Map(rows.map((row) => [keyOf(row), row]))
  const chain: ChainLink[] = []
  const visited = new Set<string>()
  let row = byKey.get(keyOf(start))
  while (row && !visited.has(keyOf(row))) {
    visited.add(keyOf(row))
    chain.push({
      kind: "Step",
      row,
      hasCorrelation: Option.isSome(Provenance.correlationOf(row.provenance)),
    })
    // On Cluster SQL, an Activity packet can end the walk here, even with every row retained.
    if (row.provenance._tag === "ExternalAdmission") break
    const { owner, seq, actionIndex } = row.provenance
    const target: Position = { ...owner, seq }
    row = byKey.get(keyOf(target))
    if (!row) chain.push({ kind: "PrunedAncestor", target, actionIndex })
  }
  return chain
}
`,
  risk: `import { Activity, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Context, Effect, Layer, Schema } from "effect"
import { RiskDeclined, sanitize } from "./sanitize.js"

export class RiskGateway extends Context.Service<
  RiskGateway,
  {
    readonly scoreHold: (input: {
      readonly amountCents: number
      readonly idempotencyKey: string
    }) => Promise<{ readonly approved: boolean }>
  }
>()("RiskGateway") {}

export const CheckRiskSafe = Activity.make("CheckRisk", {
  input: Schema.Struct({ amountCents: Schema.Int }),
  success: Schema.Struct({ approved: Schema.Boolean }),
  error: RiskDeclined,
})

export const scoreHold = ({
  input,
  idempotencyKey,
}: {
  input: { readonly amountCents: number }
  idempotencyKey: string
}) =>
  Effect.gen(function* () {
    const gateway = yield* RiskGateway
    const result = yield* Effect.tryPromise({
      try: () => gateway.scoreHold({ ...input, idempotencyKey }),
      catch: sanitize,
    }).pipe(Effect.orDie)
    if (!result.approved) return yield* new RiskDeclined({ code: "DECLINED" })
    return result
  })

const rules = Rules.of<typeof RiskReview>()
class RiskReview extends State.Compound<RiskReview>()("RiskReview") {
  static states = States.make(() => [Checking, Accepted, Declined, Unavailable])
}
class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CheckRiskSafe, () => ({ amountCents: 4900 })),
    on(CheckRiskSafe.Done, Accepted),
    on(CheckRiskSafe.Error, Declined),
    on(CheckRiskSafe.Defect, Unavailable),
  ])
}
class Accepted extends State.Done<Accepted>()("Accepted") {}
class Declined extends State.Done<Declined>()("Declined") {}
class Unavailable extends State.Done<Unavailable>()("Unavailable") {}

const review = Statechart.make(RiskReview)
const live = review.toLayer({ activities: { CheckRisk: CheckRiskSafe.of(scoreHold) } }).pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
  Layer.provide(
    Layer.succeed(RiskGateway, {
      scoreHold: () => Promise.reject(Object.assign(new Error("Synthetic failure"), { status: 502 })),
    }),
  ),
)

export const runReview = Effect.gen(function* () {
  const client = (yield* review.client)(Statechart.id("42"))
  yield* client.start()
  return (yield* client.awaitTerminal).configuration
}).pipe(Effect.provide(live), Effect.scoped)
`,
  sanitize: `import { Schema } from "effect"

export class RiskDeclined extends Schema.TaggedError<RiskDeclined, { readonly brand: unique symbol }>()(
  "RiskDeclined",
  {
    code: Schema.Literal("DECLINED"),
  },
) {}

export class SafeRiskDefect extends Schema.TaggedError<SafeRiskDefect, { readonly brand: unique symbol }>()(
  "SafeRiskDefect",
  {
    code: Schema.Literals(["UPSTREAM_502", "UNKNOWN"]),
    status: Schema.optionalKey(Schema.Int),
  },
) {}

export function sanitize(raw: unknown) {
  if (raw instanceof Error && "status" in raw && raw.status === 502) {
    return new SafeRiskDefect({ code: "UPSTREAM_502", status: 502 })
  }
  return new SafeRiskDefect({ code: "UNKNOWN" })
}
`,
  serviceWindow: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { DateTime, Effect, Result, Schema } from "effect"

export const RestartRight = Schema.TaggedStruct("RestartRight", {})
export const Deadline = Timer.relative("Deadline")
export const LeftDeadline = Deadline.as("LeftDeadline")
export const RightDeadline = Deadline.as("RightDeadline")
const rules = Rules.of<typeof ServiceWindow>()

export class ServiceWindow extends State.Parallel<ServiceWindow>()("ServiceWindow") {
  static states = States.make(() => [Left, Right])
}
export class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [LeftWaiting, LeftExpired])
}
export class LeftWaiting extends State.Atomic<LeftWaiting>()("LeftWaiting") {
  static rules = rules(this, ({ arm, on }) => [arm(LeftDeadline), on(LeftDeadline.Done, LeftExpired)])
}
export class LeftExpired extends State.Atomic<LeftExpired>()("LeftExpired") {}
export class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [RightWaiting, RightExpired])
}
export class RightWaiting extends State.Atomic<RightWaiting>()("RightWaiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(RightDeadline),
    on(RestartRight).restart(RightDeadline),
    on(RightDeadline.Done, RightExpired),
  ])
}
export class RightExpired extends State.Atomic<RightExpired>()("RightExpired") {}

export const ServiceWindowChart = Statechart.make(ServiceWindow, { accepts: RestartRight })
export const startAt = DateTime.makeUnsafe("2026-01-01T09:00:00Z")
export const timers = { Deadline: "5 seconds" } as const
export const start = Simulator.make(ServiceWindowChart, { startAt, timers })

export const compare = Effect.gen(function* () {
  const sim = yield* start
  const early = Result.getOrThrow(sim.advance("4 seconds"))
  const due = Result.getOrThrow(sim.advance("5 seconds"))
  const same = Result.getOrThrow(early.advanceTo(due.now))
  const mount = sim.snapshot.program.locate(RightDeadline)
  const ref = sim.snapshot.timers.find((member) => member.mount === mount)!.ref
  const right = Result.getOrThrow(sim.fireTimer(RightDeadline, { ref }))
  const replaced = Result.getOrThrow(early.send(RestartRight.make({})))
  const stale = Result.getOrThrow(replaced.fireTimer(RightDeadline, { ref }))
  const fork = yield* Simulator.fromSnapshot(ServiceWindowChart, early.snapshot, {
    startAt: early.now,
    timers,
  })
  return { early, due, same, right, stale, fork }
})
`,
  ticket: `import {
  Guard,
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  View,
} from "@radiantops/motive"
import { Effect, Layer, Option, Result, Schema, Stream } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
export const Resolve = Schema.TaggedStruct("Resolve", {})
const rules = Rules.of<typeof Ticket>()

export class Ticket extends State.Compound<Ticket>()("Ticket", { subject: Schema.String }) {
  static states = States.make(() => [Unassigned, Assigned, Resolved])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee, note: Option.none() })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  note: Schema.Option(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddNote).update(Assigned, ({ event }) => ({ note: Option.some(event.text) })),
    on(Resolve, Resolved, ({ state }) => state.assignee),
  ])
}
export class Resolved extends State.Done<Resolved>()("Resolved", Schema.String) {}

export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, AddNote, Resolve],
  input: Schema.Struct({ subject: Schema.optionalKey(Schema.String) }),
  init: ({ input }) => [new Ticket({ subject: input.subject ?? "Missing receipt" })],
})
export const assignment = TicketChart.at(Assigned)
export const details = assignment.select()
export const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const structure = TicketChart.at(Ticket).select()
export const optionalAssignment = TicketChart.at(Ticket).select(Query.option(Assigned))
export const note = assignment.select(
  Query.gen(function* () {
    return (yield* Assigned).note
  }),
)
export const onDuty = TicketChart.when(Guard.and(Guard.active(Assigned), Guard.inactive(Resolved))).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const closedBy = TicketChart.at(Resolved).select()

export const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

export const address = Effect.gen(function* () {
  const client = (yield* TicketChart.client)(Statechart.id("42"))
  const view = yield* View.client(surface, "42")
  return { client, view }
})
const memory = Layer.provideMerge(StatechartEngine.layerMemory)
export const live = TicketChart.toLayer().pipe(memory)

export const birth = Effect.gen(function* () {
  const { client } = yield* address
  const before = yield* Effect.result(client.snapshot)
  const early = yield* client.send.Assign({ assignee: "Mina" })
  yield* client.start()
  const refused = yield* client.send.Resolve()
  const handled = yield* client.send.Assign({ assignee: "Mina" })
  return { before, early, refused, handled }
}).pipe(Effect.provide(live), Effect.scoped)

const assignedTicket = Effect.gen(function* () {
  const handles = yield* address
  yield* handles.client.start()
  yield* handles.client.send.Assign({ assignee: "Mina" })
  return handles
})

// Send only once the subscription has received its first frame.
export const watchOwner = Effect.gen(function* () {
  const { client, view } = yield* assignedTicket
  const current = yield* Stream.runHead(client.changes)
  const frames = yield* view.observe("owner", { positioned: true }).pipe(
    Stream.tap(({ position }) =>
      Effect.gen(function* () {
        if (position.seq !== 2) return
        yield* client.send.AddNote({ text: "Call after lunch" })
        yield* client.send.Resolve()
      }),
    ),
    Stream.runCollect,
  )
  return { current, frames }
}).pipe(Effect.provide(live), Effect.scoped)

export const confirmNote = Effect.gen(function* () {
  const { client, view } = yield* assignedTicket
  const writer = yield* View.client(surface.withSend(AddNote), "42")
  const receipt = yield* writer.send.AddNote({ text: "Call after lunch" })
  const confirmed = yield* view.read("owner", {
    after: receipt.position,
    positioned: true,
  })
  const page = yield* client.timeline({ fromSeq: 2, limit: 1 })
  return { confirmed, page }
}).pipe(Effect.provide(live), Effect.scoped)

export const readTicket = Effect.gen(function* () {
  const { client } = yield* assignedTicket
  const current = yield* client.read(note)
  const updates = yield* Stream.runHead(client.observe(note))
  const proof = yield* client.awaitPresent(assignment)
  yield* client.send.Resolve()
  const ended = yield* Effect.result(client.awaitPresent(assignment))
  return { current, updates, name: owner(proof), ended }
}).pipe(Effect.provide(live), Effect.scoped)

export const rehearse = Effect.gen(function* () {
  const sim = yield* Simulator.make(TicketChart, { name: "42", input: {} })
  const assigned = Result.getOrThrow(sim.send(Assign.make({ assignee: "Mina" })))
  const update = AddNote.make({ text: "Call after lunch" })
  const edited = Result.getOrThrow(assigned.send(update))
  const local = Selection.option(details, edited.snapshot)
  const publicOwner = yield* surface.project("owner", edited.snapshot)
  const branch = Result.getOrThrow(edited.send(Resolve.make({})))
  return { local, publicOwner, evidence: edited.trace, hypothetical: branch.snapshot }
})
`,
}
