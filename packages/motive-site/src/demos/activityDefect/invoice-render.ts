import { Retry, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Layer, Option, type Queue, Schema, type Scope } from "effect"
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

export const budget = 2

export function invoice(supervision: Supervision, faults: Queue.Queue<Fault>, scope: Scope.Scope) {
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
  return Effect.gen(function* () {
    const context = yield* Layer.buildWithScope(Layer.fresh(live), scope)
    const client = (yield* InvoiceChart.client.pipe(Effect.provideContext(context)))(Statechart.id("pdf"))
    const ops = yield* StatechartEngine.StatechartOps.pipe(Effect.provideContext(context))
    yield* client.start()
    const snapshot = Effect.map(client.snapshot, (head) => {
      const rendering = Option.getOrUndefined(head.at(Rendering))
      const halted = Option.getOrUndefined(head.at(Halted))
      return {
        seq: head.seq,
        _tag: head._tag,
        path: [InvoiceChart.name, ...head.configuration.at(-1)!.split(".")],
        ref: head.activities[0]?.ref,
        active: !!rendering,
        caught: halted ?? rendering?.caught,
        listener: halted ? "Billing" : rendering?.caught ? "Rendering" : undefined,
      }
    })
    return {
      send: client.send,
      snapshot,
      timeline: (fromSeq: number) => client.timeline({ fromSeq }),
      parked: ops.listParked(InvoiceChart.name),
      evaluations: () => evaluations,
    }
  })
}
