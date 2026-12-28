// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Query as UiQuery } from "effect/ui"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { Query, Statechart, StatechartEngine as Engine, View } from "@radiantops/motive"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { Assign, Assigned, TicketChart } from "../../motive/fixtures/Ticket.js"

const surface = View.make(TicketChart)
  .withView(
    "owner",
    TicketChart.at(Assigned).select(
      Query.gen(function* () {
        return (yield* Assigned).assignee
      }),
    ),
    { schema: Schema.String, error: Schema.Never },
  )
  .withSend(Assign)

function panel(driver: Engine.StatechartEngine["Service"], refresh = false) {
  const owner = fromView(surface, View.bind(surface, driver, "42"), "owner")
  return ChartUI.view({
    name: "Hydration",
    chart: owner,
    queries: { owner },
    onResult: () => (refresh ? owner.query.invalidate({}) : Effect.void),
    view(h, send) {
      return h.button.on("click", send.Assign({ assignee: "Ada" })).children(
        ChartUI.render(h.queries.owner, {
          initial: () => "Loading",
          failure: () => "Error",
          absent: () => "None",
          present: (name) => name,
        }),
      )
    },
  })
}

it.effect("adopts the server button, resumes at its position on a new handle and patches it in place", () =>
  Effect.gen(function* () {
    yield* TicketChart.register()
    const ticket = (yield* TicketChart.client)(Statechart.id("42"))
    yield* ticket.start({ ticketId: "42" })
    yield* ticket.send.Assign({ assignee: "Sam" })
    const engine = yield* Engine.StatechartEngine
    const rendered = yield* HtmlServer.renderToHtml(panel(engine), {})
    expect(rendered.failures).toEqual([])
    const container = document.createElement("main")
    document.body.append(container)
    yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
    container.innerHTML = rendered.html
    const button = container.querySelector("button")!
    expect(button.textContent).toBe("Sam")
    const opened = yield* Deferred.make<number | undefined>()
    const closed = yield* Deferred.make<void>()
    const client = panel({
      ...engine,
      observeView: (source, id, name, opts) =>
        engine.observeView(source, id, name, opts).pipe(
          Stream.tap(() => Deferred.succeed(opened, opts?.after?.seq)),
          Stream.ensuring(Deferred.succeed(closed, undefined)),
        ),
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const root = yield* HtmlHydrate.hydrateEffect(client, {}, container, rendered.state)
        yield* root.adopted
        expect(yield* Deferred.await(opened)).toBe(2)
        expect(container.querySelector("button")).toBe(button)
        yield* Effect.callback<void>((resume) => {
          const updates = new MutationObserver(() => {
            if (container.textContent === "Ada") resume(Effect.void)
          })
          updates.observe(container, { childList: true, subtree: true, characterData: true })
          button.click()
          return Effect.sync(() => updates.disconnect())
        })
        expect(container.querySelector("button")).toBe(button)
        expect(button.textContent).toBe("Ada")
      }),
    )
    yield* Deferred.await(closed)
  }).pipe(Effect.provide(Layer.merge(Engine.layerMemory, UiQuery.layer()))),
)

it.effect("hides the server's value when the browser's first stream fails, refreshed or not", () =>
  Effect.gen(function* () {
    yield* TicketChart.register()
    const ticket = (yield* TicketChart.client)(Statechart.id("42"))
    yield* ticket.start({ ticketId: "42" })
    yield* ticket.send.Assign({ assignee: "Sam" })
    const engine = yield* Engine.StatechartEngine
    const rendered = yield* HtmlServer.renderToHtml(panel(engine), {})
    const gone = Stream.fail(new Engine.RuntimeStopped({ chartName: "Ticket", instanceId: "42" }))
    for (const streams of [[gone], [Stream.never, gone]]) {
      const container = document.createElement("main")
      document.body.append(container)
      yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
      container.innerHTML = rendered.html
      let opens = 0
      const client = panel(
        { ...engine, observeView: () => Stream.suspend(() => streams[opens++] ?? Stream.never) },
        true,
      )
      const root = yield* HtmlHydrate.hydrateEffect(client, {}, container, rendered.state)
      yield* root.adopted
      const settle = TestClock.withLive(Effect.sleep("20 millis"))
      yield* settle
      if (streams.length > 1) {
        expect(container.textContent).toBe("Sam")
        // The send refreshes the query.
        container.querySelector("button")!.click()
        yield* settle
      }
      expect(container.textContent).toBe("Error")
      yield* TestClock.adjust("10 seconds")
      yield* settle
      expect(container.textContent).toBe("Error")
      expect(opens).toBe(streams.length)
    }
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Engine.layerMemory, UiQuery.layer()))),
)
