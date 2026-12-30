import {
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
