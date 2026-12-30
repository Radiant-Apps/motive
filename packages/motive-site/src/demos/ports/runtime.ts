import { Port, Statechart, StatechartEngine, Violation } from "@radiantops/motive"
import { activation } from "@radiantops/motive/driver"
import { Cause, Context, Effect, Exit, Layer, Queue, Scope } from "effect"
import { handlers, Gateway, OrderChart, SplitOrderChart } from "./charts.js"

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

export const probes = {
  audit: {
    label: "Omit audit handler",
    stage: "Gateway.of",
    code: "TS2345",
    check:
      "Property 'audit' is missing in type '{ authorize: () => Effect.Effect<{ authId: string; }, never, never>; }'",
    call: "Gateway.of({ authorize })",
  },
  direct: {
    label: "Bind Gateway.authorize directly on OrderChart",
    stage: "Driver activation",
    code: "TS2345",
    check: `Argument of type '{ activities: { "Gateway.authorize": () => Effect.Effect<{ authId: string; }, never, never>; }; }' is not assignable to parameter of type 'undefined'.`,
    call: 'OrderChart.toLayer({ activities: { "Gateway.authorize": authorize } })',
  },
  missing: {
    label: "Omit Gateway Layer at activation",
    stage: "Driver activation",
    code: "TS2379",
    check: `Type 'Port.Service<"Gateway">' is not assignable to type 'never'.`,
    call: "Effect.runPromise(OrderChart.register().pipe(Effect.provide(StatechartEngine.layerMemory)))",
  },
  reserved: {
    label: "Reserved member name 'of'",
    stage: "Port.make",
    code: "TS2345",
    check: 'Problem<"ReservedPortMember", "of">',
    call: 'Port.make("Bad", { of: Port.emit({}) })',
  },
} as const

// Only deliberately invalid inputs cross the type boundary. Use the same
// registration for the live driver probe and the memory engine test.
const authorize = () => Effect.succeed({ authId: "test" })
export function probeRegistration(key: "direct" | "missing") {
  return key === "direct"
    ? OrderChart.registration({ activities: { "Gateway.authorize": authorize } } as never).pipe(
        Effect.provide(Gateway.toLayer(Gateway.of({ authorize, audit: () => Effect.void }))),
      )
    : OrderChart.registration().pipe(
        Effect.provideContext(Context.makeUnsafe<Port.Service<"Gateway">>(new Map())),
      )
}

export function probe(key: keyof typeof probes) {
  const attempt = Effect.gen(function* () {
    if (key === "audit") return Gateway.of({ authorize } as never)
    if (key === "reserved") return Port.make("Bad", { of: Port.emit({}) } as never)
    const reg = yield* probeRegistration(key)
    const scope = yield* Scope.fork(yield* Effect.scope)
    return yield* activation(
      reg,
      { chartName: OrderChart.name, instanceId: Statechart.id(orders[0]) },
      scope,
    )
  }).pipe(Effect.scoped, Effect.exit)
  return Effect.map(attempt, (exit) => {
    if (Exit.isSuccess(exit)) throw new Error("Expected a Port violation")
    const err = Cause.squash(exit.cause)
    if (!(err instanceof Violation)) throw err
    return { key, tag: err._tag, message: err.message }
  })
}
