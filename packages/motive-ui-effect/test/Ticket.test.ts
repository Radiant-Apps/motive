import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Option, Result, Schema } from "effect"
import { AsyncResult, AtomRegistry } from "effect/reactivity"
import { HtmlServer } from "effect/ui/html"
import {
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  type SendResult,
} from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { expectSend, layer, Locator, play, scene, TestHost } from "@radiantops/motive-ui-effect/testing"
import { Assign, Pause, TicketChart, Working, banner } from "../../motive/fixtures/Ticket.js"

const input = { ticketId: "42" }
const Mount = ChartUI.mounted({
  name: "Ticket",
  chart: TicketChart,
  layer: TicketChart.toLayer(),
  input,
  reads: { working: TicketChart.at(Working).select(), banner },
  view(h, send) {
    return ChartUI.render(h.reads.working, {
      initial: () => h.p.children("Loading"),
      failure: () => h.p.children("Unavailable"),
      absent: () => h.p.children("Inactive"),
      present: ({ substate }) => {
        switch (substate._tag) {
          case "Assigned":
            return h.button.on("click", send.Pause({ reason: "review" })).children(substate.assignee)
          case "Unassigned":
            return h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign")
          default:
            return substate satisfies never
        }
      },
    })
  },
})

it.effect(
  "projects a Simulator snapshot into Scene and checks the addressed event without a live engine",
  () =>
    Effect.gen(function* () {
      const initial = yield* Simulator.make(TicketChart, { input })
      const form = yield* scene(Mount, {}, initial.snapshot)
      form.expect(Locator.tag("button")).toHaveText("Assign").click("Assign")
      expect(() => expectSend(form, { _tag: "Assign", assignee: "wrong" })).toThrow(/wrong|Assign/)
      expectSend(form, { _tag: "Assign", assignee: "Sam" }).expectNone()
      const assigned = Result.getOrThrow(initial.send(Assign.make({ assignee: "Sam" })))
      const next = yield* scene(Mount, {}, assigned.snapshot)
      expectSend(next.click("Sam"), { _tag: "Pause", reason: "review" }).expectNone()
      const paused = Result.getOrThrow(assigned.send(Pause.make({ reason: "review" })))
      const absent = yield* scene(Mount, {}, paused.snapshot)
      absent.expect(Locator.tag("p")).toHaveText("Inactive")
    }),
)

it.effect("mounts an in-memory ticket and forwards clicks with no restorable model", () =>
  Effect.gen(function* () {
    expect(Mount.definition.restore).toBe(false)
    const ui = yield* play(Mount, {})
    expect(ui.root.model()).toBeNull()
    yield* ui.click("Assign")
    yield* ui.expect(Locator.tag("button")).toHaveText("Sam")
    yield* ui.click("Sam")
    yield* ui.expect(Locator.tag("p")).toHaveText("Inactive")
    expect(ui.root.pending()).toEqual([])
  }).pipe(Effect.provide(layer)),
)

it.effect("defers tab-local birth on the server and starts once in the client scope", () =>
  Effect.gen(function* () {
    let births = 0
    class Tab extends State.Atomic<Tab>()("Tab") {}
    const chart = Statechart.make(Tab, {
      input: Schema.Struct({}),
      init: () => {
        births++
        return [new Tab()]
      },
    })
    const Local = ChartUI.mounted({
      name: "Tab",
      chart,
      layer: chart.toLayer(),
      reads: { tab: chart.select() },
      view: (h) => h.p.children(h.reads.tab._tag),
    })
    const rendered = yield* HtmlServer.renderToHtml(Local, {}).pipe(Effect.provide(AtomRegistry.layer))
    expect(rendered.failures).toEqual([])
    expect(births).toBe(0)
    yield* Effect.gen(function* () {
      const ui = yield* play(Local, {})
      yield* TestHost.settle
      expect(ui.root.text()).toBe("Success")
    }).pipe(Effect.provide(layer))
    expect(births).toBe(1)
  }),
)

it.effect("isolates a mounted ticket from a pre-started engine exported by its registration", () =>
  Effect.gen(function* () {
    yield* TicketChart.register()
    const id = Statechart.id("ui")
    const external = (yield* TicketChart.client)(id)
    yield* external.start(input)
    yield* external.send.Assign({ assignee: "External" })
    const before = yield* external.snapshot
    const registration = TicketChart.toLayer()
    const exported = Layer.succeed(Engine.StatechartEngine, yield* Engine.StatechartEngine)
    const Local = ChartUI.mounted({
      name: "Local",
      chart: TicketChart,
      layer: Layer.merge(registration, exported),
      input,
      id,
      reads: { banner },
      view: (h, send) =>
        h.button.on("click", send.Assign({ assignee: "Local" })).children(
          ChartUI.render(h.reads.banner, {
            initial: () => "Loading",
            failure: () => "Error",
            absent: () => "Assign",
            present: ({ who }) => who,
          }),
        ),
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ui = yield* play(Local, {})
        yield* TestHost.settle
        expect(ui.root.text()).toBe("Assign")
        yield* ui.click("Assign")
        expect(ui.root.text()).toBe("Local")
        expect(yield* external.snapshot).toBe(before)
      }),
    )
    expect(yield* external.snapshot).toBe(before)
    expect((yield* external.send.Pause({ reason: "still running" }))._tag).toBe("Handled")
  }).pipe(Effect.provide(Engine.layerMemory.pipe(Layer.provideMerge(layer)))),
)

it.effect(
  "registers a mounted ticket even when the exact same registration layer was built in the outer scope",
  () => {
    const shared = TicketChart.toLayer()
    const outer = shared.pipe(Layer.provideMerge(Engine.layerMemory), Layer.provideMerge(layer))
    return Effect.gen(function* () {
      const id = Statechart.id("ui")
      const external = (yield* TicketChart.client)(id)
      yield* external.start(input)
      yield* external.send.Assign({ assignee: "Outer" })
      const before = yield* external.snapshot
      const Local = ChartUI.mounted({
        name: "SharedLayerLocal",
        chart: TicketChart,
        layer: shared,
        input,
        id,
        reads: { banner },
        view: (h, send) =>
          h.button.on("click", send.Assign({ assignee: "Mounted" })).children(
            ChartUI.render(h.reads.banner, {
              initial: () => "Loading",
              failure: () => "Error",
              absent: () => "Assign",
              present: ({ who }) => who,
            }),
          ),
      })
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(Local, {})
          yield* TestHost.settle
          expect(ui.root.text()).toBe("Assign")
          yield* ui.click("Assign")
          expect(ui.root.text()).toBe("Mounted")
          expect(yield* external.snapshot).toBe(before)
        }),
      )
      expect(yield* external.snapshot).toBe(before)
      expect((yield* external.send.Pause({ reason: "outer intact" }))._tag).toBe("Handled")
    }).pipe(Effect.provide(outer))
  },
)

it("rejects a closed engine-providing registration layer in ChartUI.mounted", () => {
  const closed = TicketChart.toLayer().pipe(Layer.provideMerge(Engine.layerMemory))
  const open = TicketChart.toLayer().pipe(Layer.provide(Layer.empty))
  const check = () => {
    ChartUI.mounted({
      name: "ClosedLayer",
      chart: TicketChart,
      // @ts-expect-error ChartUI.mounted requires an open registration layer requiring StatechartEngine
      layer: closed,
      input,
      reads: { banner },
      view: (h) => h.p.children(h.reads.banner._tag),
    })
    return ChartUI.mounted({
      name: "OpenLayer",
      chart: TicketChart,
      layer: open,
      input,
      reads: { banner },
      view: (h) => h.p.children(h.reads.banner._tag),
    })
  }
  expect(typeof check).toBe("function")
})

it.effect("does not interrupt a ticket already started by registration", () =>
  Effect.gen(function* () {
    const stopped: string[] = []
    const start = Layer.effectDiscard(
      Effect.gen(function* () {
        const ticket = (yield* TicketChart.client)(Statechart.id("ui"))
        yield* ticket.start(input)
        yield* Effect.addFinalizer(() =>
          Effect.map(Effect.orDie(ticket.snapshot), (snapshot) => stopped.push(snapshot._tag)),
        )
      }).pipe(Effect.orDie),
    )
    const bindings = TicketChart.toLayer()
    const registration = Layer.provideMerge(start, bindings)
    const Local = ChartUI.mounted({
      name: "Prestarted",
      chart: TicketChart,
      layer: registration,
      input,
      reads: { banner },
      view: (h) => h.p.children(h.reads.banner._tag),
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ui = yield* play(Local, {})
        yield* TestHost.settle
        expect(ui.root.text()).toBe("Success")
      }),
    )
    expect(stopped).toEqual(["Running"])
  }).pipe(Effect.provide(layer)),
)

it.effect("borrows a client without owning it and observes every receipt including refusal", () =>
  Effect.gen(function* () {
    yield* TicketChart.register()
    const client = (yield* TicketChart.client)(Statechart.id("42"))
    const ticket = fromClient(client)
    expect((yield* ticket.send.Resume())._tag).toBe("NotStarted")
    yield* client.start(input)
    const replies: SendResult[] = []
    const Panel = ChartUI.view({
      name: "Assignment",
      chart: ticket,
      reads: { owner: ticket.observe(banner) },
      onResult: (result) =>
        Effect.sync(() => {
          if (Exit.isSuccess(result)) replies.push(result.value)
        }),
      view: (h, send) =>
        h.div.children(
          h.button.on("click", send.Resume()).children("Resume"),
          h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign"),
          ChartUI.render(h.reads.owner, {
            initial: () => "Loading",
            failure: () => "Unavailable",
            absent: () => "Vacant",
            present: ({ id, who }) => id + " " + who,
          }),
        ),
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ui = yield* play(Panel, {})
        yield* ui.click("Resume")
        yield* ui.click("Assign")
        yield* TestHost.settle
        expect(ui.root.text()).toContain("42 Sam")
        expect(replies.map((r) => r._tag)).toEqual(["Refused", "Handled"])
      }),
    )
    expect(yield* client.read(banner)).toEqual(Option.some({ id: "42", who: "Sam" }))
    expect((yield* client.send.Pause({ reason: "review" }))._tag).toBe("Handled")
  }).pipe(Effect.provide(Engine.layerMemory.pipe(Layer.provideMerge(layer)))),
)
it.effect("interrupts only the owned ticket on unmount, before its memory engine is released", () =>
  Effect.gen(function* () {
    const stopped: string[] = []
    const lifecycle = Layer.effectDiscard(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            const last = yield* engine.snapshot(TicketChart.name, Statechart.id("ui")).pipe(Effect.orDie)
            stopped.push(last._tag)
          }),
        )
      }),
    )
    const registration = TicketChart.toLayer()
    const Local = ChartUI.mounted({
      name: "Local",
      chart: TicketChart,
      layer: Layer.merge(registration, lifecycle),
      input,
      reads: { banner },
      view: (h, send) =>
        h.button.on("click", send.Assign({ assignee: "Sam" })).children(
          ChartUI.render(h.reads.banner, {
            initial: () => "Loading",
            failure: () => "Error",
            absent: () => "Assign",
            present: ({ who }) => who,
          }),
        ),
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const a = yield* play(Local, {})
        yield* a.click("Assign")
        expect(a.root.text()).toBe("Sam")
        yield* Effect.scoped(
          Effect.gen(function* () {
            const b = yield* play(Local, {})
            yield* TestHost.settle
            expect(b.root.text()).toBe("Assign")
          }),
        )
        expect(stopped).toEqual(["Interrupted"])
        expect(a.root.text()).toBe("Sam")
      }),
    )
    expect(stopped).toEqual(["Interrupted", "Interrupted"])
  }).pipe(Effect.provide(layer)),
)

it("hides a previous success even when AsyncResult retained it in Failure", () => {
  const denied = AsyncResult.failure(Cause.fail("Denied"), {
    previousSuccess: Option.some(AsyncResult.success(Option.some("private"))),
  })
  expect(
    ChartUI.render(denied, {
      initial: () => "Loading",
      failure: (cause) => Cause.squash(cause),
      absent: () => "None",
      present: (owner) => owner,
    }),
  ).toBe("Denied")
})
