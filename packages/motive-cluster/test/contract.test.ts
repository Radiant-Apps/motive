import { Effect, Layer } from "effect"
import { engineContractSuite } from "../../motive/test/EngineContract.js"
import { TimerDelivery } from "../../motive/test/contract.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { header, coordinate } from "../src/Packets.js"

engineContractSuite(postgres ? "PostgreSQL 18" : "SQLite", (name, retention) => {
  const prefix = "c" + name
  const services = layerSingle({ clusterPrefix: prefix + "_cluster" }).pipe(
    Layer.provideMerge(
      database({
        prefix,
        ...(retention !== undefined && { redeliveryWindowMs: 0, stepRetention: retention }),
      }),
    ),
  )
  const delivery = Layer.effect(
    TimerDelivery,
    Effect.gen(function* () {
      const mailbox = yield* Mailbox
      return TimerDelivery.of((target, member) =>
        Effect.gen(function* () {
          const { answer } = yield* mailbox.request(target, {
            kind: "Packet",
            message: { header: header(member, { ...coordinate(member), _tag: "Timer" }) },
          })
          return answer.type === "Step" ? answer.outcome : "Stale"
        }),
      )
    }),
  )
  return delivery.pipe(Layer.provideMerge(services))
})
