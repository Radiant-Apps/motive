import { once } from "node:events"
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import * as Http from "@radiantops/motive-rpc/http"
import { Statement } from "effect/sql"
import { TestClock } from "effect/testing"
import { Activity, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { layerSingle } from "@radiantops/motive-cluster"
import { StatechartInspect, StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { AccessDenied, InspectRpc, OpsRpc } from "@radiantops/motive-rpc"
import { Decide, LoanChart } from "../../motive/fixtures/Branches.js"
import { open } from "./fixtures.js"
import { backends, connect, engine, protocols, sqlite } from "./transport.js"

const Notify = Schema.TaggedStruct("Notify", {})
const Work = Activity.make("Work", { success: Schema.Void })
let repaired = false
const rules = Rules.of<typeof Box>()
class Box extends State.Atomic<Box>()("Box") {
  static rules = rules(this, ({ entry, invoke, on }) => [
    entry().emit(Notify),
    invoke(Work),
    on(Work.Done),
    on(Work.Defect).when(() => repaired),
  ])
}
const box = Statechart.make(Box)
const bell = Timer.relative("Bell").each("Alarms")
const alarmRules = Rules.of<typeof Alarm>()
class Alarm extends State.Atomic<Alarm>()("Alarm") {
  static rules = alarmRules(this, ({ arm }) => [arm(bell, () => ["reminder"])])
}
const alarm = Statechart.make(Alarm)
const target = { chartName: box.name, instanceId: "mine" }
const deny = () => Effect.fail(new AccessDenied())

function waitFor<A, E>(read: Effect.Effect<A, E>, done: (value: A) => boolean) {
  return Effect.gen(function* () {
    while (true) {
      const value = yield* read
      if (done(value)) return value
      yield* Effect.yieldNow
    }
  })
}

it.effect("does not disclose an unrelated machine in an outbox redrive failure", () =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const failure = new Engine.InstanceParked({ ...target, instanceId: "other", incidentId: "private" })
    const handlers = OpsRpc.handlers(
      { ...ops, redriveOutbox: () => Effect.fail(failure) },
      { authorize: () => Effect.void, authorizeRow: () => Effect.void },
      "engine",
    )
    const invoke = handlers["StatechartOps/redriveOutbox"]
    expect(yield* Effect.flip(invoke({ target }, { headers: {} }))).toBeInstanceOf(AccessDenied)
  }).pipe(Effect.provide(engine("memory"))),
)

it.effect("authorizes each lookup before reading and requires an incident redactor", () =>
  Effect.gen(function* () {
    const seen: OpsRpc.Request[] = []
    let reads = 0
    const read = () => {
      reads++
      return Effect.undefined
    }
    const ops = { ...(yield* Engine.StatechartOps), incident: read, disposition: read }
    const info = { headers: { role: "observer" } }
    const policy: OpsRpc.Policy<never> = {
      authorize: (request, headers) => {
        expect(headers).toEqual(info.headers)
        seen.push(request)
        return Effect.succeed(false)
      },
      authorizeRow: deny,
      redactIncident: Effect.succeed,
    }
    const denied = OpsRpc.handlers(ops, policy)
    const incident = { target, incidentId: "private" }
    const disposition = { target, requestId: "retry" }
    expect(yield* Effect.flip(denied["StatechartOps/incident"](incident, info))).toEqual(new AccessDenied())
    expect(yield* Effect.flip(denied["StatechartOps/disposition"](disposition, info))).toEqual(
      new AccessDenied(),
    )
    expect(seen).toEqual([
      { operation: "incident", ...incident },
      { operation: "disposition", ...disposition },
    ])
    const unconfigured = OpsRpc.handlers(ops, { authorize: () => Effect.void, authorizeRow: deny })
    expect(yield* Effect.flip(unconfigured["StatechartOps/incident"](incident, info))).toEqual(
      new AccessDenied(),
    )
    expect(reads).toBe(0)
  }).pipe(Effect.provide(engine("memory"))),
)

const foreign = new Engine.StorageError({
  chartName: "HiddenChart",
  instanceId: "hidden-machine",
  operation: "InspectionFailed",
  phase: "Read",
  evidence: [],
})
const allow = { authorize: () => Effect.void, authorizeRow: () => Effect.void }
const withRedrive = (redriveOutbox: Engine.Ops["redriveOutbox"]) =>
  Layer.effect(
    Engine.StatechartOps,
    Effect.map(Engine.StatechartOps, (ops) => ({ ...ops, redriveOutbox })),
  ).pipe(Layer.provide(engine("memory")))
const privateAnswer = (body: string) => {
  expect(body).toContain("AccessDenied")
  expect(body).not.toContain(foreign.chartName)
  expect(body).not.toContain(foreign.instanceId)
}

for (const protocol of ["http", "websocket"] as const)
  it.live(
    protocol + " / checks the entire legacy outbox batch before redrive and conceals inspection failures",
    () => {
      const first = Array.from({ length: 1000 }, (_, actionIndex) => ({
        ...target,
        id: "row-" + actionIndex,
        seq: 1,
        actionIndex,
        kind: "Emit",
        source: "Step" as const,
        destination: "Notify",
        lane: null,
        payload: null,
        status: "pending" as const,
        failures: 0,
        redriven: false,
        attempts: 0,
        claimEpoch: null,
        nextDeliverAt: Option.none(),
      }))
      const pages: unknown[] = []
      const redrives: unknown[] = []
      let broken = true
      const outboxPending: InspectRpc.Reader["outboxPending"] = (request) => {
        pages.push(request)
        if (!request.after) return Effect.succeed(first)
        if (broken) return Effect.fail(foreign)
        return Effect.succeed([
          { ...first[0]!, seq: 2, id: "later", status: "exhausted" },
          { ...first[1]!, seq: 2, id: "wrong", instanceId: foreign.instanceId },
          { ...first[2]!, seq: 2, id: "claimed", status: "delivering" },
        ])
      }
      const handlers = OpsRpc.toLayer(allow, {
        inspect: Effect.succeed({ outboxPending }),
        mailbox: Effect.succeed({ wake: () => Effect.die("Unexpected wake") }),
      })
      return Effect.gen(function* () {
        const { path, rpc } = yield* connect(protocol, OpsRpc.group)
        const tag = "StatechartOps/redriveOutbox"
        const rowIds = ["row-0", "later"] as const
        const request = { target, rowIds }
        const body = JSON.stringify({ _tag: "Request", id: "1", tag, headers: [], payload: request })
        const reply = yield* Effect.promise(async () => {
          if (protocol === "http")
            return (await fetch("http://" + path, { method: "POST", body: body + "\n" })).text()
          const socket = new WebSocket("ws://" + path)
          try {
            socket.addEventListener("open", () => socket.send(body))
            const [message] = await once(socket, "message")
            return String(message.data)
          } finally {
            socket.close()
          }
        })
        privateAnswer(reply)
        expect(pages).toEqual([
          { ...target, limit: 1000 },
          { ...target, limit: 1000, after: [1, 999] },
        ])
        broken = false
        for (const id of ["wrong", "claimed", "missing"])
          expect(yield* Effect.flip(rpc[tag]({ target, rowIds: ["row-0", id] }))).toBeInstanceOf(
            AccessDenied,
          )
        expect(redrives).toEqual([])
        yield* rpc[tag](request)
        expect(redrives).toEqual([[target.chartName, target.instanceId, rowIds]])
      }).pipe(
        Effect.scoped,
        Effect.provide(
          handlers.pipe(
            Layer.provide(
              withRedrive((...args) =>
                Effect.sync(() => {
                  redrives.push(args)
                }),
              ),
            ),
          ),
        ),
      )
    },
  )

// Unary HTTP always selects engine delivery. Check its actual response before decoding too.
it.live("unary HTTP / conceals another machine in an outbox failure", () => {
  const http = Http.makeOps(box)
  const routes = HttpApiBuilder.layer(http.api).pipe(Layer.provide(http.toLayer(allow)))
  return Effect.gen(function* () {
    const web = createServer()
    yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
      ),
    )
    const address = web.address()
    if (!address || typeof address === "string") throw new Error("Missing TCP address")
    const reply = yield* Effect.promise(() =>
      fetch(`http://127.0.0.1:${address.port}/statecharts/Box/ops/redriveOutbox`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instanceId: target.instanceId, rowIds: ["row"] }),
      }),
    )
    expect(reply.status).toBe(403)
    privateAnswer(yield* Effect.promise(() => reply.text()))
  }).pipe(Effect.provide(withRedrive(() => Effect.fail(foreign))))
})

for (const protocol of protocols) {
  for (const backend of backends) {
    it.effect(
      backend + " / " + protocol + " / guards park recovery and compares the expected incident",
      () => {
        const rows: string[] = []
        const handlers = OpsRpc.toLayer({
          authorize: (request) =>
            (
              request.operation === "listParked"
                ? request.chartName === box.name
                : request.target.chartName === box.name && request.target.instanceId !== "forbidden"
            )
              ? Effect.void
              : deny(),
          authorizeRow: ({ rowId }) =>
            Effect.sync(() => {
              rows.push(rowId)
            }),
          redactIncident: (record) => Effect.succeed({ ...record, cause: [], privateField: "hidden" }),
        })
        return Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const driver = yield* Engine.StatechartEngine
          const { rpc } = yield* connect(protocol, OpsRpc.group)
          const remote = OpsRpc.client(rpc)
          const list = rpc["StatechartOps/listParked"]
          const redrive = rpc["StatechartOps/redriveParked"]
          const interrupt = rpc["StatechartOps/interruptParked"]
          expect(yield* Effect.flip(list({ chartName: "foreign" }))).toBeInstanceOf(AccessDenied)
          const forbidden = { ...target, instanceId: "forbidden" }
          expect(yield* Effect.flip(remote.incident(forbidden, "x"))).toBeInstanceOf(AccessDenied)
          expect(yield* Effect.flip(remote.disposition(forbidden, "x"))).toBeInstanceOf(AccessDenied)
          expect(yield* Effect.flip(rpc["StatechartOps/redriveOutbox"]({ target }))).toBeInstanceOf(
            AccessDenied,
          )
          expect(
            yield* Effect.flip(
              redrive({ target: { ...target, instanceId: "forbidden" }, expectedIncidentId: "x" }),
            ),
          ).toBeInstanceOf(AccessDenied)
          yield* box.register({
            activities: {
              Work: () =>
                Effect.suspend(() => (repaired ? Effect.void : Effect.die(new Error("private failure")))),
            },
          })
          for (const verb of ["redrive", "interrupt"]) {
            const who = { ...target, instanceId: verb }
            repaired = false
            yield* driver.start(box.name, who.instanceId)
            yield* waitFor(ops.listParked(box.name), (items) => items.length === 1)
            const [incident] = yield* list({ chartName: box.name })
            expect(incident?.target).toEqual(who)
            expect(incident?.cause).toEqual([])
            expect(incident).not.toHaveProperty("privateField")
            expect(yield* remote.incident(who, "missing")).toBeUndefined()
            expect(yield* remote.disposition(who, verb)).toBeUndefined()
            const record = yield* remote.incident(who, incident!.incidentId)
            expect(record).toEqual(incident)
            expect((yield* ops.incident(who, incident!.incidentId))?.cause.length).toBeGreaterThan(0)
            expect(JSON.stringify(incident)).not.toContain("private failure")
            const dutyId = incident!.duties[0]!.id
            const request = { target: who, expectedIncidentId: incident!.incidentId, requestId: verb }
            expect(yield* Effect.flip(redrive({ ...request, expectedIncidentId: "stale" }))).toBeInstanceOf(
              Engine.ParkIncidentConflict,
            )
            repaired = true
            if (verb === "redrive") {
              const answer = yield* redrive({ ...request, dutyId })
              expect(answer.outcome).toBe(backend === "memory" ? "ReplayCommitted" : "Queued")
              expect(rows).toEqual([dutyId])
              const settled = yield* waitFor(
                remote.disposition(who, verb),
                (result) => result?.outcome === "ReplayCommitted",
              )
              expect(settled).toMatchObject({
                target: who,
                requestId: verb,
                incidentId: incident!.incidentId,
              })
              expect((yield* redrive({ ...request, dutyId })).outcome).toBe("ReplayCommitted")
              expect(incident).toMatchObject({ origin: "Activity", ancestry: [who], seq: 1 })
            } else {
              const answer = yield* interrupt(request)
              expect(answer.outcome).toBe("Interrupted")
              expect(yield* remote.disposition(who, verb)).toEqual(answer)
            }
            expect(yield* list({ chartName: box.name })).toEqual([])
            expect(yield* remote.incident(who, incident!.incidentId)).toMatchObject({
              incidentId: incident!.incidentId,
              cause: [],
            })
            expect(
              yield* Effect.flip(interrupt({ ...request, requestId: verb + "-stale" })),
            ).toBeInstanceOf(Engine.ParkIncidentConflict)
          }
        }).pipe(
          Effect.scoped,
          Effect.provide(handlers.pipe(Layer.provideMerge(engine(backend)))),
          TestClock.withLive,
        )
      },
    )
  }

  it.effect(
    protocol + " / only wakes the authorized target after every named outbox row is checked",
    () => {
      const deliveries: string[] = []
      const keys: string[] = []
      const checked: string[] = []
      let blocked = ""
      const handlers = OpsRpc.toLayer(
        {
          authorize: (request) =>
            request.operation === "redriveOutbox" && request.target.instanceId !== "forbidden"
              ? Effect.void
              : deny(),
          authorizeRow: ({ rowId }) => {
            checked.push(rowId)
            return rowId === blocked ? deny() : Effect.void
          },
        },
        "engine",
      )
      return Effect.gen(function* () {
        const driver = yield* Engine.StatechartEngine
        const inspect = yield* StatechartInspect
        const { rpc } = yield* connect(protocol, OpsRpc.group.merge(InspectRpc.group))
        const redrive = rpc["StatechartOps/redriveOutbox"]
        const running = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        let attempts = 0
        yield* box.register(
          {
            activities: { Work: () => Effect.void },
            emits: {
              Notify: ({ redelivery, idempotencyKey }) =>
                Effect.gen(function* () {
                  deliveries.push(redelivery)
                  keys.push(idempotencyKey)
                  attempts++
                  yield* Deferred.succeed(running, undefined)
                  yield* Deferred.await(release)
                  if (attempts < 3) return yield* Effect.die("private delivery failure")
                }),
            },
          },
          { redelivery: { maxAttempts: 2, schedule: () => 10 } },
        )
        yield* driver.start(box.name, target.instanceId)
        yield* Deferred.await(running)
        const [row] = (yield* inspect.outboxPending(target)).filter((row) => row.kind === "Emit")
        const id = row!.id
        expect(row?.status).toBe("delivering")
        expect(
          (yield* rpc["StatechartInspect/outboxPending"](target)).filter((r) => r.id === id),
        ).toMatchObject([{ id, ...target, status: "delivering" }])
        expect(
          yield* Effect.flip(redrive({ target: { ...target, instanceId: "forbidden" }, rowIds: [id] })),
        ).toBeInstanceOf(AccessDenied)
        expect(checked).toEqual([])
        blocked = "denied"
        expect(yield* Effect.flip(redrive({ target, rowIds: [id, blocked] }))).toBeInstanceOf(AccessDenied)
        expect(checked, "a named outbox row bypassed authorization").toEqual([id, blocked])
        expect(
          yield* Effect.flip(redrive({ target: { ...target, instanceId: "other" }, rowIds: [id] })),
        ).toBeInstanceOf(AccessDenied)
        expect(yield* Effect.flip(redrive({ target, rowIds: [id, "unknown"] }))).toBeInstanceOf(
          AccessDenied,
        )
        expect(yield* Effect.flip(redrive({ target, rowIds: [id] }))).toBeInstanceOf(AccessDenied)
        yield* Deferred.succeed(release, undefined)
        yield* waitFor(inspect.outboxPending(target), (rows) =>
          rows.some((r) => r.id === id && r.status === "exhausted"),
        )
        const exhausted = yield* rpc["StatechartInspect/outboxPending"](target)
        expect(exhausted).toMatchObject([{ id, status: "exhausted", failures: 2 }])
        expect(JSON.stringify(exhausted)).not.toContain("private delivery failure")
        expect(yield* (yield* Engine.StatechartOps).listParked(box.name)).toEqual([])
        yield* redrive({ target })
        expect(yield* Effect.flip(redrive({ target, rowIds: [id, "unknown"] }))).toBeInstanceOf(
          AccessDenied,
        )
        expect(
          yield* Effect.flip(redrive({ target: { ...target, instanceId: "other" }, rowIds: [id] })),
        ).toBeInstanceOf(AccessDenied)
        expect((yield* inspect.outboxPending(target))[0]?.status).toBe("exhausted")
        yield* redrive({ target, rowIds: [id] })
        yield* waitFor(inspect.outboxPending(target), (rows) => !rows.length)
        expect(yield* Effect.flip(redrive({ target, rowIds: [id] }))).toBeInstanceOf(AccessDenied)
        expect(deliveries).toEqual(["fresh", "reclaimed", "redriven"])
        expect(new Set(keys).size).toBe(1)
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            handlers,
            InspectRpc.toLayer(StatechartInspect, () => Effect.void),
          ).pipe(Layer.provideMerge(sqlite())),
        ),
        TestClock.withLive,
      )
    },
  )

  it.effect(
    protocol + " / inspects live and unborn instances with SQL writes disabled and the engine closed",
    () =>
      Effect.gen(function* () {
        const {
          db: { sql },
        } = yield* driverStorage
        yield* Effect.gen(function* () {
          const ticket = yield* open
          yield* ticket.send.Assign({ assignee: "Ada" })
          const engine = yield* Engine.StatechartEngine
          yield* alarm.register({ timers: { Bell: () => 60_000 } })
          yield* engine.start(alarm.name, "active")
          repaired = false
          yield* box.register({ activities: { Work: () => Effect.die(new Error("defect")) } })
          yield* engine.start(box.name, "parked")
          yield* waitFor((yield* Engine.StatechartOps).listParked(box.name), (items) => items.length === 1)
        }).pipe(Effect.scoped, Effect.provide(layerSingle()))
        yield* sql`PRAGMA query_only=ON`
        const queries: string[] = []
        const capture = Statement.CurrentTransformer.of((stmt) =>
          Effect.sync(() => {
            queries.push(stmt.compile()[0])
            return stmt
          }),
        )
        const handlers = InspectRpc.toLayer(StatechartInspect, (request) =>
          ["Ticket", "Alarm", "Box"].includes(request.payload.chartName) ? Effect.void : deny(),
        )
        yield* Effect.gen(function* () {
          const { rpc } = yield* connect(protocol, InspectRpc.group)
          const key = { chartName: "Ticket", instanceId: "42" }
          const absent = { ...key, instanceId: "unborn" }
          expect(
            yield* Effect.flip(rpc["StatechartInspect/headCheckpoint"]({ ...key, chartName: "private" })),
          ).toBeInstanceOf(AccessDenied)
          expect(yield* rpc["StatechartInspect/headCheckpoint"](absent)).toBeUndefined()
          expect(yield* rpc["StatechartInspect/members"](absent)).toEqual([])
          expect(yield* rpc["StatechartInspect/steps"](absent)).toEqual([])
          expect(yield* rpc["StatechartInspect/outboxPending"](absent)).toEqual([])
          expect(yield* rpc["StatechartInspect/parkJournal"](absent)).toEqual([])
          expect(yield* rpc["StatechartInspect/headCheckpoint"](key)).toMatchObject({
            seq: 2,
            status: "running",
          })
          expect(yield* rpc["StatechartInspect/members"](key)).toEqual([])
          const [timer] = yield* rpc["StatechartInspect/members"]({
            chartName: alarm.name,
            instanceId: "active",
          })
          expect(timer?.memberKey).toBe("reminder")
          expect(timer?.member).toMatchObject({ key: "reminder" })
          expect(
            yield* rpc["StatechartInspect/steps"]({ ...key, fromSeq: 2, toSeq: 2, limit: 1 }),
          ).toMatchObject([{ seq: 2 }])
          expect(yield* rpc["StatechartInspect/outboxPending"](key)).toEqual([])
          expect(yield* rpc["StatechartInspect/parkJournal"](key)).toEqual([])
          const [park] = yield* rpc["StatechartInspect/parkJournal"]({
            chartName: box.name,
            instanceId: "parked",
          })
          expect(park?.seq).toBe(1)
          expect(park?.incidentId).toBeTruthy()
          expect(
            yield* rpc["StatechartInspect/instancesByStatus"]({ chartName: "Ticket", status: "running" }),
          ).toMatchObject([{ instanceId: "42", seq: 2 }])
          expect(yield* rpc["StatechartInspect/headCheckpoint"](absent)).toBeUndefined()
        }).pipe(
          Effect.scoped,
          Effect.provide(handlers.pipe(Layer.provide(StatechartInspect.layer))),
          Effect.provideService(Statement.CurrentTransformer, capture),
        )
        // The description of the chart is a query of its own, but only once.
        expect(queries).toHaveLength(18)
        expect(queries[1]).toContain("pragma_table_info")
        expect(queries[2]).toContain("statechart_version")
        for (const query of queries) expect(query).toMatch(/^SELECT /)
        expect(yield* sql`SELECT instance_id FROM statechart_heads ORDER BY instance_id`).toEqual([
          { instance_id: "42" },
          { instance_id: "active" },
          { instance_id: "parked" },
        ])
      }).pipe(Effect.provide(StatechartStorage.layerMemory()), TestClock.withLive),
  )

  it.effect(protocol + " / reads the branch that ran from a saved step", () =>
    Effect.gen(function* () {
      const { rpc } = yield* connect(protocol, InspectRpc.group)
      const loan = { chartName: LoanChart.name, instanceId: "loan" }
      const driver = yield* Engine.StatechartEngine
      yield* LoanChart.register()
      yield* driver.start(loan.chartName, loan.instanceId)
      yield* driver.send(loan.chartName, loan.instanceId, Decide.make({ amount: 500 }))
      const [, step] = yield* rpc["StatechartInspect/steps"](loan)
      expect(step!.trace).toMatchObject([{ winners: [{ branch: 1 }, { branch: 0 }] }])
    }).pipe(
      Effect.scoped,
      Effect.provide(
        InspectRpc.toLayer(StatechartInspect, () => Effect.void).pipe(Layer.provideMerge(sqlite())),
      ),
      TestClock.withLive,
    ),
  )
}
