import {
  Activity,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  View,
} from "@radiantops/motive"
import {
  Identity,
  Inspection,
  ResourceProtocol,
  type Snapshot,
  type Engine as Driver,
} from "@radiantops/motive/driver"
import { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import { Context, DateTime, Deferred, Effect, Layer, Option, Result, Schema } from "effect"
import { RpcTest } from "effect/rpc"
import { waitForPark } from "../operations/waitForPark.js"

const NotifyBilling = Activity.make("NotifyBilling", { success: Schema.Void })
const rules = Rules.of<typeof Ticket>()
class Ticket extends State.Atomic<Ticket>()("Ticket", {
  internalNote: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("VIP tier, credit cap $200")),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [invoke(NotifyBilling), on(NotifyBilling.Done)])
}
const TicketOpsChart = Statechart.make(Ticket)
const customer = ViewRpc.make(
  View.make(TicketOpsChart).withView("status", TicketOpsChart.select(Query.of<string>("Open")), {
    schema: Schema.String,
    error: Schema.Never,
  }),
)

// Cluster's SQLite adapter is Node-only. Encode this ticket's one atomic state
// and single void-input activity in the v1 format used by Cluster's encodeFrame.
function archive(incident: Engine.Incident, frame: Snapshot.Frame, touch: () => void): InspectRpc.Reader {
  const { mount, input, ...member } = frame.activities[0]!
  const node = frame.program.nodes[0]!
  const activity = frame.program.mounts[mount]!
  const single = { ...member, input: Schema.encodeUnknownSync(Schema.toCodecJson(Schema.Void))(input) }
  const json = Schema.decodeUnknownSync(Schema.JsonObject)
  const { target, incidentId, seq, cause } = incident
  const occurredAt = DateTime.makeUnsafe(incident.occurredAt)
  const head: Inspection.Head = {
    ...target,
    seq,
    status: "parked",
    incidentId: Option.some(incidentId),
    updatedAt: occurredAt,
    epoch: 1,
    through: 0,
    birthDigest: Identity.digest(ResourceProtocol.canonical(undefined)),
    resolving: null,
    lineage: json(frame.program.manifest),
    head: json({
      version: 1,
      providers: {},
      status: frame._tag,
      states: { [node.id]: Schema.encodeUnknownSync(Ticket)(frame.data[node.index]) },
      history: {},
      work: { [activity.id]: { token: frame.work[mount]!.token, single } },
      ancestors: frame.facets.ancestors,
      depth: frame.facets.depth,
      delegations: frame.facets.delegations,
    }),
  }
  const entry: Inspection.ParkEntry = { seq, incidentId, occurredAt, cause }
  return {
    headCheckpoint: () => Effect.as(Effect.sync(touch), head),
    parkJournal: () => Effect.as(Effect.sync(touch), [entry]),
    members: () => Effect.succeed([]),
    steps: () => Effect.succeed([]),
    outboxPending: () => Effect.succeed([]),
    instancesByStatus: () => Effect.succeed([]),
  }
}

export const openOperator = Effect.gen(function* () {
  const context = yield* Layer.build(Engine.layerMemory)
  const engine = Context.get(context, Engine.StatechartEngine)
  const ops = Context.get(context, Engine.StatechartOps)
  // Once the activity parks the ticket, live snapshot reads fail with InstanceParked.
  const captured = yield* Deferred.make<void>()
  yield* TicketOpsChart.register({
    activities: {
      NotifyBilling: () =>
        Effect.andThen(
          Deferred.await(captured),
          Effect.die(new Error("Stripe key sk_live_demo_secret rejected")),
        ),
    },
  }).pipe(Effect.provideContext(context))
  yield* engine.start(TicketOpsChart.name, "T-42")
  const frame = yield* engine.snapshot(TicketOpsChart.name, "T-42")
  yield* Deferred.succeed(captured, undefined)
  const incident = yield* waitForPark(ops, TicketOpsChart.name)
  const { target, incidentId } = incident
  const { chartName, instanceId } = target
  let trace: string[] = []
  const touch = () => {
    trace.push("Engine")
  }
  const grant = () =>
    Effect.sync(() => {
      trace.push("authorize")
    })
  const observed: Driver.Ops = {
    ...ops,
    listParked: (name) => Effect.andThen(Effect.sync(touch), ops.listParked(name)),
    incident: (who, id) => Effect.andThen(Effect.sync(touch), ops.incident(who, id)),
  }
  const view = yield* RpcTest.makeClient(customer.group).pipe(
    Effect.provide(customer.toLayer({ authorize: grant })),
    Effect.provideService(Engine.StatechartEngine, {
      ...engine,
      readView: (...args) => Effect.andThen(Effect.sync(touch), engine.readView(...args)),
    }),
  )
  const reader = archive(incident, frame, () => {
    trace.push("Storage")
  })
  const inspect = yield* RpcTest.makeClient(InspectRpc.group).pipe(
    Effect.provide(
      InspectRpc.toLayer(Effect.succeed(reader), ({ operation, payload }) =>
        Effect.as(
          grant(),
          (operation === "headCheckpoint" || operation === "parkJournal") &&
            payload.chartName === chartName &&
            "instanceId" in payload &&
            payload.instanceId === instanceId,
        ),
      ),
    ),
  )
  let redact = false
  let operation = "customer"
  return (action: string) =>
    Effect.gen(function* () {
      trace = []
      if (action === "redact") redact = !redact
      else if (action !== "Start") operation = action
      const policy: OpsRpc.Policy<never> = {
        authorize: grant,
        authorizeRow: () => Effect.succeed(false),
        ...(redact && {
          redactIncident: (record: Engine.Incident) =>
            Effect.sync(() => {
              trace.push("redactIncident")
              return {
                ...record,
                cause: record.cause.map(({ kind, index }) => ({ kind, index })),
                duties: record.duties.map((duty) => ({ ...duty, destination: "[redacted]" })),
                undeclared: "discarded",
              }
            }),
        }),
      }
      const handlers = OpsRpc.handlers(observed, policy)
      const info = { headers: {} }
      const call = () => {
        switch (operation) {
          case "customer":
            return view["Statechart/Ticket/read"]({ instanceId, view: "status" })
          case "headCheckpoint":
            return inspect["StatechartInspect/headCheckpoint"](target).pipe(
              Effect.map((checkpoint) => {
                if (!checkpoint) return checkpoint
                const { head, ...metadata } = Schema.encodeSync(Inspection.Head)(checkpoint)
                return { head, ...metadata }
              }),
            )
          case "parkJournal":
            return inspect["StatechartInspect/parkJournal"](target).pipe(
              Effect.map(Schema.encodeSync(Schema.Array(Inspection.ParkEntry))),
            )
          case "listParked":
            return handlers["StatechartOps/listParked"]({ chartName }, info).pipe(
              Effect.map(Schema.encodeSync(Schema.Array(Engine.Incident))),
            )
          default:
            return handlers["StatechartOps/incident"]({ target, incidentId }, info).pipe(
              Effect.map(Schema.encodeSync(Schema.UndefinedOr(Engine.Incident))),
            )
        }
      }
      const request: Effect.Effect<unknown, Effect.Error<ReturnType<typeof call>>> = call()
      const result = yield* Effect.result(request)
      const response = Result.isSuccess(result) ? result.success : result.failure
      return { operation, redact, trace, response, seq: incident.seq }
    })
})
export type Operator = Effect.Success<ReturnType<Effect.Success<typeof openOperator>>>
