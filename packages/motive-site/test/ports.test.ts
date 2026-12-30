import { Port, Rules, State, Statechart, StatechartEngine as Engine, Violation } from "@radiantops/motive"
import { activation } from "@radiantops/motive/driver"
import { Cause, Context, Effect, Exit, Layer, Logger, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Gateway } from "../src/demos/ports/charts.js"
import { openGateway, orders } from "../src/demos/ports/runtime.js"
import { ports } from "../src/lessons/wave2c/ports.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { buildSearchIndex } from "../src/search/index.js"
import { querySearchIndex } from "../src/search/query.js"

it("keeps Port.make and complete bindings addressable without exercise beats", () => {
  const { lesson } = ports
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(
    lesson.proseSections.flatMap((section) =>
      section.blocks.filter((b) => b._tag === "Explorable").map(() => section.id),
    ),
  ).toEqual(["beat-1"])
  expect(lesson.proseSections.find((s) => s.id === "handlers")?.heading).toBe("Complete Port bindings")
  const catalog = createSiteCatalog()
  expect(querySearchIndex(buildSearchIndex(catalog), "Port.make")[0]?.href).toBe(
    "/docs/child-charts/ports#beat-1",
  )
  expect(catalog.getPlaygroundExample("ports-03")?.beatId).toBeUndefined()
})

it("uses the same two aliases across Layer swaps and closes only the interrupted session", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openGateway
        function check(audit: readonly { stage: string; detail: string }[], prefix: string) {
          expect(audit).toHaveLength(4)
          for (const suffix of ["Deposit-2500", "Balance-7500"])
            expect(
              audit.filter((row) => row.detail === prefix + "-" + suffix).map((row) => row.stage),
            ).toEqual(["issued", "accepted"])
        }
        const first = yield* run("Start")
        expect(first).toMatchObject({ mode: "Per-Instance", activations: 1, open: [orders[0]], closed: [] })
        check(first.audit, orders[0])
        const both = yield* run(orders[1])
        expect(both).toMatchObject({ activations: 2, open: orders, closed: [] })
        expect(both.audit.slice(0, 4)).toEqual(first.audit)
        check(both.audit.slice(4), orders[1])
        const after = yield* run(orders[0])
        expect(after).toMatchObject({
          activations: 2,
          open: [orders[1]],
          closed: [orders[0]],
          audit: both.audit,
        })
        const restarted = yield* run(orders[0])
        expect(restarted).toMatchObject({
          activations: 3,
          open: [orders[1], "order-101.2"],
          closed: [orders[0]],
        })
        check(restarted.audit.slice(8), "order-101.2")
        expect(yield* run(orders[1])).toMatchObject({ open: ["order-101.2"], closed: orders })
        expect(yield* run("Sandbox")).toMatchObject({
          mode: "Sandbox",
          open: [],
          closed: [],
          audit: [],
          activations: 0,
        })
        const sandbox = yield* run(orders[0])
        expect(sandbox).toMatchObject({ activations: 0, open: [], closed: [] })
        check(sandbox.audit, "sandbox")
        expect(yield* run("Per-Instance")).toMatchObject({ audit: [], open: [], activations: 0 })
      }),
    ),
  )
})

const rules = Rules.of<typeof Order>()

class Order extends State.Atomic<Order>()("Order", {
  amountCents: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Gateway.authorize, ({ state }) => ({ amountCents: state.amountCents })),
    on(Gateway.authorize.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Gateway.authorize.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
  ])
}

const OrderChart = Statechart.make(Order, {
  input: Schema.Struct({ amountCents: Schema.Int }),
  init: ({ input }) => [new Order(input)],
})

const authorize = () => Effect.succeed({ authId: "test" })
function probeRegistration(key: "direct" | "missing") {
  return key === "direct"
    ? OrderChart.registration({ activities: { "Gateway.authorize": authorize } } as never).pipe(
        Effect.provide(Gateway.toLayer(Gateway.of({ authorize, audit: () => Effect.void }))),
      )
    : OrderChart.registration().pipe(
        Effect.provideContext(Context.makeUnsafe<Port.Service<"Gateway">>(new Map())),
      )
}

function probe(key: "audit" | "direct" | "missing" | "reserved") {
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

it.each([
  ["audit", "PortRequiresEveryHandler", "Gateway"],
  ["direct", "DuplicatePortBinding", "authorize"],
  ["missing", "PortBindingRequired", "Gateway"],
  ["reserved", "ReservedPortMember", "of"],
] as const)("reports the runtime violation for %s", async (key, tag, detail) => {
  expect(await Effect.runPromise(probe(key))).toEqual({ key, tag, message: tag + " (" + detail + ")" })
})

it.each([
  ["direct", "DuplicatePortBinding"],
  ["missing", "PortBindingRequired"],
] as const)("logs %s binding violations only on memory engine activation", async (key, violation) => {
  const log: string[] = []
  const logger = Logger.layer([
    Logger.map(Logger.formatStructured, (entry) => {
      log.push(JSON.stringify(entry))
    }),
  ])
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.register(yield* probeRegistration(key))
      expect(log.join("")).not.toContain(violation)
      const failure = yield* Effect.flip(
        engine.start("Order", orders[0], Engine.StartInput.make({ input: { amountCents: 2500 } })),
      )
      expect(failure).toMatchObject({ _tag: "InvalidRegistrable", reason: "ActivationFailed" })
      expect(JSON.stringify(failure)).not.toContain(violation)
      expect(log.join("")).toContain(violation)
    }).pipe(Effect.provide(Engine.layerMemory.pipe(Layer.provideMerge(logger)))),
  )
})
