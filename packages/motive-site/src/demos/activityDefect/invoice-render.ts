import { Retry, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Queue, Schedule, Schema, Scope } from "effect"
import { FontServiceTimeout, Render, renderHandler, type Fault, type Supervision } from "./render-faults.js"

const Refresh = Schema.TaggedStruct("Refresh", {})
const Restart = Schema.TaggedStruct("Restart", {})
const Rebill = Schema.TaggedStruct("Rebill", { divisor: Schema.Int })
const Recalculate = Schema.TaggedStruct("Recalculate", { divisor: Schema.Int })
const Cancel = Schema.TaggedStruct("Cancel", {})

const evidence = Schema.Struct({
  defect: Schema.Defect(),
  incident: Schema.Struct({
    incidentId: Schema.String,
    origin: Schema.String,
    seq: Schema.Int,
    cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
  }),
})

const RenderRetry = Retry.make("RenderRetry")

function invoice(supervision: Supervision) {
  const rules = Rules.of<typeof Invoice>()

  class Invoice extends State.Compound<Invoice>()("Invoice") {
    static states = States.make(() => [Billing, NeedsRetry, Halted, Cancelled])
  }
  class Billing extends State.Compound<Billing>()("Billing") {
    static states = States.make(() => [Rendering])
    static rules =
      supervision === "ancestor"
        ? rules(this, ({ on }) => [
            on(Render.Defect, Halted, ({ event }) => ({
              defect: event.defect,
              incident: event.incident,
            })),
          ])
        : undefined
  }
  class Rendering extends State.Atomic<Rendering>()("Rendering", {
    divisor: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
    caught: Schema.optionalKey(evidence),
  }) {
    static rules = rules(this, ({ invoke, on }) => {
      const work = [
        invoke(Render, ({ state }) => {
          if (state.divisor === 0) throw new Error("Cannot compute scale for divisor 0")
          return { scale: 100 / state.divisor }
        }).retry(RenderRetry),
        on(Render.Error, NeedsRetry, ({ event }) => ({ error: event.error })),
        on(Rebill, Rendering, ({ event }) => ({ divisor: event.divisor })).reenter(),
        on(Recalculate, Rendering, ({ event }) => {
          if (event.divisor === 0) throw new Error("Broken formula")
          return { divisor: event.divisor }
        }).reenter(),
        on(Refresh),
        on(Restart, Rendering).reenter(),
        on(Cancel, Cancelled),
      ] as const
      if (supervision !== "local") return work
      return [
        ...work,
        on(Render.Defect).update(Rendering, ({ event }) => ({
          caught: { defect: event.defect, incident: event.incident },
        })),
      ] as const
    })
  }
  class NeedsRetry extends State.Atomic<NeedsRetry>()("NeedsRetry", {
    error: FontServiceTimeout,
  }) {}
  class Halted extends State.Atomic<Halted>()("Halted", evidence) {}
  class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}

  const InvoiceChart = Statechart.make(Invoice, {
    accepts: [Refresh, Restart, Rebill, Recalculate, Cancel],
  })
  return { InvoiceChart, Rendering, Halted }
}

const budget = 2
function start(parent: Scope.Scope, supervision: Supervision) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(parent)
    const faults = yield* Queue.bounded<Fault>(1)
    const { InvoiceChart, Rendering, Halted } = invoice(supervision)
    let evaluations = 0
    const live = InvoiceChart.toLayer({
      activities: { Render: renderHandler(faults) },
      retries: {
        RenderRetry: () => {
          evaluations++
          return { times: budget }
        },
      },
    }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))
    const context = yield* Layer.buildWithScope(Layer.fresh(live), scope)
    const ops = yield* StatechartEngine.StatechartOps.pipe(Effect.provideContext(context))
    const client = (yield* InvoiceChart.client.pipe(Effect.provideContext(context)))(Statechart.id("pdf"))
    yield* client.start()
    const birth = yield* client.snapshot
    const original = birth.activities[0]!.ref
    let head = birth
    const read = client.snapshot.pipe(Effect.catchTag("InstanceParked", (error) => Effect.succeed(error)))
    const dispatch = Effect.fnUntraced(function* (action: string) {
      const before = head
      let reply: string | undefined
      if (action === "die" || action === "mixed" || action === "interrupt") {
        yield* Queue.offer(faults, action)
        // A parked root publishes no change. Wait for either a commit or a fenced read.
        yield* read.pipe(
          Effect.repeat({
            until: (s) => s._tag === "InstanceParked" || s.seq !== before.seq,
            schedule: Schedule.spaced("1 millis"),
          }),
        )
      } else {
        const send = client.send
        const command =
          action === "input"
            ? send.Rebill({ divisor: 0 })
            : action === "transition"
              ? send.Recalculate({ divisor: 0 })
              : action === "refresh"
                ? send.Refresh()
                : action === "restart"
                  ? send.Restart()
                  : action === "cancel"
                    ? send.Cancel()
                    : undefined
        if (command) {
          const response = yield* command.pipe(
            Effect.catchTag(["StepDefect", "InstanceParked"], (error) => Effect.succeed(error)),
          )
          reply = response._tag
        }
      }
      const snapshot = yield* read
      const parked = yield* ops.listParked(InvoiceChart.name)
      if (snapshot._tag === "InstanceParked") {
        const last = (yield* client.timeline({ fromSeq: before.seq })).entries.at(-1)
        if (last?.seq !== before.seq || parked[0]?.incidentId !== snapshot.incidentId)
          return yield* Effect.die(new Error("Parked incident and timeline disagree"))
      } else head = snapshot
      const rendering = Option.getOrUndefined(head.at(Rendering))
      const halted = Option.getOrUndefined(head.at(Halted))
      return {
        supervision,
        action,
        reply,
        original,
        evaluations,
        budget,
        prior: before.seq,
        seq: head.seq,
        status: head._tag,
        path: [InvoiceChart.name, ...head.configuration.at(-1)!.split(".")],
        current: parked.length ? undefined : head.activities[0]?.ref,
        active: !!rendering && !parked.length,
        parked,
        caught: halted ?? rendering?.caught,
        listener: halted ? "Billing" : rendering?.caught ? "Rendering" : undefined,
      }
    })
    return { scope, supervision, dispatch }
  })
}

export const openInvoice = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let session = yield* start(parent, "local")
  const dispatch = Effect.fnUntraced(function* (action: string) {
    if (action === "local" || action === "ancestor" || action === "unhandled" || action === "new") {
      yield* Scope.close(session.scope, Exit.void)
      session = yield* start(parent, action === "new" ? session.supervision : action)
    }
    return yield* session.dispatch(action)
  })
  return (action: string) => dispatch(action).pipe(Effect.timeout("5 seconds"))
})
export type Reading = Effect.Success<ReturnType<Effect.Success<typeof openInvoice>>>
