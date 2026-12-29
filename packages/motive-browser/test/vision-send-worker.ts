import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { RpcClient, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import {
  BrowserInspect,
  BrowserStatechartEngine,
  IndexedDbStorage,
  type LockManagerLike,
  type PortLike,
  type SharedWorkerHostLike,
} from "../src/index.js"
import { BrowserGeneration, Protocol } from "../src/internal.js"
import { BrowserSendChart, LocalChart, SendRpcGroup, browserRegistration } from "./vision-send-model.js"

declare const self: SharedWorkerHostLike & {
  readonly navigator: { readonly locks: LockManagerLike }
  close(): void
}

// Observe the real ports without wrapping them or taking over dispatch. A tab
// connects again if the worker is slow to answer, so keep its latest port only.
const sends: unknown[] = []
const connected = new Map<string, PortLike>()
const acknowledged = new Set<PortLike>()
let generationId: string
self.addEventListener("connect", ({ ports }) => {
  for (const port of ports) {
    port.addEventListener("message", ({ data }) => {
      const parsed = Protocol.parseClientWireMessage(data)
      if (parsed._tag !== "Valid") return
      const { message } = parsed
      if (message.kind === "Hello") connected.set(message.clientId, port)
      if (
        message.kind === "Request" &&
        message.op.op === "Send" &&
        message.op.chartName === LocalChart.name
      )
        sends.push({ clientId: [...connected].find(([, peer]) => peer === port)?.[0], op: message.op })
      if (message.kind === "RetireAck" && message.generation === generationId) acknowledged.add(port)
    })
  }
})

const retire = Deferred.makeUnsafe<void>()
const config = Schema.fromJsonString(Schema.Struct({ generationId: Schema.String, wsUrl: Schema.String }))
// Keep all asynchronous setup inside the generation so runResident installs
// its connect listener before the first MessagePort arrives.
const generation = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* Schema.decodeEffect(config)(
      yield* Effect.promise(() => fetch("/generation").then((response) => response.text())),
    )
    const protocol = RpcClient.layerProtocolSocket().pipe(
      Layer.provide(Socket.layerWebSocket(settings.wsUrl)),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provide(RpcSerialization.layerJson),
    )
    const rpc = yield* RpcClient.make(SendRpcGroup).pipe(
      Effect.provideContext(yield* Layer.build(protocol)),
    )
    return BrowserStatechartEngine.layer(Layer.merge(browserRegistration(rpc), LocalChart.toLayer()), {
      generationId: settings.generationId,
      beforeReady: Effect.gen(function* () {
        generationId = (yield* BrowserGeneration).generation
        const head = yield* (yield* BrowserInspect).headCheckpoint({
          chartName: BrowserSendChart.name,
          instanceId: "editor",
        })
        Object.assign(self, {
          proof: {
            generationId,
            sends,
            recoveredSeq: Option.isSome(head) ? head.value.seq : null,
            retire: () => Deferred.doneUnsafe(retire, Effect.void),
          },
        })
      }),
    }).pipe(
      Layer.provide(
        IndexedDbStorage.layer({ database: "vision", namespace: "send", durability: "strict" }),
      ),
    )
  }),
)

const resident = BrowserStatechartEngine.runResident(generation, {
  worker: self,
  locks: self.navigator.locks,
  lockName: "vision-send",
  onRetire: Deferred.await(retire),
})
void Effect.runPromise(resident)
  .then(() => {
    const live = [...connected.values()]
    console.info("retired", generationId, live.length, live.filter((port) => acknowledged.has(port)).length)
  })
  .catch((error: unknown) => console.error(String(error)))
  .finally(() => self.close())
