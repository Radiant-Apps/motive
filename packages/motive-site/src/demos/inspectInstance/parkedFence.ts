import {
  type Frame,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
  View,
} from "@radiantops/motive"
import { Context, Effect, Equal, Exit, Layer, Logger, Result, Schema, Scope } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const target = { chartName: "Dispatch", instanceId: "42" }
const requestId = "repair-1"

export function parkedFence() {
  // Keep the fault local to this mount, even if two readers park concurrently.
  let exitFault = true
  const rules = Rules.of<typeof Dispatch>()
  class Dispatch extends State.Compound<Dispatch>()("Dispatch", { ticketId: Schema.String }) {
    static states = States.make(() => [Queued, Working])
  }
  class Queued extends State.Atomic<Queued>()("Queued") {
    static rules = rules(this, ({ on }) => [
      on(Assign, Working, ({ event }) => ({ assignee: event.assignee })),
    ])
  }
  class Working extends State.Atomic<Working>()("Working", { assignee: Schema.String }) {
    static rules = rules(this, ({ exit }) => [
      exit().update(Dispatch, () => {
        if (exitFault) throw new Error("Dispatch exit fault")
        return {}
      }),
    ])
  }
  const DispatchChart = Statechart.make(Dispatch, {
    accepts: [Assign],
    input: Schema.Struct({ ticketId: Schema.String }),
    init: ({ input }) => [new Dispatch(input)],
  })
  const owner = DispatchChart.at(Working).select(
    Query.gen(function* () {
      return (yield* Working).assignee
    }),
  )
  const surface = View.make(DispatchChart).withView("owner", owner, {
    schema: Schema.String,
    error: Schema.Never,
  })
  const scope = Scope.makeUnsafe()
  const live = DispatchChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  const ops = Context.get(context, StatechartEngine.StatechartOps)
  const client = Effect.runSync(Effect.provide(DispatchChart.client, context))(Statechart.id("42"))
  const view = Effect.runSync(Effect.provide(View.client(surface, "42"), context))
  Effect.runSync(client.start({ ticketId: target.instanceId }))
  Effect.runSync(client.send.Assign({ assignee: "Mina" }))

  function read() {
    const head: Result.Result<Frame, StatechartEngine.SnapshotError> = Effect.runSync(
      Effect.result(client.snapshot),
    )
    return { head, owner: Effect.runSync(Effect.result(view.read("owner"))) }
  }
  const page = () => Effect.runSync(client.timeline({ fromSeq: 1, limit: 10 }))
  function inspect(incidentId?: string) {
    const parked = Effect.runSync(ops.listParked(target.chartName))
    const incident = incidentId ? Effect.runSync(ops.incident(target, incidentId)) : undefined
    const disposition = incidentId ? Effect.runSync(ops.disposition(target, requestId)) : undefined
    return { parked, incident, disposition }
  }
  let reads = read()
  let timeline = page()
  let evidence = inspect()
  let conflict: StatechartEngine.ParkIncidentConflict | undefined
  let receipt: StatechartEngine.Disposition | undefined
  let probe: string | undefined
  function display() {
    const { head } = reads
    const incidentId =
      Result.isFailure(head) && head.failure._tag === "InstanceParked" ? head.failure.incidentId : undefined
    const enabled: Record<string, boolean> = {
      Park: Result.isSuccess(head) && head.success._tag === "Running",
      Read: true,
      Timeline: true,
      Ops: !!incidentId || !!receipt,
      Stale: !!incidentId,
      Repair: !!incidentId,
    }
    return { ...reads, timeline, incidentId, evidence, conflict, receipt, probe, enabled }
  }
  function dispatch(command: string) {
    const { enabled, incidentId } = display()
    if (!enabled[command]) return display()
    probe = command
    if (command === "Park") {
      // Route the deliberate exception to the incident reader. Only this
      // interrupt runs without the default console logger.
      const result = Effect.runSync(
        Effect.result(client.interrupt).pipe(Effect.provideService(Logger.CurrentLoggers, new Set())),
      )
      if (Result.isSuccess(result)) throw new Error("Expected the faulting exit to park Dispatch")
      if (result.failure._tag !== "StepDefect") throw result.failure
      reads = read()
      timeline = page()
      evidence = inspect(display().incidentId)
    } else if (command === "Read") reads = read()
    else if (command === "Timeline") timeline = page()
    else if (command === "Ops") evidence = inspect(incidentId ?? receipt!.incidentId)
    else if (command === "Stale") {
      const result = Effect.runSync(
        Effect.result(
          ops.interruptParked({
            target,
            expectedIncidentId: "incident-stale",
            requestId,
          }),
        ),
      )
      if (Result.isSuccess(result)) throw new Error("Stale incident accepted")
      if (result.failure._tag !== "ParkIncidentConflict") throw result.failure
      conflict = result.failure
      evidence = inspect(incidentId!)
    } else if (command === "Repair") {
      exitFault = false
      receipt = Effect.runSync(ops.interruptParked({ target, expectedIncidentId: incidentId!, requestId }))
      evidence = inspect(receipt.incidentId)
      if (!Equal.equals(receipt, evidence.disposition)) throw new Error("Missing repair disposition")
      conflict = undefined
      reads = read()
      timeline = page()
    }
    return display()
  }
  return { display, dispatch, close: () => Effect.runSync(Scope.close(scope, Exit.void)) }
}
