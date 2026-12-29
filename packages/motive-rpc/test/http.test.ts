import { createServer, request } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiClient } from "effect/http-api"
import { TestClock } from "effect/testing"
import { Query, Statechart, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { Assign, TicketChart } from "../../motive/fixtures/Ticket.js"
import { approval, Denied, desk, deskSurface, open, tickets } from "./fixtures.js"
import { backends, engine } from "./transport.js"

it.live("bounds JSON bodies before authorization, including requests without a content length", () => {
  const ticket = ViewHttpApi.make(tickets(), { maxBodyBytes: 128 })
  const web = createServer()
  let requests = 0
  const routes = HttpApiBuilder.layer(ticket.api).pipe(
    Layer.provide(
      ticket.toLayer({
        authorize: () =>
          Effect.sync(() => {
            requests++
          }),
      }),
    ),
  )
  return Effect.gen(function* () {
    yield* open
    yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
      ),
    )
    const address = web.address()
    if (!address || typeof address === "string") throw new Error("Missing TCP address")
    const url = `http://127.0.0.1:${address.port}/statecharts/Ticket/read`
    const input = JSON.stringify({ instanceId: "42", view: "assignee" })
    const post = (length: number, chunked = false) =>
      Effect.promise(
        () =>
          new Promise<number | undefined>((resolve, reject) => {
            const call = request(
              url,
              {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  ...(!chunked && { "content-length": length }),
                },
              },
              (response) => {
                response.resume()
                resolve(response.statusCode)
              },
            )
            call.on("error", reject)
            call.write(input)
            call.end(" ".repeat(length - input.length))
          }),
      )
    expect(yield* post(128)).toBe(200)
    expect(yield* post(129)).toBe(413)
    expect(yield* post(129, true)).toBe(413)
    expect(requests).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(engine("memory")))
})

for (const backend of backends) {
  it.effect(backend + " / serves unary JSON views, positioned receipts and declared failures", () => {
    const ticket = ViewHttpApi.make(
      tickets(({ position }) => Effect.fail(Denied.make({ at: position.seq }))),
    )
    const reviews = ViewHttpApi.make(deskSurface)
    const policy: ViewRpc.Policy<never> = {
      authorize: (request) =>
        request.payload.instanceId === "42" ? Effect.void : Effect.fail(new AccessDenied()),
    }
    const api = ticket.api.addHttpApi(reviews.api)
    const routes = HttpApiBuilder.layer(api).pipe(
      Layer.provide(Layer.merge(ticket.toLayer(policy), reviews.toLayer(policy))),
    )
    const web = createServer()
    const server = NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })
    return Effect.gen(function* () {
      yield* open
      yield* desk.register()
      yield* (yield* Engine.StatechartEngine).start("Desk", "42")
      yield* Layer.build(
        HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
          Layer.provide(server),
        ),
      )
      const address = web.address()
      if (!address || typeof address === "string") throw new Error("Missing TCP address")
      const baseUrl = "http://127.0.0.1:" + address.port
      const client = yield* HttpApiClient.make(api, { baseUrl }).pipe(Effect.provide(FetchHttpClient.layer))
      const payload = { instanceId: "42", view: "assignee" }
      expect((yield* client.Ticket.read({ payload })).value).toEqual({ _tag: "None" })
      const receipt = yield* client.Ticket.send({
        payload: {
          instanceId: "42",
          event: { _tag: "Assign", assignee: "Ada" },
        },
      })
      expect(receipt).toEqual({ _tag: "Handled", position: { chart: "Ticket", instance: "42", seq: 2 } })
      expect(yield* client.Ticket.read({ payload: { ...payload, after: receipt.position } })).toEqual({
        value: { _tag: "Some", value: "Ada" },
        position: receipt.position,
      })
      expect(
        yield* Effect.flip(client.Ticket.read({ payload: { ...payload, instanceId: "other" } })),
      ).toBeInstanceOf(AccessDenied)
      expect(
        yield* Effect.flip(client.Ticket.read({ payload: { ...payload, view: "public" } })),
      ).toMatchObject({ _tag: "ViewRefused", reason: { _tag: "Denied", at: "2" } })
      const approve = { instanceId: "42", event: { _tag: "Legal/Approve", ...approval } }
      const first = yield* client.Desk.send({ payload: approve })
      expect(yield* client.Desk.send({ payload: approve })).toEqual(first)
      const response = yield* Effect.promise(() =>
        fetch(baseUrl + "/statecharts/Desk/send", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [ViewRpc.EventPrimaryKeyHeader]: ViewRpc.deriveEventPrimaryKey(
              "Editorial/Approve",
              approval.id,
            ),
          },
          body: JSON.stringify(approve),
        }),
      )
      expect(response.status).toBe(400)
      expect(yield* Effect.promise(() => response.json())).toEqual({
        _tag: "ProviderIdentityHeaderViolation",
      })
    }).pipe(Effect.scoped, Effect.provide(engine(backend)), TestClock.withLive)
  })
}
for (const backend of backends) {
  it.effect(backend + " / a status says whether the caller or the server has to act", () => {
    const ticket = ViewHttpApi.make(tickets())
    const web = createServer()
    const routes = HttpApiBuilder.layer(ticket.api).pipe(
      Layer.provide(ticket.toLayer({ authorize: () => Effect.void })),
    )
    return Effect.gen(function* () {
      yield* open
      const ended = (yield* TicketChart.client)(Statechart.id("ended"))
      yield* ended.start({ ticketId: "ended" })
      yield* ended.interrupt
      yield* Layer.build(
        HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
          Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
        ),
      )
      const address = web.address()
      if (!address || typeof address === "string") throw new Error("Missing TCP address")
      const client = yield* HttpApiClient.make(ticket.api, {
        baseUrl: "http://127.0.0.1:" + address.port,
      }).pipe(Effect.provide(FetchHttpClient.layer))
      const post = (path: string, body: object) =>
        Effect.promise(async () => {
          const response = await fetch(`http://127.0.0.1:${address.port}/statecharts/Ticket/${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          })
          const fault: { _tag?: string } = JSON.parse((await response.text()) || "{}")
          return [response.status, fault._tag]
        })
      const send = (instanceId: string, event: object) => post("send", { instanceId, event })
      const assign = { _tag: "Assign", assignee: "Sam" }
      expect({
        body: yield* post("send", {}),
        malformed: yield* send("42", { _tag: "Assign", assignee: 1 }),
        untagged: yield* send("42", {}),
        unknown: yield* send("42", { _tag: "Close" }),
        refused: yield* send("42", { _tag: "Resume" }),
        ended: yield* send("ended", assign),
        unstarted: yield* send("absent", assign),
        read: yield* post("read", { instanceId: "absent", view: "assignee" }),
        view: yield* post("read", { instanceId: "42", view: "absent" }),
      }).toEqual({
        body: [400, undefined],
        malformed: [400, "MalformedEvent"],
        untagged: [400, "MalformedEvent"],
        unknown: [400, "EventTagMustBelongToChartAlphabet"],
        refused: [409, "EventRefused"],
        ended: [409, "InstanceEnded"],
        unstarted: [404, "InstanceNotStarted"],
        read: [404, "InstanceNotStarted"],
        view: [404, "UnknownView"],
      })
      const event = { ...assign, assignee: 1 }
      expect(yield* Effect.flip(client.Ticket.send({ payload: { instanceId: "42", event } }))).toEqual(
        new Engine.MalformedEvent({
          chartName: "Ticket",
          instanceId: "42",
          address: "Assign",
          field: "assignee",
        }),
      )
      expect(
        yield* Effect.flip(client.Ticket.send({ payload: { instanceId: "ended", event: assign } })),
      ).toBeInstanceOf(Engine.InstanceEnded)
    }).pipe(Effect.scoped, Effect.provide(engine(backend)), TestClock.withLive)
  })
}
for (const backend of backends) {
  it.effect(backend + " / a saved send is never the caller's conflict", () => {
    const reviews = ViewHttpApi.make(deskSurface)
    const web = createServer()
    return Effect.gen(function* () {
      yield* desk.register()
      const driver = yield* Engine.StatechartEngine
      // The command is saved, and then its position comes back for another machine.
      const send = (...args: readonly [string, string, unknown, Engine.SendOptions?]) =>
        Effect.map(driver.send(...args), (ack) =>
          ack.outcome === "Handled" ? { ...ack, position: { ...ack.position, instance: "43" } } : ack,
        )
      const routes = HttpApiBuilder.layer(reviews.api).pipe(
        Layer.provide(reviews.toLayer({ authorize: () => Effect.void })),
        Layer.provide(
          Layer.succeed(Engine.StatechartEngine, { ...driver, send: send as Engine.Driver["send"] }),
        ),
      )
      yield* Layer.build(
        HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
          Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
        ),
      )
      const address = web.address()
      if (!address || typeof address === "string") throw new Error("Missing TCP address")
      const post = (path: string, body: object) =>
        Effect.promise(async () => {
          const response = await fetch(`http://127.0.0.1:${address.port}/statecharts/Desk/${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ instanceId: "42", ...body }),
          })
          const { _tag }: { _tag?: string } = JSON.parse(await response.text())
          return [response.status, _tag]
        })
      expect(yield* post("send", { event: { _tag: "Legal/Approve", ...approval } })).toEqual([
        500,
        "PositionMismatch",
      ])
      expect((yield* driver.snapshot("Desk", "42")).seq).toBe(2)
      const event = { _tag: "Legal/Approve", ...approval, id: "k".repeat(1_099) }
      expect(yield* post("send", { event })).toEqual([400, "KeyTooLong"])
      const after = { chart: "Desk", instance: "43", seq: 2 }
      expect(yield* post("read", { view: "count", after })).toEqual([409, "PositionMismatch"])
    }).pipe(Effect.scoped, Effect.provide(engine(backend)), TestClock.withLive)
  })
}
it.effect("publishes only the configured unary routes", () =>
  Effect.sync(() => {
    const surface = View.make(TicketChart)
    const read = ViewHttpApi.make(
      surface.withView("n", TicketChart.select(Query.of<number>(1)), {
        schema: Schema.Int,
        error: Schema.Never,
      }),
    )
    const send = ViewHttpApi.make(surface.withSend(Assign))
    expect(Object.keys(read.api.groups.Ticket.endpoints)).toEqual(["read"])
    expect(Object.keys(send.api.groups.Ticket.endpoints)).toEqual(["send"])
    expect(() => ViewHttpApi.make(surface)).toThrow("EmptyHttpApi")
  }),
)

it.effect("HTTP operators authorize reads on the routed chart and check every outbox row", () => {
  const group = ViewHttpApi.makeOps(TicketChart)
  const target = { chartName: TicketChart.name, instanceId: "42" }
  const incident: Engine.Incident = {
    target,
    incidentId: "P7",
    origin: "Engine",
    occurredAt: 100,
    seq: 7,
    ancestry: [target],
    provenance: { _tag: "ExternalAdmission", admissionId: "digest" },
    cause: [{ kind: "Die", index: 0 }],
    duties: [],
  }
  const disposition: Engine.Disposition = {
    target,
    requestId: "retry",
    incidentId: "P7",
    seq: 8,
    pending: [],
    outcome: "ReplayCommitted",
  }
  const ops = Layer.effect(
    Engine.StatechartOps,
    Effect.map(Engine.StatechartOps, (service) => ({
      ...service,
      incident: (who, id) =>
        Effect.succeed(id === "unknown" ? undefined : { ...incident, target: who, incidentId: id }),
      disposition: (who, id) =>
        id === "foreign"
          ? Effect.fail(new Engine.ChartNotRegistered({ chartName: "private" }))
          : Effect.succeed(id === "unknown" ? undefined : { ...disposition, target: who }),
    })),
  ).pipe(Layer.provide(engine("memory")))
  const seen: string[] = []
  const routes = HttpApiBuilder.layer(group.api).pipe(
    Layer.provide(
      group.toLayer({
        authorize: (r) =>
          r.operation === "listParked" || r.target.instanceId === "42"
            ? Effect.void
            : Effect.fail(new AccessDenied()),
        authorizeRow: ({ target, rowId }) => {
          seen.push(target.chartName + "/" + rowId)
          return rowId === "no" ? Effect.fail(new AccessDenied()) : Effect.void
        },
        redactIncident: (record) =>
          record.incidentId === "broken"
            ? Effect.die(new Error("private evidence"))
            : Effect.succeed({ ...record, cause: [] }),
      }),
    ),
  )
  const web = createServer()
  return Effect.gen(function* () {
    yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
      ),
    )
    const address = web.address()
    if (!address || typeof address === "string") throw new Error("Missing TCP address")
    const { StatechartOps: client } = yield* HttpApiClient.make(group.api, {
      baseUrl: "http://127.0.0.1:" + address.port,
    }).pipe(Effect.provide(FetchHttpClient.layer))
    expect(yield* client.listParked()).toEqual([])
    const read = (instanceId: string, incidentId: string) =>
      client.incident({ payload: { instanceId, incidentId } })
    const poll = (instanceId: string, requestId: string) =>
      client.disposition({ payload: { instanceId, requestId } })
    expect(yield* read("42", "P7")).toEqual({ ...incident, cause: [] })
    expect(yield* poll("42", "retry")).toEqual(disposition)
    expect(yield* read("42", "unknown")).toBeUndefined()
    expect(yield* poll("42", "unknown")).toBeUndefined()
    for (const [operation, key] of [
      ["incident", "incidentId"],
      ["disposition", "requestId"],
    ] as const) {
      const reply = yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${address.port}/statecharts/Ticket/ops/${operation}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ instanceId: "42", [key]: "unknown" }),
        }),
      )
      expect(reply.status).toBe(200)
      expect(yield* Effect.promise(() => reply.json())).toBeNull()
    }
    expect(yield* Effect.flip(read("42", "broken"))).toEqual(new AccessDenied())
    expect(yield* Effect.flip(poll("42", "foreign"))).toEqual(new AccessDenied())
    expect(yield* Effect.flip(poll("42", "mismatched"))).toEqual(new AccessDenied())
    expect(yield* Effect.flip(read("other", "P7"))).toBeInstanceOf(AccessDenied)
    expect(yield* Effect.flip(poll("other", "retry"))).toBeInstanceOf(AccessDenied)
    const run = (instanceId: string) =>
      client.redriveOutbox({ payload: { instanceId, rowIds: ["yes", "no"] } })
    expect(yield* Effect.flip(run("other"))).toBeInstanceOf(AccessDenied)
    expect(seen).toEqual([])
    expect(yield* Effect.flip(run("42"))).toBeInstanceOf(AccessDenied)
    expect(seen).toEqual(["Ticket/yes", "Ticket/no"])
    yield* client.redriveOutbox({ payload: { instanceId: "42" } })
  }).pipe(Effect.scoped, Effect.provide(ops), TestClock.withLive)
})
