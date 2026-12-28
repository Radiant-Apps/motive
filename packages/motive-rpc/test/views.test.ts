import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Query, Statechart, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { ViewRpc } from "@radiantops/motive-rpc"
import { Resume, TicketChart } from "../../motive/fixtures/Ticket.js"
import { approval, Denied, desk, deskRpc, open, tickets } from "./fixtures.js"
import { backends, connect, engine, protocols } from "./transport.js"

for (const backend of backends)
  for (const protocol of protocols) {
    const suite = backend + " / " + protocol + " / "
    const ticketRpc = ViewRpc.make(tickets())
    const group = ticketRpc.group.merge(deskRpc.group)
    const handlers = Layer.merge(ticketRpc.toLayer(ViewRpc.allowAll), deskRpc.toLayer(ViewRpc.allowAll))

    it.effect(
      suite + "multiplexes two live charts, suppresses equal values and confirms unchanged writes",
      () =>
        Effect.gen(function* () {
          yield* open
          yield* desk.register()
          yield* (yield* Engine.StatechartEngine).start(desk.name, "42")
          const { rpc, upgrades } = yield* connect(protocol, group)
          const ticket = ticketRpc.client(rpc, "42")
          const viewer = ticketRpc.client(rpc, "42")
          const reviews = deskRpc.client(rpc, "42")
          const listening = yield* Deferred.make<void>()
          const assigned = yield* Deferred.make<void>()
          const counting = yield* Deferred.make<void>()
          const names = yield* ticket.observe("assignee", { positioned: true }).pipe(
            Stream.tap(({ position }) =>
              Deferred.succeed(position.seq === 1 ? listening : assigned, undefined),
            ),
            Stream.take(3),
            Stream.runCollect,
            Effect.forkScoped,
          )
          const counts = yield* reviews.observe("count").pipe(
            Stream.tap(() => Deferred.succeed(counting, undefined)),
            Stream.take(2),
            Stream.runCollect,
            Effect.forkScoped,
          )
          yield* Deferred.await(listening)
          yield* Deferred.await(counting)
          expect(yield* ticket.read("assignee")).toEqual(Option.none())
          const forged = {
            instanceId: "42",
            view: "public",
            chartName: "Desk",
            selection: { field: "ticketId" },
          }
          expect(yield* rpc["Statechart/Ticket/read"](forged)).toEqual({
            position: { chart: "Ticket", instance: "42", seq: 1 },
            value: { _tag: "Some", value: "visible" },
          })
          expect(yield* Effect.flip(ticket.send.Resolve({ summary: "too soon" }))).toMatchObject({
            _tag: "EventRefused",
          })
          const unstarted = ticketRpc.client(rpc, "unborn")
          expect(yield* Effect.flip(unstarted.send.Resume())).toMatchObject({ _tag: "InstanceNotStarted" })
          const receipt = yield* ticket.send.Assign({ assignee: "Sam" })
          expect(receipt).toEqual({
            _tag: "Handled",
            position: { chart: "Ticket", instance: "42", seq: 2 },
          })
          yield* Deferred.await(assigned)
          const same = yield* ticket.send.Assign({ assignee: "Sam" })
          expect(yield* viewer.read("assignee", { after: same.position, positioned: true })).toEqual({
            value: Option.some("Sam"),
            position: { ...receipt.position, seq: 3 },
          })
          yield* reviews.send.Legal.Approve(approval)
          yield* ticket.send.Assign({ assignee: "Lee" })
          expect(
            (yield* Fiber.join(names)).map(({ position, value }) => [
              position.seq,
              Option.getOrNull(value),
            ]),
          ).toEqual([
            [1, null],
            [2, "Sam"],
            [4, "Lee"],
          ])
          expect(yield* Fiber.join(counts)).toEqual([Option.some(0), Option.some(1)])
          if (protocol === "websocket") expect(upgrades()).toBe(1)
          const raw = yield* rpc["Statechart/Ticket/send"]({
            instanceId: "42",
            event: { _tag: "Resume" },
          }).pipe(Effect.flip)
          expect(raw).toBeInstanceOf(View.EventRefused)
          expect(raw).toEqual(
            new View.EventRefused({ chartName: "Ticket", instanceId: "42", address: "Resume" }),
          )
          const ended = (yield* TicketChart.client)(Statechart.id("ended"))
          yield* ended.start({ ticketId: "ended" })
          yield* ended.interrupt
          // A View fails with the same errors on both sides of the wire.
          for (const id of ["42", "ended", "unborn"]) {
            const local = yield* View.client(View.make(TicketChart).withSend(Resume), id)
            const failure = yield* Effect.flip(local.send.Resume())
            expect(yield* Effect.flip(ticketRpc.client(rpc, id).send.Resume())).toEqual(failure)
          }
          const handled = yield* rpc["Statechart/Ticket/send"]({
            instanceId: "42",
            event: { _tag: "Pause", reason: "private note" },
          })
          expect(Object.keys(handled).sort(), "send disclosed more than the position").toEqual([
            "_tag",
            "position",
          ])
          expect(handled).toEqual({ _tag: "Handled", position: { ...receipt.position, seq: 5 } })
          expect(JSON.stringify(handled)).not.toContain("private")
          const key = { [ViewRpc.EventPrimaryKeyHeader]: ViewRpc.deriveEventPrimaryKey("Resume", "fake") }
          const resume = { instanceId: "42", event: { _tag: "Resume" } }
          expect(
            yield* Effect.flip(rpc["Statechart/Ticket/send"](resume, { headers: key })),
          ).toBeInstanceOf(ViewRpc.ProviderIdentityHeaderViolation)
          expect(
            yield* Effect.flip(rpc["Statechart/Ticket/send"]({ ...resume, messageId: "fake" })),
          ).toBeInstanceOf(ViewRpc.ProviderIdentityHeaderViolation)
        }).pipe(
          Effect.scoped,
          Effect.provide(handlers.pipe(Layer.provideMerge(engine(backend)))),
          TestClock.withLive,
        ),
    )

    it.effect(suite + "authorizes equal frames before suppression and closes on revocation", () => {
      const calls: number[] = []
      const endpoint = ViewRpc.make(
        tickets(({ position }) =>
          Effect.suspend(() => {
            calls.push(position.seq)
            return position.seq === 1 ? Effect.void : Effect.fail(Denied.make({ at: position.seq }))
          }),
        ),
      )
      return Effect.gen(function* () {
        yield* open
        const { rpc } = yield* connect(protocol, endpoint.group)
        const ticket = endpoint.client(rpc, "42")
        const first = yield* Deferred.make<void>()
        const values: unknown[] = []
        const stream = yield* ticket.observe("public").pipe(
          Stream.runForEach((value) => {
            values.push(value)
            return Deferred.succeed(first, undefined)
          }),
          Effect.flip,
          Effect.forkScoped,
        )
        yield* Deferred.await(first)
        yield* ticket.send.Assign({ assignee: "withheld" })
        expect(yield* Fiber.join(stream)).toEqual({ _tag: "Denied", at: 2 })
        expect(values).toEqual([Option.some("visible")])
        expect(yield* Effect.flip(ticket.read("public"))).toEqual({ _tag: "Denied", at: 2 })
        const fault = yield* Effect.flip(
          rpc["Statechart/Ticket/read"]({ instanceId: "42", view: "public" }),
        )
        expect(fault).toMatchObject({ _tag: "ViewRefused", reason: { _tag: "Denied", at: "2" } })
        expect(JSON.stringify(fault)).not.toContain("withheld")
        expect(calls).toEqual([1, 2, 2, 2])
      }).pipe(
        Effect.scoped,
        Effect.provide(endpoint.toLayer(ViewRpc.allowAll).pipe(Layer.provideMerge(engine(backend)))),
        TestClock.withLive,
      )
    })

    it.effect(suite + "binds replay and identity headers to the full qualified event address", () => {
      const floors: (number | undefined)[] = []
      return Effect.gen(function* () {
        yield* desk.register()
        yield* (yield* Engine.StatechartEngine).start(desk.name, "42")
        const { rpc } = yield* connect(protocol, deskRpc.group)
        const reviews = deskRpc.client(rpc, "42")
        const lazy = reviews.observe("count")
        const first = yield* reviews.send.Legal.Approve(approval)
        const second = yield* reviews.send.Editorial.Approve(approval)
        expect(second.position.seq).toBe(first.position.seq + 1)
        const local = (yield* desk.client)(Statechart.id("42"))
        expect(yield* local.send.Editorial.Approve(approval)).toMatchObject(second)
        expect(yield* reviews.send.Legal.Approve(approval)).toEqual(first)
        expect(yield* Effect.flip(reviews.send.Legal.Approve({ ...approval, round: 2 }))).toMatchObject({
          _tag: "Conflict",
          address: "Legal/Approve",
          key: approval.id,
        })
        expect(yield* reviews.read("count", { after: first.position, positioned: true })).toEqual({
          value: Option.some(11),
          position: second.position,
        })
        yield* Stream.runHead(lazy)
        expect(floors, "a replay lowered the observed write floor").toEqual([
          second.position.seq,
          second.position.seq,
        ])
        const raw = rpc["Statechart/Desk/send"]
        const event = { _tag: "Legal/Approve", ...approval }
        const matched = {
          [ViewRpc.EventPrimaryKeyHeader]: ViewRpc.deriveEventPrimaryKey("Legal/Approve", approval.id),
        }
        expect(matched[ViewRpc.EventPrimaryKeyHeader], "distinct event addresses shared a header").not.toBe(
          ViewRpc.deriveEventPrimaryKey("Editorial/Approve", approval.id),
        )
        expect(yield* raw({ instanceId: "42", event }, { headers: matched })).toEqual(first)
        expect(
          yield* Effect.flip(
            raw({ instanceId: "42", event: { ...event, _tag: "Editorial/Approve" } }, { headers: matched }),
          ),
        ).toBeInstanceOf(ViewRpc.ProviderIdentityHeaderViolation)
        expect(yield* Effect.flip(raw({ instanceId: "42", event, messageId: "forged" }))).toBeInstanceOf(
          ViewRpc.ProviderIdentityHeaderViolation,
        )
        expect(yield* Effect.flip(raw({ instanceId: "42", event: { _tag: "Private" } }))).toBeInstanceOf(
          Engine.EventTagMustBelongToChartAlphabet,
        )
        expect(
          yield* Effect.flip(raw({ instanceId: "42", event: { _tag: "Legal/Approve" } })),
        ).toBeInstanceOf(Engine.MalformedEvent)
        expect(yield* reviews.read("count")).toEqual(Option.some(11))
      }).pipe(
        Effect.scoped,
        Effect.provide(
          deskRpc
            .toLayer({
              authorize: (request) =>
                Effect.sync(() => {
                  if (request.operation !== "send") floors.push(request.payload.after?.seq)
                }),
            })
            .pipe(Layer.provideMerge(engine(backend))),
        ),
        TestClock.withLive,
      )
    })

    it.effect(suite + "an expired receipt cannot become a fresh send", () =>
      Effect.gen(function* () {
        yield* desk.register()
        yield* (yield* Engine.StatechartEngine).start(desk.name, "42")
        const { rpc } = yield* connect(protocol, deskRpc.group)
        const reviews = deskRpc.client(rpc, "42")
        yield* reviews.send.Legal.Approve(approval)
        expect(yield* Effect.flip(reviews.send.Legal.Approve(approval))).toMatchObject({
          _tag: "ReceiptExpired",
          address: "Legal/Approve",
          key: approval.id,
        })
        expect(yield* reviews.read("count")).toEqual(Option.some(1))
      }).pipe(
        Effect.scoped,
        Effect.provide(deskRpc.toLayer(ViewRpc.allowAll).pipe(Layer.provideMerge(engine(backend, true)))),
        TestClock.withLive,
      ),
    )

    it.effect(suite + "refuses invalid and terminal-below-floor reads and observations", () =>
      Effect.gen(function* () {
        const local = yield* open
        const { rpc } = yield* connect(protocol, ticketRpc.group)
        const ticket = ticketRpc.client(rpc, "42")
        const first = yield* ticket.send.Assign({ assignee: "Sam" })
        const end = yield* ticket.send.Resolve({ summary: "done" })
        expect(
          yield* Stream.runCollect(ticket.observe("assignee", { after: end.position, positioned: true })),
        ).toEqual([{ value: Option.none(), position: end.position }])
        for (const seq of [0, -1, 1.5, NaN, Infinity, end.position.seq + 1]) {
          const after = { ...first.position, seq }
          expect(yield* Effect.flip(ticket.read("assignee", { after }))).toBeInstanceOf(
            Engine.PositionMismatch,
          )
          expect(yield* Effect.flip(Stream.runHead(ticket.observe("assignee", { after })))).toBeInstanceOf(
            Engine.PositionMismatch,
          )
        }
        for (const after of [
          { ...first.position, instance: "other" },
          { ...first.position, chart: "Desk" },
        ]) {
          const read = { instanceId: local.id, view: "assignee", after }
          expect(yield* Effect.flip(rpc["Statechart/Ticket/read"](read))).toBeInstanceOf(
            Engine.PositionMismatch,
          )
          expect(yield* Effect.flip(Stream.runHead(rpc["Statechart/Ticket/observe"](read)))).toBeInstanceOf(
            Engine.PositionMismatch,
          )
        }
        expect(
          yield* Effect.flip(rpc["Statechart/Ticket/read"]({ instanceId: "42", view: "toString" })),
        ).toBeInstanceOf(Engine.UnknownView)
      }).pipe(
        Effect.scoped,
        Effect.provide(ticketRpc.toLayer(ViewRpc.allowAll).pipe(Layer.provideMerge(engine(backend)))),
        TestClock.withLive,
      ),
    )
  }

it.effect("empty, send-only and read-only groups expose only the selected operations", () =>
  Effect.sync(() => {
    const empty = View.make(TicketChart)
    expect([...ViewRpc.make(empty).group.requests.keys()]).toEqual([])
    expect([...ViewRpc.make(empty.withSend(TicketChart.accepts)).group.requests.keys()]).toEqual([
      "Statechart/Ticket/send",
    ])
    const reader = empty.withView("empty", TicketChart.select(Query.of<null>(null)), {
      schema: Schema.Null,
      error: Schema.Never,
    })
    expect([...ViewRpc.make(reader).group.requests.keys()]).toEqual([
      "Statechart/Ticket/read",
      "Statechart/Ticket/observe",
    ])
    expect(() => ViewRpc.make({ ...reader })).toThrow("InvalidView")
  }),
)
