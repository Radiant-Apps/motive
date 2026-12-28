// The ID of a machine can be private, for example an account number. A remote caller that has access only to a
// child must not learn it, also when another machine is the reason why the child cannot answer.
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Layer, Schema } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Activity, Resource, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { AccessDenied, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { journal } from "../../motive/test/author-errors.js"
import { charts, clerk, office, Say } from "../../motive/test/parked-parent.js"
import { backends, connect, engine, protocols, sqlite } from "./transport.js"

const surface = View.make(clerk).withSend(Say)
const view = ViewRpc.make(surface)
const handlers = view.toLayer(ViewRpc.allowAll)
const http = ViewHttpApi.make(surface)
const backend = charts.pipe(Layer.provideMerge(sqlite()))

/** The store cannot read this machine any more. */
const damage = (chartName: string) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    yield* db.sql`UPDATE ${db.table("heads")} SET manifest_digest='lost' WHERE chart_name=${chartName}`
  })

type Machine = Engine.Incident["target"]
/** What a caller learns of an error about another machine. */
const unavailable = (target: Machine, phase: Engine.StorageError["phase"]) =>
  new Engine.StorageError({ ...target, operation: "RelatedMachineUnavailable", phase, evidence: [] })

/** The errors about another machine that only the server's log has. */
function serverLog() {
  const { entries, logger } = journal()
  const related = () =>
    entries
      .filter(({ message }) => message === "The request failed because of another machine.")
      .map(({ annotations }) => annotations)
  return { logger, related }
}

/** Send over unary HTTP, which has a status for each error. */
const serveHttp = <E, R>(chartName: string, routes: Layer.Layer<never, E, R>) =>
  Effect.gen(function* () {
    const web = createServer()
    yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
      ),
    )
    const address = web.address()
    if (!address || typeof address === "string") throw new Error("Missing TCP address")
    return (instanceId: string, _tag: string) =>
      Effect.promise(() =>
        fetch(`http://127.0.0.1:${address.port}/statecharts/${chartName}/send`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ instanceId, event: { _tag } }),
        }).then(async (response) => ({ status: response.status, body: await response.json() })),
      )
  })
const clerkRoutes = HttpApiBuilder.layer(http.api).pipe(
  Layer.provide(http.toLayer({ authorize: () => Effect.void })),
)
/** The error in an answer of unary HTTP. */
const errorIn = ({ status, body }: { readonly status: number; readonly body: unknown }) => {
  const error = Schema.decodeUnknownSync(Engine.SendError)(body)
  expect(status).toBe(error._tag === "KeyTooLong" ? 400 : 500)
  return error
}

for (const protocol of protocols) {
  it.live(protocol + " / a send tells its caller nothing about the machines above", () => {
    const log = serverLog()
    return Effect.gen(function* () {
      const { root, parent, child, park } = yield* office
      const { rpc } = yield* connect(protocol, view.group)
      const send = Effect.flip(view.client(rpc, child.instanceId).send.Say())
      yield* damage(parent.chartName)
      const unreadable = yield* send
      expect(unreadable).toEqual(unavailable(child, "Read"))
      const { incidentId } = yield* park(root)
      const parked = yield* send
      expect(parked).toEqual(new Engine.InstanceParked({ ...child, incidentId }))
      const told = JSON.stringify([unreadable, parked])
      for (const { chartName, instanceId } of [root, parent]) {
        expect(told).not.toContain(chartName)
        expect(told).not.toContain(instanceId)
      }
      // Whoever runs the server can still find the machine that cannot be read.
      expect(log.related()).toMatchObject([
        { ...child, error: { _tag: "CheckpointIncompatible", ...parent } },
      ])
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.provideMerge(Layer.provideMerge(handlers, backend), log.logger)),
    )
  })

  it.live(protocol + " / a stale child request cannot disclose or resolve the root incident", () => {
    const allowed = new Set<string>()
    let asked: OpsRpc.Request[] = []
    const operator = OpsRpc.toLayer({
      authorize: (request) => {
        asked.push(request)
        return "target" in request && allowed.has(request.target.instanceId)
          ? Effect.void
          : Effect.fail(new AccessDenied())
      },
      authorizeRow: () => Effect.void,
    })
    return Effect.gen(function* () {
      const { root, child, park, request, ended } = yield* office
      const { rpc } = yield* connect(protocol, OpsRpc.group)
      const interrupt = rpc["StatechartOps/interruptParked"]
      const redrive = rpc["StatechartOps/redriveParked"]
      const own = { target: child, requestId: "invalid", expectedIncidentId: "stale" }
      const above = yield* park(root)

      expect(yield* Effect.flip(interrupt(own))).toEqual(new AccessDenied())
      allowed.add(child.instanceId)
      const stale = yield* Effect.flip(interrupt(own))
      expect(stale).toBeInstanceOf(Engine.ParkIncidentConflict)
      expect(JSON.stringify(stale)).not.toContain(above.incidentId)
      expect(yield* Effect.flip(redrive(request(above)))).toEqual(new AccessDenied())
      allowed.add(root.instanceId)
      asked = []
      yield* ended(yield* redrive(request(above)))
      expect(asked).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(operator, backend)))
  })
}

it.live("unary HTTP / a send tells its caller nothing about the machines above", () =>
  Effect.gen(function* () {
    const { root, parent, child, park } = yield* office
    const send = yield* serveHttp(clerk.name, clerkRoutes)
    yield* damage(parent.chartName)
    const failed = (error: Engine.SendError) => ({
      status: 500,
      body: Schema.encodeSync(Engine.SendError)(error),
    })
    expect(yield* send(child.instanceId, "Say")).toEqual(failed(unavailable(child, "Read")))
    const { incidentId } = yield* park(root)
    expect(yield* send(child.instanceId, "Say")).toEqual(
      failed(new Engine.InstanceParked({ ...child, incidentId })),
    )
  }).pipe(Effect.scoped, Effect.provide(backend)),
)

const own = { chartName: clerk.name, instanceId: "child-1" }
const above = { chartName: "Hall", instanceId: "account-567" }
const evidence: Engine.Evidence = [{ kind: "Fail", index: 0 }]
const storage = (target: Machine, phase: Engine.StorageError["phase"]) =>
  new Engine.StorageError({ ...target, operation: "SQL/ConnectionError", phase, evidence })
const checkpoint = (target: Machine, phase: Engine.CheckpointIncompatible["phase"]) =>
  new Engine.CheckpointIncompatible({ ...target, seq: 7, artifact: "Head", phase, evidence })
/** An error about another machine, and what is left of its phase. */
const withheld: readonly (readonly [Engine.SendError, Engine.StorageError["phase"]])[] = [
  [storage(above, "BeforeCommit"), "BeforeCommit"],
  [storage(above, "Read"), "Read"],
  [storage(above, "AfterCommit"), "AfterCommit"],
  [storage(above, "Unknown"), "Unknown"],
  [checkpoint(above, "BeforeCommit"), "BeforeCommit"],
  [checkpoint(above, "Read"), "Read"],
  // The step was saved. Only its reply could not be read.
  [checkpoint(above, "Reply"), "AfterCommit"],
  [
    new Engine.GenerationOutcomeUnknown({ ...above, operation: "Send", generation: "generation-1" }),
    "Unknown",
  ],
  [new Engine.RuntimeStopped({ ...own, instanceId: above.instanceId }), "Unknown"],
  [new Engine.RuntimeStopped({ ...own, chartName: above.chartName }), "Unknown"],
  [new Engine.ChartNotRegistered({ chartName: above.chartName }), "Unknown"],
  // A send cannot fail with this one yet. An error that nobody has looked at stays on the server.
  [new Engine.ChangesHistoryGap({ ...own, expected: 1, observed: 2 }) as never, "Unknown"],
]
const passed: readonly Engine.SendError[] = [
  storage(own, "Unknown"),
  checkpoint(own, "Reply"),
  new Engine.InstanceParked({ ...own, incidentId: "incident-7" }),
  new Engine.ChartNotRegistered({ chartName: own.chartName }),
  new Engine.GenerationProtocolFailure({ reason: "Closed" }),
  new Engine.KeyTooLong({ ...own, kind: "MessageId", site: "Say", bytes: 1200, limit: 1100 }),
]
/** Fail with this error, and throw something beside it, as a cleanup can. */
const besides = <E>(error: E) =>
  Effect.failCause(
    Cause.fromReasons<E>([
      ...Cause.fail(error).reasons,
      ...Cause.die(new Error("Cannot close " + above.instanceId)).reasons,
    ]),
  )
/** An engine that refuses every send like this. */
const failing = (refuse: () => Effect.Effect<never, Engine.SendError>) =>
  Effect.map(Engine.StatechartEngine, (driver) => ({
    ...driver,
    send: () => Effect.suspend(refuse),
  })).pipe(Layer.effect(Engine.StatechartEngine), Layer.provide(engine("memory")))

const transports = [...protocols, "unary HTTP"] as const
/** A send, and the error that its caller gets. */
const sending = (protocol: (typeof transports)[number]) =>
  Effect.gen(function* () {
    if (protocol === "unary HTTP") {
      const send = yield* serveHttp(clerk.name, clerkRoutes)
      return { refusal: Effect.map(send(own.instanceId, "Say"), errorIn) }
    }
    const { rpc } = yield* connect(protocol, view.group)
    return { refusal: Effect.flip(view.client(rpc, own.instanceId).send.Say()) }
  })
for (const protocol of transports) {
  it.live(protocol + " / an error about another machine keeps only whether the event may be saved", () => {
    let failure = passed[0]!
    return Effect.gen(function* () {
      const { refusal } = yield* sending(protocol)
      for (const [error, phase] of withheld) {
        failure = error
        expect(yield* refusal).toEqual(unavailable(own, phase))
      }
      for (const error of passed) {
        failure = error
        expect(yield* refusal).toEqual(error)
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.provideMerge(
          handlers,
          failing(() => Effect.fail(failure)),
        ),
      ),
    )
  })
  it.live(protocol + " / such an error is withheld too if something was thrown beside it", () =>
    Effect.gen(function* () {
      const { refusal } = yield* sending(protocol)
      expect(yield* refusal).toEqual(unavailable(own, "AfterCommit"))
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.provideMerge(
          handlers,
          failing(() => besides(storage(above, "AfterCommit"))),
        ),
      ),
    ),
  )
  it.live(
    protocol + " / a caller learns that the key of a child is too long, and only the log has its chart",
    () => {
      const log = journal()
      const long = { ...own, kind: "FamilyKey", bytes: 1200, limit: 1100 } as const
      return Effect.gen(function* () {
        const { refusal } = yield* sending(protocol)
        const error = yield* refusal
        expect(error).toEqual(new Engine.KeyTooLong(long))
        expect(error).not.toHaveProperty("site")
        expect(error.message).toBe(
          "A key of the family is too long: 1200 bytes as JSON, and the limit is 1100.",
        )
        expect(log.about("Audit")).toMatchObject([{ annotations: own }])
      }).pipe(
        Effect.scoped,
        Effect.provide(
          handlers.pipe(
            Layer.provideMerge(
              failing(() => Effect.fail(new Engine.KeyTooLong({ ...long, site: "Audit" }))),
            ),
            Layer.provideMerge(log.logger),
          ),
        ),
      )
    },
  )
}

for (const protocol of protocols)
  it.live(protocol + " / an operator learns nothing if the policy cannot decide", () => {
    let failure: Engine.ResolveError | undefined
    let refuse: (error: Engine.ResolveError) => Effect.Effect<never, Engine.ResolveError> = Effect.fail
    const refused = () => Effect.suspend(() => refuse(failure!))
    const refusing = Effect.map(Engine.StatechartOps, (ops) => ({
      ...ops,
      redriveParked: refused,
      interruptParked: refused,
    })).pipe(Layer.effect(Engine.StatechartOps), Layer.provide(engine("memory")))
    const operator = OpsRpc.toLayer({
      authorize: (request) =>
        "target" in request && request.target.instanceId === above.instanceId
          ? Effect.die(new Error("Cannot look up " + above.instanceId))
          : Effect.void,
      authorizeRow: () => Effect.void,
    })
    return Effect.gen(function* () {
      const { rpc } = yield* connect(protocol, OpsRpc.group)
      for (const name of ["StatechartOps/redriveParked", "StatechartOps/interruptParked"] as const) {
        const call = Effect.flip(rpc[name]({ target: own, expectedIncidentId: "incident-7" }))
        for (refuse of [besides, Effect.fail])
          for (failure of [
            // There is no machine to ask about.
            new Engine.ChartNotRegistered({ chartName: above.chartName }),
            // The policy throws when it is asked about this one.
            new Engine.InstanceParked({ ...above, incidentId: "incident-8" }),
          ])
            expect(yield* call).toEqual(new AccessDenied())
        for (failure of [
          new Engine.ChartNotRegistered({ chartName: own.chartName }),
          new Engine.GenerationProtocolFailure({ reason: "Closed" }),
          // Whoever may resolve a machine also learns what it needs.
          new Engine.ResourceProviderUnavailable({ ...own, provider: above.instanceId }),
          new Engine.ChildArmingDefect({ ...own, site: above.chartName, evidence }),
        ])
          expect(yield* call).toEqual(failure)
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.provide(operator, refusing)))
  })

const rules = Rules.of<typeof Floor>()
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(Say, Opened)])
}
class Opened extends State.Atomic<Opened>()("Opened") {
  static rules = rules(this, ({ spawn, on }) => [spawn(clerk), on(clerk.Defect)])
}
class Floor extends State.Compound<Floor>()("Floor") {
  static states = States.make(() => [Closed, Opened])
}
const floor = Statechart.make(Floor, { accepts: [Say] })
const floors = ViewRpc.make(View.make(floor).withSend(Say))

for (const name of backends)
  it.live(name + " / a send cannot start a child whose chart is missing", () => {
    const log = serverLog()
    return Effect.gen(function* () {
      yield* floor.register()
      yield* (yield* Engine.StatechartEngine).start(floor.name, "first")
      const { rpc } = yield* connect("memory", floors.group)
      const target = { chartName: floor.name, instanceId: "first" }
      expect(yield* Effect.flip(floors.client(rpc, "first").send.Say())).toEqual(
        unavailable(target, "Unknown"),
      )
      expect(log.related()).toEqual([
        {
          ...target,
          error: expect.objectContaining({ _tag: "ChartNotRegistered", chartName: clerk.name }),
        },
      ])
    }).pipe(
      Effect.scoped,
      Effect.provide(
        floors
          .toLayer(ViewRpc.allowAll)
          .pipe(Layer.provideMerge(engine(name)), Layer.provideMerge(log.logger)),
      ),
    )
  })

const Hire = Schema.TaggedStruct("Hire", {})
const Borrow = Schema.TaggedStruct("Borrow", {})
const courier = Statechart.contract({
  name: "Courier",
  input: Schema.NonEmptyString,
  output: Schema.Never,
  error: Schema.Never,
})
class Courier extends State.Atomic<Courier>()("Courier") {}
const couriers = courier.make(Courier, { init: () => [new Courier()] })
// The engine asks for the provider when it encodes this key. It does not have to encode a plain string.
const Stamp = Resource.make("Stamp", {
  key: Schema.Struct({ name: Schema.String }),
  resource: Schema.String,
})
const SharedStamp = Stamp.slot("SharedStamp")
const UseStamp = Activity.make("UseStamp", {
  input: Schema.Struct({ stamp: Stamp.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
class Vault extends State.Atomic<Vault>()("Vault") {
  static rules = Rules.of<typeof Vault>()(this, ({ provide }) => [provide(Stamp, { capacity: 1 })])
}
const vault = Statechart.make(Vault)
const stamps = vault.resource(Stamp)
const shopRules = Rules.of<typeof Shop>()
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = shopRules(this, ({ on }) => [on(Hire, Hiring), on(Borrow, Borrowing)])
}
class Hiring extends State.Atomic<Hiring>()("Hiring") {
  // This input is not valid.
  static rules = shopRules(this, ({ spawn, on }) => [spawn(courier, () => ""), on(courier.Defect)])
}
class Borrowing extends State.Atomic<Borrowing>()("Borrowing") {
  static rules = shopRules(this, ({ invoke, on }) => [
    invoke(UseStamp, () => ({ stamp: Stamp.acquire({ name: "red" }) })).using(SharedStamp),
    on(UseStamp.Done),
    on(UseStamp.Error),
  ])
}
class Shop extends State.Compound<Shop>()("Shop") {
  static states = States.make(() => [Idle, Hiring, Borrowing])
}
const shop = Statechart.make(Shop, { accepts: [Hire, Borrow] })
const shopSurface = View.make(shop).withSend([Hire, Borrow])
const shops = ViewRpc.make(shopSurface)
const shopHttp = ViewHttpApi.make(shopSurface)
const shopRoutes = HttpApiBuilder.layer(shopHttp.api).pipe(
  Layer.provide(shopHttp.toLayer({ authorize: () => Effect.void })),
)

for (const protocol of transports)
  it.live(protocol + " / an error about the called machine does not name its child or its provider", () => {
    const log = serverLog()
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* couriers.register()
      yield* vault.register(undefined, { access: [stamps.authorize({ input: () => true })] }).pipe(
        Effect.provide(
          Stamp.toLayer(
            Stamp.of({
              acquire: () => Effect.succeed("stamp"),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
            }),
          ),
        ),
      )
      const provider = Statechart.id(above.instanceId)
      yield* shop.register(
        { activities: { UseStamp: UseStamp.of(() => Effect.void) } },
        { slots: { SharedStamp: stamps.instance(provider) } },
      )
      const target = { chartName: shop.name, instanceId: "first" }
      yield* engine.start(vault.name, provider)
      yield* engine.start(target.chartName, target.instanceId)
      yield* engine.interrupt(vault.name, provider)

      const refusals = yield* Effect.gen(function* () {
        if (protocol === "unary HTTP") {
          const send = yield* serveHttp(shop.name, shopRoutes)
          return [send(target.instanceId, "Hire"), send(target.instanceId, "Borrow")].map(
            Effect.map(errorIn),
          )
        }
        const { rpc } = yield* connect(protocol, shops.group)
        const { send } = shops.client(rpc, target.instanceId)
        return [Effect.flip(send.Hire()), Effect.flip(send.Borrow())]
      })
      for (const refusal of refusals) expect(yield* refusal).toEqual(unavailable(target, "Unknown"))
      expect(log.related()).toMatchObject([
        { ...target, error: { _tag: "ChildArmingDefect", site: courier.name } },
        {
          ...target,
          error: { _tag: "ResourceProviderUnavailable", provider: expect.stringContaining(provider) },
        },
      ])
      expect((yield* engine.snapshot(target.chartName, target.instanceId)).seq).toBe(1)
    }).pipe(
      Effect.scoped,
      Effect.provide(
        shops
          .toLayer(ViewRpc.allowAll)
          .pipe(Layer.provideMerge(engine("memory")), Layer.provideMerge(log.logger)),
      ),
    )
  })

const stamperRules = Rules.of<typeof Stamper>()
class Stamper extends State.Atomic<Stamper>()("Stamper") {
  static rules = stamperRules(this, ({ invoke, on }) => [
    invoke(UseStamp, () => ({ stamp: Stamp.acquire({ name: "red" }) })),
    on(UseStamp.Done),
    on(UseStamp.Error),
  ])
}
const stamper = Statechart.make(Stamper)
const branchRules = Rules.of<typeof Branch>()
class Branch extends State.Atomic<Branch>()("Branch") {
  static rules = branchRules(this, ({ spawn, on }) => [spawn(stamper), on(stamper.Defect), on(Hire)])
}
const branch = Statechart.make(Branch, { accepts: [Hire] })
const branchSurface = View.make(branch).withSend(Hire)
const branches = ViewRpc.make(branchSurface)
const branchHttp = ViewHttpApi.make(branchSurface)
const branchRoutes = HttpApiBuilder.layer(branchHttp.api).pipe(
  Layer.provide(branchHttp.toLayer({ authorize: () => Effect.void })),
)

for (const protocol of transports)
  it.live(protocol + " / a machine that cannot start does not say which child lacks a Resource", () => {
    const log = serverLog()
    return Effect.gen(function* () {
      yield* stamper.register({ activities: { UseStamp: UseStamp.of(() => Effect.void) } })
      yield* branch.register()
      const target = { chartName: branch.name, instanceId: "first" }
      // The first event starts the machine.
      const refusal =
        protocol === "unary HTTP"
          ? Effect.map((yield* serveHttp(branch.name, branchRoutes))(target.instanceId, "Hire"), errorIn)
          : Effect.flip(
              branches
                .client((yield* connect(protocol, branches.group)).rpc, target.instanceId)
                .send.Hire(),
            )
      expect(yield* refusal).toEqual(unavailable(target, "Unknown"))
      expect(log.related()).toMatchObject([
        {
          ...target,
          error: {
            _tag: "ResourceRequirementsNotClosed",
            requirements: [{ path: expect.stringContaining(stamper.name) }],
          },
        },
      ])
    }).pipe(
      Effect.scoped,
      Effect.provide(
        branches
          .toLayer(ViewRpc.allowAll)
          .pipe(Layer.provideMerge(engine("memory")), Layer.provideMerge(log.logger)),
      ),
    )
  })
