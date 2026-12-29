import { Activity, Rules, State, States, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { Effect, Fiber, Option, Schedule, Scheduler, Schema } from "effect"
import { orderFields } from "./charts.js"

const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.NonEmptyString })
const clearance = Schema.Struct({ clearanceId: Schema.NonEmptyString })
const event = Schema.decodeUnknownSync(
  Schema.Struct({ _tag: Schema.String, text: Schema.optionalKey(Schema.String) }),
)
const head = Schema.decodeUnknownSync(
  Schema.Struct({
    _tag: Schema.String,
    configuration: Schema.Array(Schema.String),
    facets: Schema.Struct({ "": Schema.Struct({ notes: Schema.Array(Schema.String) }) }),
  }),
)

const VerifyCustoms = Activity.make("VerifyCustoms", { success: clearance })

// Memory redelivers the recorded Outcome. Give each console its own version
// of the rule that reads that outcome, so a fix never leaks to another run.
function orderRecoveryChart(handlerFixed: () => boolean) {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order", {
    ...orderFields,
    notes: Schema.Array(Schema.String),
  }) {
    static states = States.make(() => [CheckingCustoms, ReadyToShip])
    static rules = rules(this, ({ on }) => [
      on(AddNote).update(Order, ({ target, event }) => ({ notes: [...target.notes, event.text] })),
    ])
  }
  class CheckingCustoms extends State.Atomic<CheckingCustoms>()("CheckingCustoms") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(VerifyCustoms),
      on(VerifyCustoms.Done, ReadyToShip, ({ event }) => event.value),
      // The fixed deployment also catches the old Defect. Re-entry starts
      // the corrected handler. Replaying a defect alone cannot run it again.
      on(VerifyCustoms.Defect, CheckingCustoms).when(handlerFixed).reenter(),
    ])
  }
  class ReadyToShip extends State.Atomic<ReadyToShip>()("ReadyToShip", clearance.fields) {}
  return Statechart.make(Order, {
    accepts: [AddNote],
    input: Schema.Struct(orderFields),
    init: ({ input }) => [new Order({ ...input, notes: [] })],
  })
}

const target = { chartName: "Order", instanceId: "order-42" }
const followups = ["rush", "signature"]

function step(row: Engine.Row) {
  const { _tag, text } = event(row.event)
  const { configuration, facets, _tag: status } = head(row.snapshot)
  const state = configuration.at(-1)!
  return {
    seq: row.seq,
    event:
      _tag === "Outcome" ? (state === "ReadyToShip" ? "VerifyCustoms.Done" : "VerifyCustoms.Defect") : _tag,
    text,
    status,
    state,
    notes: facets[""].notes,
  }
}
export type RecoveryResult = {
  readonly tag: string
  readonly label: string
} & (
  | { readonly zone: "client" | "operator"; readonly data: unknown }
  | {
      readonly zone: "inspect"
      readonly selectedId: string
      readonly data: Engine.Incident | undefined
      readonly raw: boolean
    }
)

export interface Recovery {
  readonly fixed: boolean
  readonly stale: boolean
  readonly previous: string
  readonly queue: boolean
  readonly admitted: readonly string[]
  readonly rows: readonly ReturnType<typeof step>[]
  readonly parked: readonly Engine.Incident[]
  readonly incident?: Engine.Incident
  readonly result?: RecoveryResult | undefined
}
export function initialRecovery(): Recovery {
  return {
    fixed: false,
    stale: false,
    previous: "incident-stale-000",
    queue: true,
    admitted: [],
    rows: [],
    parked: [],
  }
}

export const openRecovery = Effect.gen(function* () {
  const ops = yield* Engine.StatechartOps
  const engine = yield* Engine.StatechartEngine
  let state = initialRecovery()
  const chart = orderRecoveryChart(() => state.fixed)
  yield* chart.register({
    activities: {
      VerifyCustoms: () =>
        state.fixed
          ? Effect.succeed({ clearanceId: "CLR-901" })
          : Effect.die(new Error("customs gateway 502")),
    },
  })
  const client = (yield* chart.client)(Statechart.id(target.instanceId))
  yield* client.start({ orderId: target.instanceId })
  const list = ops.listParked(chart.name)
  const [first] = yield* Effect.repeat(list, {
    until: (rows) => !!rows.length,
    schedule: Schedule.spaced("1 millis"),
  })
  let latest = first!.incidentId
  let serial = 0
  const admitted: string[] = []

  const selectedId = () => (state.stale ? state.previous : latest)

  function resolve(interrupt: boolean) {
    const request = {
      target,
      expectedIncidentId: selectedId(),
      requestId: (interrupt ? "interrupt-" : "redrive-") + ++serial,
    }
    if (interrupt) return ops.interruptParked(request)
    const replay = ops.redriveParked(request)
    if (state.stale || !state.queue || admitted.length) return replay

    // Start the operator decision through its first suspension (Memory forks
    // the failed duty). Admit both sends in that same turn, before the worker
    // resumes. Never infer acceptance from a click or use sleeps as a latch.
    return Effect.gen(function* () {
      const worker = yield* Effect.forkChild(replay, { startImmediately: true })
      for (const text of followups) {
        yield* engine.send(chart.name, target.instanceId, { _tag: "AddNote", text }, { discard: true })
        admitted.push(text)
      }
      return yield* Fiber.join(worker)
    }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
  }

  const failure = (
    zone: "client" | "operator",
    error: { readonly _tag: string },
    prefix?: string,
  ): RecoveryResult => ({
    zone,
    tag: error._tag,
    label: prefix ? `${prefix} → ${error._tag}` : error._tag,
    data: error,
  })
  return (action: string) =>
    Effect.gen(function* () {
      let result = state.result
      if (action === "fix") state = { ...state, fixed: !state.fixed }
      if (action === "queue" && !admitted.length) state = { ...state, queue: !state.queue }
      if (action === "current" || action === "stale") {
        state = { ...state, stale: action === "stale" }
        if (result?.zone === "inspect") result = undefined
      }
      if (action === "snapshot") {
        result = yield* client.snapshot.pipe(
          Effect.match({
            onFailure: (error) => failure("client", error, "client.snapshot"),
            onSuccess: (snapshot) => {
              const summary =
                snapshot._tag === "Running"
                  ? `${snapshot.configuration.at(-1) ?? "Running"} (seq #${snapshot.seq})`
                  : `${snapshot._tag} (seq #${snapshot.seq})`
              return {
                zone: "client" as const,
                tag: "Snapshot",
                label: `client.snapshot → ${summary}`,
                data: {
                  state: snapshot.configuration.at(-1),
                  seq: snapshot.seq,
                  notes: Option.getOrThrow(snapshot.at(chart.root)).notes,
                },
              }
            },
          }),
        )
      }
      if (action === "send") {
        result = yield* client.send.AddNote({ text: "rush" }).pipe(
          Effect.match({
            onFailure: (error) => failure("client", error, 'client.send.AddNote({ text: "rush" })'),
            onSuccess: (ack) => ({
              zone: "client" as const,
              tag: ack._tag,
              label: `client.send.AddNote({ text: "rush" }) → ${ack._tag}`,
              data: ack,
            }),
          }),
        )
      }
      if (action === "redrive" || action === "interrupt") {
        const decision = yield* Effect.result(resolve(action === "interrupt"))
        if (decision._tag === "Failure") result = failure("operator", decision.failure)
        else {
          const saved = yield* ops.disposition(target, decision.success.requestId)
          if (!saved) return yield* Effect.die(new Error("Missing disposition"))
          result = { zone: "operator", tag: saved.outcome, label: saved.outcome, data: saved }
          if (saved.outcome === "ReplayCommitted")
            yield* Effect.repeat(client.timeline(), {
              until: (page) => page.entries.length >= 3 + admitted.length,
              schedule: Schedule.spaced("1 millis"),
            })
        }
      }
      const parked = yield* list
      const current = parked[0]?.incidentId
      if (current && current !== latest) {
        state = { ...state, previous: latest }
        latest = current
      }
      const incident = parked[0] ?? state.incident ?? first!
      const timeline = yield* client.timeline()
      if (action === "timeline") {
        const count = timeline.entries.length
        result = {
          zone: "client",
          tag: "Timeline",
          label: `client.timeline() → ${count} retained ${count === 1 ? "row" : "rows"}`,
          data: timeline,
        }
      }
      if (action === "incident" || action === "raw" || action === "summary") {
        // Changing the view keeps the displayed record. Only an explicit
        // lookup follows the operator's choice of expectedIncidentId.
        const id =
          action === "incident" ? selectedId() : result?.zone === "inspect" ? result.selectedId : latest
        const record = yield* ops.incident(target, id)
        result = {
          zone: "inspect",
          tag: "ops.incident",
          selectedId: id,
          label: !record
            ? "ops.incident(target, selectedId) → undefined"
            : id === current
              ? "ops.incident(target, selectedId) → Active"
              : "ops.incident(target, archivedId) → Archived",
          data: record,
          raw: action === "raw",
        }
      }
      state = {
        ...state,
        parked,
        incident,
        admitted: [...admitted],
        rows: timeline.entries.map(step),
        result,
      }
      return state
    })
})
