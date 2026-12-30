import { Port, Statechart, StatechartEngine, Violation } from "@radiantops/motive"
import { activation } from "@radiantops/motive/driver"
import { Cause, Context, Deferred, Effect, Exit, Layer, Queue, Scope } from "effect"
import { handlers, Gateway, OrderChart, SplitOrderChart } from "./charts.js"

type Audit = Pick<typeof Gateway.audit.Type, "stage" | "detail">
type Mode = "Sandbox" | "Per-Instance"
export const orders = ["order-101", "order-102"] as const

function openOrders(parent: Scope.Scope, mode: Mode) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(parent)
    const open = new Set<string>()
    const closed: string[] = []
    const started = new Set<string>()
    const audit: Audit[] = []
    const deliveries = yield* Queue.bounded<Audit>(4)
    const finalized = yield* Deferred.make<void>()
    let activations = 0
    let interrupted = false

    const record = (event: Audit) => Effect.asVoid(Queue.offer(deliveries, event))
    const SandboxGateway = Gateway.toLayer(handlers("sandbox", record))
    const LiveGateway = Gateway.toLayer(
      Effect.gen(function* () {
        const { instanceId } = yield* Statechart.CurrentInstance
        activations++
        open.add(instanceId)
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            open.delete(instanceId)
            closed.push(instanceId)
            if (instanceId === orders[0]) yield* Deferred.succeed(finalized, undefined)
          }),
        )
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
      const id = orders.find((order) => order === action)
      if (id && !started.has(id)) {
        const client = bind(Statechart.id(id))
        yield* client.start({ depositCents: 2500, balanceCents: 7500 })
        started.add(id)
        // Consume deliveries in order without assuming which alias settles first.
        for (let i = 0; i < 4; i++) audit.push(yield* Queue.take(deliveries))
      }
      if (action === "interrupt" && started.has(orders[0]) && !interrupted) {
        yield* bind(Statechart.id(orders[0])).interrupt
        if (mode === "Per-Instance") yield* Deferred.await(finalized)
        interrupted = true
      }
      return {
        mode,
        activations,
        open: [...open],
        closed: [...closed],
        audit: [...audit],
        started: [...started],
        interrupted,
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
    stage: "Activation",
    code: "TS2345",
    check: `Argument of type '{ activities: { "Gateway.authorize": () => Effect.Effect<{ authId: string; }, never, never>; }; }' is not assignable to parameter of type 'undefined'.`,
    call: 'OrderChart.toLayer({ activities: { "Gateway.authorize": authorize } })',
  },
  missing: {
    label: "Omit Gateway Layer at activation",
    stage: "Activation",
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

// Only deliberately invalid inputs cross the type boundary. Keep the
// resulting registration and the driver's activation fully typed.
export function probe(key: keyof typeof probes) {
  const attempt = Effect.gen(function* () {
    const authorize = () => Effect.succeed({ authId: "test" })
    if (key === "audit") return Gateway.of({ authorize } as never)
    if (key === "reserved") return Port.make("Bad", { of: Port.emit({}) } as never)
    const SandboxGateway = Gateway.toLayer(Gateway.of({ authorize, audit: () => Effect.void }))
    const registration =
      key === "direct"
        ? OrderChart.registration({ activities: { "Gateway.authorize": authorize } } as never).pipe(
            Effect.provide(SandboxGateway),
          )
        : OrderChart.registration().pipe(
            Effect.provideContext(Context.makeUnsafe<Port.Service<"Gateway">>(new Map())),
          )
    const reg = yield* registration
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
