import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Schema, Stream } from "effect"
import { Query, Statechart, StatechartEngine as Engine, View } from "@radiantops/motive"
import { ChartUI, fromClient, fromView } from "@radiantops/motive-ui-effect"
import { layer, Play, play, TestHost } from "@radiantops/motive-ui-effect/testing"
import { HttpClientError } from "effect/http"
import { AsyncResult, AtomRegistry } from "effect/reactivity"
import { RpcClientError } from "effect/rpc"
import { Socket } from "effect/socket"
import { TestClock } from "effect/testing"
import { Component, Query as UiQuery } from "effect/ui"
import { Html, HtmlServer } from "effect/ui/html"
import { WorkerError } from "effect/workers"
import { Assign, Assigned, TicketChart, ticketId } from "../../motive/fixtures/Ticket.js"

const Live = Engine.layerMemory.pipe(Layer.provideMerge(layer))
const Denied = Schema.TaggedStruct("Denied", {})
const setup = Effect.gen(function* () {
  yield* TicketChart.register()
  const ticket = (yield* TicketChart.client)(Statechart.id("42"))
  yield* ticket.start({ ticketId: "private ticket" })
  let authorized = true
  const surface = View.make(TicketChart)
    .withView("label", TicketChart.select(ticketId), {
      schema: Schema.String,
      error: Denied,
      authorize: () => (authorized ? Effect.void : Effect.fail(Denied.make({}))),
    })
    .withView("other", TicketChart.select(Query.of<number>(1)), { schema: Schema.Int, error: Schema.Never })
    .withSend(Assign)
  const opens: (number | undefined)[] = []
  const frames: number[] = []
  const releases: number[] = []
  const engine = yield* Engine.StatechartEngine
  const driver: Engine.StatechartEngine["Service"] = {
    ...engine,
    observeView: (source, id, name, options) =>
      Stream.suspend(() => {
        opens.push(options?.after?.seq)
        return engine.observeView(source, id, name, options).pipe(
          Stream.tap(({ position }) =>
            Effect.sync(() => {
              frames.push(position.seq)
            }),
          ),
          Stream.ensuring(
            Effect.sync(() => {
              releases.push(opens.length)
            }),
          ),
        )
      }),
  }
  const session = {}
  const connect = () => fromView(surface, View.bind(surface, driver, "42"), "label", { session })
  const panel = (label: ReturnType<typeof connect>) =>
    ChartUI.view({
      name: "Remote",
      chart: label,
      queries: { label },
      view: (h, send) =>
        h.div.children(
          ChartUI.render(h.queries.label, {
            initial: () => "Loading",
            failure: () => "Revoked",
            absent: () => "Absent",
            present: (id) => id.toUpperCase(),
          }),
          h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign"),
        ),
    })
  return {
    connect,
    opens,
    frames,
    releases,
    panel,
    ticket,
    surface,
    session,
    driver,
    revoke: () => {
      authorized = false
    },
  }
})

it.effect(
  "confirms an unchanged View, resumes a new handle at the highest position and hides revoked data",
  () =>
    Effect.gen(function* () {
      const { connect, opens, frames, releases, panel, ticket, revoke } = yield* setup
      const label = connect()
      expect(label.restore).toBe(false)
      expect(label.dropPrevious).toBe(true)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(panel(label), {})
          yield* TestHost.settle
          expect(ui.root.text()).toContain("PRIVATE TICKET")
          const receipt = yield* label.send.Assign({ assignee: "Ada" })
          const confirmed = yield* label.readAfter(receipt.position)
          expect(confirmed).toEqual({ position: receipt.position, value: Option.some("private ticket") })
          expect(confirmed.position.seq).toBe(2)
          yield* TestHost.settle
          expect(frames).toEqual([1])
        }),
      )
      expect(releases).toHaveLength(1)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(panel(connect()), {})
          yield* TestHost.settle
          expect(opens).toEqual([undefined, 2])
          expect(ui.root.text()).toContain("PRIVATE TICKET")
          revoke()
          yield* ui.click("Assign")
          yield* TestHost.settle
          expect(ui.root.text()).toContain("Revoked")
          expect(ui.root.text()).not.toContain("PRIVATE TICKET")
          expect((yield* ticket.snapshot).seq).toBe(3)
          expect(
            Exit.isFailure(
              yield* Effect.exit(label.readAfter({ chart: "Ticket", instance: "42", seq: 2 })),
            ),
          ).toBe(true)
          expect(ui.root.pending()).toEqual([])
        }),
      )
      expect(releases).toHaveLength(2)
    }).pipe(Effect.provide(Live)),
)

it.effect("delivers a delayed change even when a later equal write and read confirm first", () =>
  Effect.gen(function* () {
    const { driver, ticket, opens, frames } = yield* setup
    const label = TicketChart.select(
      Query.gen(function* () {
        const assigned = yield* Query.option(Assigned)
        return Option.isSome(assigned) ? assigned.value.assignee : "A"
      }),
    )
    const surface = View.make(TicketChart)
      .withView("label", label, { schema: Schema.String, error: Schema.Never })
      .withSend(Assign)
    const session = {}
    const release = yield* Deferred.make<void>()
    const delayed: Engine.StatechartEngine["Service"] = {
      ...driver,
      observeView: (source, id, name, options) =>
        driver
          .observeView(source, id, name, options)
          .pipe(Stream.tap((frame) => (frame.position.seq === 2 ? Deferred.await(release) : Effect.void))),
    }
    const connect = () => fromView(surface, View.bind(surface, delayed, "42"), "label", { session })
    const watch = (source: ReturnType<typeof connect>) =>
      play(
        ChartUI.view({
          name: "Delayed",
          chart: source,
          queries: { label: source },
          view: (h) =>
            h.p.children(
              ChartUI.render(h.queries.label, {
                initial: () => "Loading",
                failure: () => "Error",
                absent: () => "Absent",
                present: (text) => text,
              }),
            ),
        }),
        {},
      )
    yield* Effect.scoped(
      Effect.gen(function* () {
        const remote = connect()
        const ui = yield* watch(remote)
        yield* TestHost.settle
        expect(ui.root.text()).toBe("A")
        yield* ticket.send.Assign({ assignee: "B" })
        yield* TestHost.settle
        expect(frames).toEqual([1, 2])
        const receipt = yield* remote.send.Assign({ assignee: "B" })
        expect(receipt.position.seq).toBe(3)
        expect(yield* remote.readAfter(receipt.position)).toEqual({
          position: receipt.position,
          value: Option.some("B"),
        })
        expect(ui.root.text()).toBe("A")
        yield* Deferred.succeed(release, undefined)
        yield* TestHost.settle
        expect(frames).toEqual([1, 2])
        expect(ui.root.text()).toBe("B")
      }),
    )
    const resumed = yield* watch(connect())
    yield* TestHost.settle
    expect(opens).toEqual([undefined, 3])
    expect(resumed.root.text()).toBe("B")
  }).pipe(Effect.provide(Live)),
)

type Setup = Effect.Success<typeof setup>

const position = (seq: number) => ({ chart: "Ticket", instance: "42", seq })
const words = (
  result: Parameters<typeof ChartUI.render<string, unknown, string, string, string, string>>[0],
) =>
  ChartUI.render(result, {
    initial: () => "Loading",
    failure: () => "Unavailable",
    absent: (waiting) => (waiting ? "Absent (reconnecting)" : "Absent"),
    present: (text, waiting) => (waiting ? text + " (reconnecting)" : text),
  })
const socket = (reason: RpcClientError.RpcClientError["reason"]) =>
  new RpcClientError.RpcClientError({ reason })
const storage = (operation: string) =>
  new Engine.StorageError({
    chartName: "Ticket",
    instanceId: "42",
    operation,
    phase: "Read",
    evidence: [],
  })
const gone = new Engine.RuntimeStopped({ chartName: "Ticket", instanceId: "42" })

it("says that an absent value may be out of date too", () => {
  const absent = { position: position(1), value: Option.none<string>() }
  expect(words(AsyncResult.success(absent))).toBe("Absent")
  expect(words(AsyncResult.success(absent, { waiting: true }))).toBe("Absent (reconnecting)")
})

it.effect("keeps the last value while a dropped stream reconnects, then shows the newer one", () =>
  Effect.gen(function* () {
    const { driver, ticket, surface, opens } = yield* setup
    const drop = yield* Queue.unbounded<Engine.ViewError>()
    let down = false
    const flaky: Engine.StatechartEngine["Service"] = {
      ...driver,
      observeView: (...args) =>
        Stream.suspend(() =>
          down
            ? Stream.fail(gone)
            : Stream.merge(driver.observeView(...args), Stream.fromEffect(Effect.flip(Queue.take(drop)))),
        ),
    }
    const label = TicketChart.select(
      Query.gen(function* () {
        const assigned = yield* Query.option(Assigned)
        return Option.isSome(assigned) ? assigned.value.assignee : "Nobody"
      }),
    )
    const owners = View.make(TicketChart).withView("owner", label, { schema: Schema.String, error: Denied })
    expect(surface.chart).toBe(owners.chart)
    const owner = fromView(owners, View.bind(owners, flaky, "42"), "owner")
    const ui = yield* play(
      ChartUI.view({
        name: "Owner",
        chart: owner,
        queries: { owner },
        view: (h) => h.p.children(words(h.queries.owner)),
      }),
      {},
    )
    yield* TestHost.settle
    expect(ui.root.text()).toBe("Nobody")
    down = true
    yield* Queue.offer(drop, gone)
    yield* TestHost.settle
    expect(ui.root.text()).toBe("Nobody (reconnecting)")
    yield* ticket.send.Assign({ assignee: "Sam" })
    yield* TestClock.adjust("600 millis")
    yield* TestHost.settle
    expect(ui.root.text()).toBe("Nobody (reconnecting)")
    down = false
    yield* TestClock.adjust("5 seconds")
    yield* TestHost.settle
    expect(ui.root.text()).toBe("Sam")
    // The new stream resumes from the last delivered position.
    expect(opens).toEqual([undefined, 1])
  }).pipe(Effect.provide(Live)),
)

it.effect("hides the value at once for every failure that is not a lost connection", () =>
  Effect.gen(function* () {
    const { driver, surface } = yield* setup
    const refused = (code: number) => socket(new Socket.SocketCloseError({ code }))
    const drops = {
      kept: [
        gone,
        storage("SQL/ConnectionError"),
        socket(new WorkerError.WorkerReceiveError({ message: "Crashed" })),
        refused(1006),
        socket(new Socket.SocketReadError({ cause: "reset" })),
        socket(new HttpClientError.HttpClientErrorSchema({ kind: "TransportError" })),
      ],
      hidden: [
        Denied.make({}),
        refused(1008),
        refused(4401),
        storage("SQL/SqlSyntaxError"),
        storage("snapshot"),
        socket(new WorkerError.WorkerUnknownError({ message: "Unknown" })),
        socket(new RpcClientError.RpcClientDefect({ message: "Malformed", cause: "bytes" })),
        socket(new HttpClientError.HttpClientErrorSchema({ kind: "StatusCodeError" })),
        new Engine.GenerationProtocolFailure({ reason: "Other version" }),
      ],
    }
    for (const [outcome, errors] of Object.entries(drops))
      for (const error of errors) {
        let opens = 0
        const handle = View.bind(surface, driver, "42")
        const first = { position: position(1), value: Option.some("private ticket") }
        const label = fromView(
          surface,
          {
            ...handle,
            observe: () =>
              Stream.suspend(() =>
                ++opens === 1 ? Stream.concat(Stream.make(first), Stream.fail(error)) : Stream.never,
              ),
          } as unknown as typeof handle,
          "label",
          { fault: RpcClientError.RpcClientError as unknown as Schema.Never },
        )
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ui = yield* play(
              ChartUI.view({
                name: "Label",
                chart: label,
                queries: { label },
                view: (h) => h.p.children(words(h.queries.label)),
              }),
              {},
            )
            yield* TestHost.settle
            expect(ui.root.text()).toBe(
              outcome === "kept" ? "private ticket (reconnecting)" : "Unavailable",
            )
            // The second connection never answers, which does not extend the limit.
            yield* TestClock.adjust("29 seconds")
            yield* TestHost.settle
            expect(opens).toBe(outcome === "kept" ? 2 : 1)
            expect(ui.root.text()).toBe(
              outcome === "kept" ? "private ticket (reconnecting)" : "Unavailable",
            )
            yield* TestClock.adjust("1 second")
            yield* TestHost.settle
            expect(ui.root.text()).toBe("Unavailable")
          }),
        )
      }
  }).pipe(Effect.provide(Live)),
)

it.effect("starts the half minute again only when a value is delivered", () =>
  Effect.gen(function* () {
    const { driver, surface } = yield* setup
    const drop = yield* Queue.unbounded<void>()
    let down = false
    const flaky: Engine.StatechartEngine["Service"] = {
      ...driver,
      observeView: (...args) =>
        Stream.suspend(() =>
          down
            ? Stream.fail(gone)
            : Stream.merge(
                driver.observeView(...args),
                Stream.fromEffect(Effect.andThen(Queue.take(drop), Effect.fail(gone))),
              ),
        ),
    }
    const label = fromView(surface, View.bind(surface, flaky, "42"), "label")
    const ui = yield* play(
      ChartUI.view({
        name: "Flaky",
        chart: label,
        queries: { label },
        view: (h) => h.p.children(words(h.queries.label)),
      }),
      {},
    )
    const after = Effect.fnUntraced(function* (seconds: number, text: string) {
      yield* TestClock.adjust(seconds * 1000)
      yield* TestHost.settle
      expect(ui.root.text()).toBe(text)
    })
    const lose = Effect.suspend(() => {
      down = true
      return Queue.offer(drop, undefined)
    })
    yield* lose
    yield* after(20, "private ticket (reconnecting)")
    down = false
    yield* after(6, "private ticket")
    yield* lose
    yield* after(20, "private ticket (reconnecting)")
    yield* after(9, "private ticket (reconnecting)")
    yield* after(1, "Unavailable")
    down = false
    yield* after(6, "private ticket")
  }).pipe(Effect.provide(Live)),
)

it.effect("keeps the original deadline when a send refreshes a disconnected query", () =>
  Effect.gen(function* () {
    const { driver, surface } = yield* setup
    let opens = 0
    const flaky: Engine.StatechartEngine["Service"] = {
      ...driver,
      observeView: (...args) =>
        Stream.suspend(() =>
          ++opens === 1
            ? driver.observeView(...args).pipe(Stream.take(1), Stream.concat(Stream.fail(gone)))
            : Stream.never,
        ),
    }
    const label = fromView(surface, View.bind(surface, flaky, "42"), "label")
    const ui = yield* play(
      ChartUI.view({
        name: "Refresh",
        chart: label,
        queries: { label },
        onResult: () => label.query.invalidate({}),
        view: (h, send) =>
          h.button.on("click", send.Assign({ assignee: "Ada" })).children(words(h.queries.label)),
      }),
      {},
    )
    yield* TestClock.adjust("20 seconds")
    yield* TestHost.settle
    expect(opens).toBe(2)
    yield* ui.click("private ticket (reconnecting)")
    yield* TestHost.settle
    expect(opens).toBe(3)
    yield* TestClock.adjust("9 seconds")
    yield* TestHost.settle
    expect(ui.root.text()).toBe("private ticket (reconnecting)")
    yield* TestClock.adjust("1 second")
    yield* TestHost.settle
    expect(ui.root.text()).toBe("Unavailable")
  }).pipe(Effect.provide(Layer.merge(Live, UiQuery.layer()))),
)

const reader = ({ surface, session }: Setup, driver: Engine.StatechartEngine["Service"], id: string) =>
  fromView(surface, View.bind(surface, driver, id), "label", { session })
type Reader = ReturnType<typeof reader>
/** One page with its own query cache, which the test can refresh. */
const page = Effect.fnUntraced(function* (...labels: readonly Reader[]) {
  const cache = yield* Layer.build(UiQuery.layer())
  const panes = labels.map((label, i) =>
    ChartUI.view({
      name: "Pane" + i,
      chart: label,
      queries: { label },
      view: (h) => h.p.children(words(h.queries.label)),
    }),
  )
  const Page = Html.component({ name: "Page", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: () => null,
    view: (h) => h.main(...panes.map((Pane, i) => Pane(h, { key: String(i), props: {} }))),
  })
  const ui = yield* Play.make(Component.provide(Page, Layer.succeedContext(cache)), {})
  const refresh = (label: Reader) => label.query.invalidate({}).pipe(Effect.provideContext(cache))
  return { ui, refresh }
})

it.effect("recovers when the refresh of a healthy read sees temporary unavailability", () =>
  Effect.gen(function* () {
    const context = yield* setup
    let opens = 0
    let up = true
    const flaky: Engine.StatechartEngine["Service"] = {
      ...context.driver,
      observeView: (...args) =>
        Stream.suspend(() => {
          opens++
          return up ? context.driver.observeView(...args) : Stream.fail(gone)
        }),
    }
    const label = reader(context, flaky, "42")
    const { ui, refresh } = yield* page(label)
    yield* TestHost.settle
    expect(ui.root.text()).toBe("private ticket")
    up = false
    yield* refresh(label)
    yield* TestHost.settle
    expect(opens).toBe(2)
    expect(ui.root.text()).toBe("private ticket (reconnecting)")
    up = true
    yield* TestClock.adjust("1 second")
    yield* TestHost.settle
    expect(opens).toBe(3)
    expect(ui.root.text()).toBe("private ticket")
  }).pipe(Effect.provide(Live)),
)

it.effect("keeps one deadline for every reader, however often they refresh", () =>
  Effect.gen(function* () {
    const context = yield* setup
    const { driver } = context
    const other = (yield* TicketChart.client)(Statechart.id("43"))
    yield* other.start({ ticketId: "another ticket" })
    let server: "up" | "drops" | "down" | "silent" = "drops"
    let opens = 0
    const flaky: Engine.StatechartEngine["Service"] = {
      ...driver,
      observeView: (source, id, ...args) =>
        Stream.suspend(() => {
          const live = driver.observeView(source, id, ...args)
          if (id === "43") return live
          opens++
          if (server === "drops") return Stream.concat(Stream.take(live, 1), Stream.fail(gone))
          return server === "up" ? live : server === "down" ? Stream.fail(gone) : Stream.never
        }),
    }
    // Two bindings of one read, as after a change of handle, and another machine.
    const first = reader(context, flaky, "42")
    const second = reader(context, flaky, "42")
    const elsewhere = reader(context, flaky, "43")
    const { ui, refresh } = yield* page(first, second, elsewhere)
    const after = Effect.fnUntraced(function* (seconds: number, text: string) {
      yield* TestClock.adjust(seconds * 1000)
      yield* TestHost.settle
      expect(ui.root.text()).toBe(text + text + "another ticket")
    })
    yield* after(0, "private ticket (reconnecting)")
    expect(opens).toBe(1)
    server = "down"
    for (const refreshed of [first, second, elsewhere, first]) {
      const before = opens
      yield* refresh(refreshed)
      yield* TestHost.settle
      expect(opens).toBe(refreshed === elsewhere ? before : before + 1)
      yield* after(7, "private ticket (reconnecting)")
    }
    server = "silent"
    yield* refresh(second)
    yield* after(1, "private ticket (reconnecting)")
    yield* after(1, "Unavailable")
    // Refreshing a hidden value does not show it, or end the retries.
    server = "down"
    yield* refresh(first)
    yield* after(0, "Unavailable")
    yield* after(40, "Unavailable")
    server = "up"
    yield* after(6, "private ticket")
    // The outage is over, and a refresh does not bring it back.
    server = "silent"
    yield* refresh(first)
    yield* after(40, "private ticket (reconnecting)")
    server = "up"
    yield* refresh(first)
    yield* after(0, "private ticket")
  }).pipe(Effect.provide(Live)),
)

it.effect("does not take an outage from another page that was sent the same frame", () =>
  Effect.gen(function* () {
    const { driver, surface, session } = yield* setup
    const id: string = "42"
    const frame = { position: position(1), value: Option.some("private ticket") }
    const mount = (rest: Stream.Stream<never, Engine.RuntimeStopped>) => {
      const sent = Stream.make(frame)
      const streams = [Stream.concat(sent, rest), Stream.never, sent]
      const observe = () => Stream.suspend(() => streams.shift() ?? Stream.never)
      const handle = View.bind(surface, driver, id)
      const label = fromView(surface, { ...handle, observe } as unknown as typeof handle, "label", {
        session,
      })
      return Effect.map(page(label), ({ ui, refresh }) => ({ ui, refresh: refresh(label) }))
    }
    const lost = yield* mount(Stream.fail(gone))
    const well = yield* mount(Stream.never)
    yield* TestHost.settle
    yield* well.refresh
    yield* TestClock.adjust("30 seconds")
    yield* TestHost.settle
    expect(lost.ui.root.text()).toBe("Unavailable")
    expect(well.ui.root.text()).toBe("private ticket (reconnecting)")
    yield* well.refresh
    yield* TestHost.settle
    expect(well.ui.root.text()).toBe("private ticket")
  }).pipe(Effect.provide(Live)),
)

it.effect("judges a reopened stream that ends by what it delivered", () =>
  Effect.gen(function* () {
    const { driver, surface } = yield* setup
    const at = (seq: number, text?: string) => ({
      position: position(seq),
      value: Option.fromUndefinedOr(text),
    })
    const lost = Stream.fail(gone)
    const reopened = [
      { next: [Stream.empty], shows: "Unavailable" },
      // An older frame, from a server that is behind, confirms nothing.
      { next: [Stream.make(at(1, "older"))], shows: "Unavailable" },
      { next: [Stream.make(at(2, "private ticket"))], shows: "private ticket" },
      { next: [Stream.make(at(3))], shows: "Absent" },
      // The next connection drops as well, before or after it delivers.
      { next: [lost, Stream.empty], shows: "Unavailable" },
      { next: [Stream.concat(Stream.make(at(3, "newer")), lost)], shows: "newer (reconnecting)" },
      { next: [Stream.concat(Stream.make(at(3, "newer")), lost), Stream.empty], shows: "Unavailable" },
      { next: [Stream.concat(Stream.make(at(3)), lost), Stream.make(at(3))], shows: "Absent" },
    ]
    for (const { next, shows } of reopened) {
      const streams = [Stream.concat(Stream.make(at(2, "private ticket")), lost), ...next]
      let opens = 0
      const handle = View.bind(surface, driver, "42")
      const observe = () => Stream.suspend(() => streams[opens++] ?? Stream.never)
      const label = fromView(surface, { ...handle, observe } as unknown as typeof handle, "label")
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(
            ChartUI.view({
              name: "Reopened",
              chart: label,
              queries: { label },
              view: (h) => h.p.children(words(h.queries.label)),
            }),
            {},
          )
          yield* TestHost.settle
          expect(ui.root.text()).toBe("private ticket (reconnecting)")
          yield* TestClock.adjust("600 millis")
          yield* TestHost.settle
          yield* TestClock.adjust(next.length > 1 ? "900 millis" : 0)
          yield* TestHost.settle
          expect(ui.root.text()).toBe(shows)
          // A finished stream leaves nothing behind that could change this.
          if (shows.includes("reconnecting")) return
          yield* TestClock.adjust("1 minute")
          yield* TestHost.settle
          expect(ui.root.text()).toBe(shows)
        }),
      )
    }
  }).pipe(Effect.provide(Live)),
)

it.effect("reports a connection that never delivered a value", () =>
  Effect.gen(function* () {
    const { driver, surface } = yield* setup
    const offline: Engine.StatechartEngine["Service"] = { ...driver, observeView: () => Stream.fail(gone) }
    const label = fromView(surface, View.bind(surface, offline, "42"), "label")
    const ui = yield* play(
      ChartUI.view({
        name: "Offline",
        chart: label,
        queries: { label },
        view: (h) => h.p.children(words(h.queries.label)),
      }),
      {},
    )
    yield* TestHost.settle
    expect(ui.root.text()).toBe("Unavailable")
  }).pipe(Effect.provide(Live)),
)

it.effect("reopens a borrowed client's failed stream on refresh", () =>
  Effect.gen(function* () {
    const { ticket } = yield* setup
    let opens = 0
    const flaky = {
      ...ticket,
      changes: Stream.suspend(() => (++opens % 2 ? Stream.fail(gone) : ticket.changes)),
    }
    const registry = yield* AtomRegistry.AtomRegistry
    const { atom } = fromClient(flaky).observe(TicketChart.select(ticketId))
    yield* Effect.acquireRelease(
      Effect.sync(() => registry.mount(atom)),
      (stop) => Effect.sync(stop),
    )
    yield* TestHost.settle
    expect(registry.get(atom)._tag).toBe("Failure")
    registry.refresh(atom)
    yield* TestHost.settle
    expect(opens).toBe(2)
    expect(registry.get(atom)).toMatchObject({ _tag: "Success", value: Option.some("private ticket") })
  }).pipe(Effect.provide(Live)),
)

it.effect("omits unencodable floors from PositionMismatch without poisoning the next read", () =>
  Effect.gen(function* () {
    const { connect } = yield* setup
    const remote = connect()
    const position = { chart: "Ticket", instance: "42", seq: 1 } as const
    for (const seq of [NaN, 1.5, Infinity]) {
      const fault = yield* Effect.flip(remote.readAfter({ ...position, seq }))
      expect(fault._tag).toBe("PositionMismatch")
      expect(fault).not.toHaveProperty("floor")
    }
    expect((yield* remote.readAfter(position)).position).toEqual(position)
  }).pipe(Effect.provide(Live)),
)

it.effect("keeps a refused View command interactive and exposes its original failure", () =>
  Effect.gen(function* () {
    const { ticket, connect, panel } = yield* setup
    const source = connect()
    yield* ticket.send.Pause({ reason: "waiting" })
    const ui = yield* play(panel(source), {})
    yield* ui.click("Assign")
    expect((yield* ticket.snapshot).seq).toBe(2)
    expect(yield* Effect.flip(source.send.Assign({ assignee: "Sam" }))).toBeInstanceOf(View.EventRefused)
    yield* ticket.send.Resume()
    yield* ui.click("Assign")
    expect((yield* ticket.snapshot).seq).toBe(4)
    expect(ui.root.pending()).toEqual([])
  }).pipe(Effect.provide(Live)),
)

it.effect("renders the first positioned frame on the server and closes the stream", () =>
  Effect.gen(function* () {
    const { connect, panel, frames, releases } = yield* setup
    const rendered = yield* HtmlServer.renderToHtml(panel(connect()), {})
    expect(rendered.failures).toEqual([])
    expect(rendered.html).toContain("PRIVATE TICKET")
    expect(frames).toEqual([1])
    expect(releases).toHaveLength(1)
  }).pipe(Effect.provide(Engine.layerMemory)),
)
it.effect(
  "keeps the greatest position across receipts, out-of-order delivery, a late read and a replacement handle",
  () =>
    Effect.gen(function* () {
      const { connect, panel, surface, session, driver } = yield* setup
      const receipt = yield* connect().send.Assign({ assignee: "Ada" })
      const resumed: (number | undefined)[] = []
      const queue = yield* Queue.unbounded<Engine.ViewResult>()
      const delay = yield* Deferred.make<void>()
      const frame = (seq: number, value: string): Engine.ViewResult => ({
        position: { chart: "Ticket", instance: "42", seq },
        value: { _tag: "Some", value },
      })
      const lagging: Engine.StatechartEngine["Service"] = {
        ...driver,
        readView: () => Effect.as(Deferred.await(delay), frame(2, "stale")),
        observeView: (_surface, _id, _name, opts) => {
          resumed.push(opts?.after?.seq)
          return Stream.fromQueue(queue)
        },
      }
      const reconnect = () => fromView(surface, View.bind(surface, lagging, "42"), "label", { session })
      const remote = reconnect()
      const slow = yield* Effect.forkScoped(Effect.flip(remote.readAfter(receipt.position)), {
        startImmediately: true,
      })
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Queue.offer(queue, frame(3, "current"))
          const ui = yield* play(panel(remote), {})
          yield* TestHost.settle
          expect(resumed).toEqual([2])
          expect(ui.root.text()).toContain("CURRENT")
          yield* Queue.offer(queue, frame(1, "regression"))
          yield* TestHost.settle
          expect(ui.root.text()).toContain("CURRENT")
          yield* Deferred.succeed(delay, undefined)
          expect(yield* Fiber.join(slow)).toMatchObject({ _tag: "PositionMismatch", floor: 3 })
        }),
      )
      const future = { ...receipt.position, seq: 500 }
      expect(yield* Effect.flip(remote.readAfter(future))).toMatchObject({
        _tag: "PositionMismatch",
        floor: 500,
      })
      yield* Queue.offer(queue, frame(3, "current"))
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(panel(reconnect()), {})
          yield* TestHost.settle
          expect(resumed).toEqual([2, 3])
          expect(ui.root.text()).toContain("CURRENT")
        }),
      )
      // A different view in the same session has no floor yet.
      const count = fromView(surface, View.bind(surface, lagging, "42"), "other", { session })
      const Badge = ChartUI.view({
        name: "Count",
        chart: count,
        queries: { count },
        view: (h) =>
          h.p.children(
            ChartUI.render(h.queries.count, {
              initial: () => "Loading",
              failure: () => "Error",
              absent: () => "Absent",
              present: (n) => String(n),
            }),
          ),
      })
      yield* Queue.offer(queue, { position: receipt.position, value: { _tag: "Some", value: 7 } })
      const ui = yield* play(Badge, {})
      yield* TestHost.settle
      expect(resumed).toEqual([2, 3, undefined])
      expect(ui.root.text()).toBe("7")
    }).pipe(Effect.provide(Live)),
)
