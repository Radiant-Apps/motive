import { Activity, Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { OpsRpc } from "@radiantops/motive-rpc"
import { Effect, Layer, Result, Schema } from "effect"
import { OrderConfirmed } from "./charts.js"
import { outboxForPanel } from "./triage.js"
import { waitForPark } from "./waitForPark.js"

export const roles = ["viewer", "operator", "admin"] as const
export const operations = [
  "listParked",
  "incident",
  "redriveOutbox",
  "redriveParked",
  "interruptParked",
] as const
export type Operation = (typeof operations)[number]
export interface Settings {
  readonly role: (typeof roles)[number]
  readonly redact: boolean
  readonly delivery: boolean
  readonly stale: boolean
  readonly fixed: boolean
}
export const defaults: Settings = {
  role: "viewer",
  redact: true,
  delivery: true,
  stale: false,
  fixed: false,
}

type Headers = Readonly<Record<string, string>>
function auditPolicy(settings: Settings) {
  const trace: { hook: string; detail: string; result: string }[] = []
  function check(hook: string, detail: string, headers: Headers, allowed: readonly string[]) {
    const granted = allowed.includes(headers["x-operator-role"] ?? "")
    trace.push({ hook, detail, result: granted ? "Granted" : "AccessDenied" })
    return Effect.succeed(granted)
  }
  const policy: OpsRpc.Policy<never> = {
    authorize(request, headers) {
      const read =
        request.operation === "incident" ||
        request.operation === "listParked" ||
        request.operation === "disposition"
      const name =
        "target" in request ? request.target.chartName + "/" + request.target.instanceId : request.chartName
      return check("authorize", name, headers, read ? roles : ["operator", "admin"])
    },
    authorizeRow: (request, headers) =>
      check(
        "authorizeRow",
        request.rowId,
        headers,
        request.operation === "redriveOutbox" ? ["admin"] : ["operator", "admin"],
      ),
    ...(settings.redact && {
      redactIncident: (record) => {
        trace.push({ hook: "redactIncident", detail: record.incidentId, result: "Applied" })
        return Effect.succeed({
          target: record.target,
          incidentId: record.incidentId,
          seq: record.seq,
          occurredAt: record.occurredAt,
          origin: record.origin,
          ancestry: record.ancestry,
          provenance: record.provenance,
          cause: record.cause.map(({ kind, index }) => ({ kind, index })),
          duties: record.duties.map((duty) => ({
            id: duty.id,
            kind: duty.kind,
            source: duty.source,
            owner: duty.owner,
            seq: duty.seq,
            actionIndex: duty.actionIndex,
            state: duty.state,
            attempts: duty.attempts,
            destination: settings.role === "admin" ? duty.destination : "[redacted]",
          })),
        })
      },
    }),
  }
  return { policy, trace }
}

// A redrive folds the saved Activity outcome again. The deployment switch
// installs a disposition for that defect, without inventing a new success.
function orderOpsChart(deployed: () => boolean) {
  const VerifyOrder = Activity.make("VerifyOrder", { success: Schema.Void })
  const rules = Rules.of<typeof Order>()
  class Order extends State.Atomic<Order>()("Order") {
    static rules = rules(this, ({ entry, invoke, on }) => [
      entry().emit(OrderConfirmed),
      invoke(VerifyOrder),
      on(VerifyOrder.Done),
      on(VerifyOrder.Defect).when(deployed),
    ])
  }
  return Statechart.make(Order)
}

export function startGate(indexedDB: IDBFactory) {
  return Effect.gen(function* () {
    let fixed = false
    const OrderOpsChart = orderOpsChart(() => fixed)
    const context = yield* Layer.build(Engine.layerMemory)
    const getOutbox = yield* outboxForPanel(indexedDB)
    const { ops, order } = yield* Effect.gen(function* () {
      yield* OrderOpsChart.register({
        activities: { VerifyOrder: () => Effect.die(new Error("VerifyOrder")) },
        emits: { OrderConfirmed: () => Effect.void },
      })
      const order = (yield* OrderOpsChart.client)(Statechart.id("order-42"))
      yield* order.start()
      return { ops: yield* Engine.StatechartOps, order }
    }).pipe(Effect.provideContext(context))
    let incident = yield* waitForPark(ops, OrderOpsChart.name)
    let previous = "incident-stale-000"
    let serial = 0
    const { target } = incident
    function call(operation: Operation, settings: Settings) {
      return Effect.gen(function* () {
        fixed = settings.fixed
        const { policy, trace } = auditPolicy(settings)
        const delivery = settings.delivery ? "engine" : undefined
        const info = { headers: { "x-operator-role": settings.role } }
        const outbox = operation === "redriveOutbox" ? yield* getOutbox : undefined
        // Each driver checks its own target. Only the durable driver retains
        // row IDs after exhaustion. The parked order lives in layerMemory.
        const serve = OpsRpc.handlers(outbox?.ops ?? ops, policy, delivery)
        const expectedIncidentId = settings.stale ? previous : incident.incidentId
        const invoke = () => {
          switch (operation) {
            case "listParked":
              return serve["StatechartOps/listParked"]({ chartName: target.chartName }, info)
            case "incident":
              return serve["StatechartOps/incident"]({ target, incidentId: incident.incidentId }, info)
            case "redriveOutbox":
              return serve["StatechartOps/redriveOutbox"](
                { target: outbox!.target, rowIds: [outbox!.rowId] },
                info,
              )
            case "redriveParked":
            case "interruptParked":
              return serve[`StatechartOps/${operation}`](
                { target, expectedIncidentId, requestId: "request-" + ++serial },
                info,
              )
          }
        }
        const result = yield* Effect.result(invoke())
        const response = Result.isFailure(result) ? result.failure : result.success
        const [current] = yield* ops.listParked(target.chartName)
        if (current && current.incidentId !== incident.incidentId) {
          previous = incident.incidentId
          incident = current
        }
        const head = current ?? (yield* order.snapshot)
        const deliveryState = outbox && (yield* outbox.read)
        const outboxStatus: string | undefined = deliveryState?.snapshot._tag
        return {
          operation,
          response,
          trace,
          status: "incidentId" in head ? "Parked" : head._tag,
          seq: head.seq,
          incidentId: current?.incidentId,
          previous,
          expectedIncidentId,
          outbox: outbox?.target,
          outboxRowId: outbox?.rowId,
          outboxStatus,
          exhausted: deliveryState?.pending.some((row) => row.status === "exhausted"),
        }
      })
    }
    return { call }
  })
}
