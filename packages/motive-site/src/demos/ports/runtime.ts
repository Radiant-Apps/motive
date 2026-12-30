import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Exit, Layer, Queue, Scope } from "effect"
import { handlers, Gateway, SplitOrderChart } from "./charts.js"

type Audit = Pick<typeof Gateway.audit.Type, "stage" | "detail">
type Mode = "Sandbox" | "Per-Instance"
export const orders = ["order-101", "order-102"] as const

function openOrders(parent: Scope.Scope, mode: Mode) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(parent)
    const open = new Set<string>()
    const closed: string[] = []
    const slots = orders.map((order) => ({ order, id: String(order), runs: 0, running: false }))
    const audit: Audit[] = []
    const deliveries = yield* Queue.bounded<Audit>(4)
    const finalized = yield* Queue.bounded<string>(orders.length)
    let activations = 0

    const record = (event: Audit) => Effect.asVoid(Queue.offer(deliveries, event))
    const SandboxGateway = Gateway.toLayer(handlers("sandbox", record))
    const LiveGateway = Gateway.toLayer(
      Effect.gen(function* () {
        const { instanceId } = yield* Statechart.CurrentInstance
        activations++
        open.add(instanceId)
        yield* Effect.addFinalizer(() => Effect.asVoid(Queue.offer(finalized, instanceId)))
        return handlers(instanceId, record)
      }),
    )
    const live = SplitOrderChart.toLayer().pipe(
      Layer.provide(mode === "Sandbox" ? SandboxGateway : LiveGateway),
      Layer.provideMerge(StatechartEngine.layerMemory),
    )
    const context = yield* Layer.buildWithScope(live, scope)
    const bind = yield* SplitOrderChart.client.pipe(Effect.provideContext(context))
    const run = Effect.fnUntraced(function* (action: string) {
      const slot = slots.find(({ order }) => order === action)
      if (slot?.running) {
        yield* bind(Statechart.id(slot.id)).interrupt
        if (mode === "Per-Instance") {
          const id = yield* Queue.take(finalized)
          open.delete(id)
          closed.push(id)
        }
        slot.running = false
      } else if (slot) {
        // A repeated start on an interrupted ID returns AlreadyStarted.
        slot.runs++
        slot.id = slot.runs === 1 ? slot.order : slot.order + "." + slot.runs
        const client = bind(Statechart.id(slot.id))
        yield* client.start({ depositCents: 2500, balanceCents: 7500 })
        slot.running = true
        // Consume deliveries in order without assuming which alias settles first.
        for (let i = 0; i < 4; i++) audit.push(yield* Queue.take(deliveries))
      }
      return {
        mode,
        activations,
        open: [...open],
        closed: [...closed],
        audit: [...audit],
        slots: slots.map((slot) => ({ ...slot })),
      }
    })
    return { scope, mode, run }
  })
}

export const openGateway = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let session = yield* openOrders(parent, "Per-Instance")
  return Effect.fnUntraced(function* (action: string) {
    if ((action === "Sandbox" || action === "Per-Instance") && action !== session.mode) {
      yield* Scope.close(session.scope, Exit.void)
      session = yield* openOrders(parent, action)
    }
    return yield* session.run(action === "Start" ? orders[0] : action).pipe(Effect.timeout("5 seconds"))
  })
})
