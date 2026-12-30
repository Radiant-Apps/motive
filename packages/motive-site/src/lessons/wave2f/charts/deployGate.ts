import { Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export const GateMode = Schema.Literals(["open", "canary", "frozen"])
export const SetMode = Schema.TaggedStruct("SetMode", {
  mode: GateMode,
  reason: Schema.String,
})

const rules = Rules.of<typeof DeployGate>()

export class DeployGate extends State.Atomic<DeployGate>()("DeployGate", {
  mode: GateMode.pipe(Schema.withConstructorDefault(Effect.succeed("open" as const))),
  reason: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Ready"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(SetMode).update(DeployGate, ({ event }) => ({
      mode: event.mode,
      reason: event.reason,
    })),
  ])
}

export const DeployGateChart = Statechart.make(DeployGate, {
  accepts: [SetMode],
})

export const live = DeployGateChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
