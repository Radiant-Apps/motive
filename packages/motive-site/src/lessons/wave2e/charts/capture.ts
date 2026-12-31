import {
  Provenance,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import type { Engine } from "@radiantops/motive/driver"
import { Cause, Effect, Layer, Option, Schema } from "effect"

export const Reserve = Schema.TaggedStruct("Reserve", {})
export const Hold = Timer.relative("Hold")
const rules = Rules.of<typeof Capture>()
export class Capture extends State.Compound<Capture>()("Capture") {
  static states = States.make(() => [Open, Reserved, Expired])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(Reserve, Reserved)])
}
export class Reserved extends State.Atomic<Reserved>()("Reserved") {
  static rules = rules(this, ({ arm, on }) => [arm(Hold), on(Hold.Done, Expired)])
}
export class Expired extends State.Done<Expired>()("Expired") {}
export const CaptureChart = Statechart.make(Capture, { accepts: Reserve })
export const simulation = Simulator.make(CaptureChart, { name: "42", timers: { Hold: "10 seconds" } })
export const target = { chartName: CaptureChart.name, instanceId: "42" }

export function explain(origin: Engine.Provenance) {
  if (origin._tag === "ExternalAdmission") return origin.admissionId
  const { owner, seq, actionIndex } = origin
  const instance = owner.chartName + "/" + owner.instanceId
  return instance + " #" + seq + " · actionIndex " + actionIndex
}

export function correlate<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return effect.pipe(
    Provenance.annotateCorrelation(Schema.Unknown, {
      desk: "refunds",
      route: { lane: 2 },
    }),
    Provenance.withCorrelation(Schema.Unknown, {
      caseId: "C7",
      desk: "sales",
      route: { region: "west" },
    }),
  )
}

export const capture = Effect.gen(function* () {
  const client = (yield* CaptureChart.client)(Statechart.id(target.instanceId))
  yield* client.start()
  yield* correlate(client.send.Reserve())
  yield* client.awaitTerminal
  const rows = (yield* client.timeline()).entries
  const admission = rows[1]!.provenance
  const firing = rows[2]!.provenance
  return {
    admission,
    firing,
    local: Provenance.correlationOf(firing),
    copy: Provenance.correlationOf({ ...firing }),
  }
}).pipe(
  Effect.provide(
    CaptureChart.toLayer({ timers: { Hold: () => 10 } }).pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
    ),
  ),
  Effect.scoped,
)

export function attach(origin: Engine.Provenance) {
  return correlate(
    Effect.gen(function* () {
      const fields = yield* Provenance.CurrentCorrelation
      return Provenance.attachCorrelation(origin, fields)
    }),
  )
}
// Supply the driver's evidence projection at the host boundary.
export function redact(
  origin: Engine.Provenance,
  evidence: (cause: Cause.Cause<unknown>) => Engine.Evidence,
) {
  const token = "synthetic-only-42"
  const failure = evidence(Cause.die(new Error(token)))
  const storage = JSON.stringify({ provenance: origin, failure })
  const telemetry = JSON.stringify({ chart: target.chartName, cause: origin._tag })
  return {
    storage,
    telemetry,
    safe: !storage.includes(token) && !telemetry.includes(token),
    omitted: Option.isNone(Provenance.correlationOf({ ...origin })),
  }
}
