import { Context, Effect, Layer } from "effect"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { makeRuntime } from "../src/Memory.js"
import { engineContractSuite } from "./EngineContract.js"
import { TimerDelivery } from "./contract.js"

engineContractSuite("memory", (_, retention) =>
  Layer.effectContext(
    Effect.map(Effect.scope, (scope) => {
      const { driver, deliverTimer } = makeRuntime(scope, {
        trace: true,
        ...(retention !== undefined && { timelineRetention: retention }),
      })
      return Context.make(Engine.StatechartEngine, driver).pipe(
        Context.add(Engine.StatechartOps, driver),
        Context.add(TimerDelivery, deliverTimer),
      )
    }),
  ),
)
