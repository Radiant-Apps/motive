import { type Snapshot, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"
import { Active, Halted, Promoted, RolloutChart } from "./rollout.js"

export const Status = Schema.Literals(["Running", "Done", "Error", "Escalated", "Interrupted", "Cancelled"])
export type Status = typeof Status.Type

/** What one committed Snapshot shows, read through the chart that committed it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  status: Status,
  state: Schema.Literals(["Active", "Promoted", "Halted"]),
  /** The fields of `Active`. They are null once another state is active. */
  version: Schema.NullOr(Schema.String),
  percent: Schema.NullOr(Schema.Int),
  /** What an ended run leaves behind: the version it released, or why it halted. */
  released: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof RolloutChart>): Reading {
  const active = Option.getOrNull(snapshot.at(Active))
  const promoted = Option.getOrNull(snapshot.at(Promoted))
  const halted = Option.getOrNull(snapshot.at(Halted))
  return {
    seq: snapshot.seq,
    status: snapshot._tag,
    state: Schema.decodeUnknownSync(Reading.fields.state)(snapshot.configuration.at(-1)),
    version: active?.version ?? null,
    percent: active?.percent ?? null,
    released: promoted?.value.version ?? null,
    reason: halted?.error ?? null,
  }
}

/** A new memory engine with the definition registered on it. It lives as long as the scope around it. */
export const connect = Effect.gen(function* () {
  const live = RolloutChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
  const engine = yield* Layer.build(Layer.fresh(live))
  const rollout = yield* Effect.provideContext(RolloutChart.client, engine)
  return { web: rollout(Statechart.id("web")), api: rollout(Statechart.id("api")) }
})
