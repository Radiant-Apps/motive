import * as Layout from "@radiantops/motive-ui/Layout"
import { Deferred, Effect, Exit, Layer, Predicate, Schema, Scope } from "effect"
import { Component } from "effect/ui"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, onTestFinished, vi } from "vitest"
import type { DiagramProps } from "../src/Contracts.js"
import { renderStatechartDiagram } from "../src/Diagram.js"
import { manuscript } from "./diagram-fixture.js"
import { layoutService, position } from "./diagram-layout.js"

const base: DiagramProps = { model: manuscript, layout: null, motion: "reduced" }
const gate = (open: boolean) => {
  const deferred = Deferred.makeUnsafe<void>()
  if (open) Deferred.doneUnsafe(deferred, Effect.void)
  return deferred
}

/** A page adopted from server HTML while its layout engine is still starting. */
export async function open(given: Partial<DiagramProps> = {}) {
  let props = { diagram: { ...base, ...given } }
  let size = { width: 1200, height: 800 }
  const requests: { width: number; height: number }[] = []
  let started = gate(true)
  let layouts = gate(true)
  const service = layoutService((request) =>
    Effect.gen(function* () {
      const { width, height } = request.viewport
      requests.push({ width, height })
      yield* Deferred.await(layouts)
      return position(request)
    }),
  )
  const Page = Html.component({
    name: "Page",
    props: Schema.Struct({
      diagram: Schema.declare((value): value is DiagramProps => Predicate.hasProperty(value, "model")),
    }),
    model: Schema.Null,
    message: Schema.Never,
    restore: false,
  }).make({
    init: () => null,
    update: () => null,
    view: (h) => h.main(renderStatechartDiagram(h)(h.props.diagram)),
  })
  const engine = Layer.effect(
    Layout.Layout,
    Effect.suspend(() => Deferred.await(started)).pipe(Effect.as(service)),
  )
  const App = Component.provide(Page, engine)
  // A server has no custom elements.
  vi.stubGlobal("customElements", undefined)
  const page = await Effect.runPromise(HtmlServer.renderToHtml(App, props))
  vi.unstubAllGlobals()
  expect(page.failures).toEqual([])
  started = gate(false)

  const container = document.createElement("div")
  container.innerHTML = page.html
  document.body.append(container)
  const stage = container.querySelector("[data-stage]")
  if (!stage) throw new Error("The server drew no stage")
  // The test DOM has no CSS layout engine.
  Object.defineProperties(stage, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  })
  const scope = await Effect.runPromise(Scope.make())
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    container.remove()
  })
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(App, props, container, page.state).pipe(Scope.provide(scope)),
  )
  const drawing = () => container.querySelector("svg[data-motive-diagram]")
  return {
    container,
    stage,
    requests,
    drawing,
    width: () => drawing()?.getAttribute("width"),
    change(patch: Partial<DiagramProps>) {
      props = { diagram: { ...props.diagram, ...patch } }
      root.setProps(props)
    },
    resize(width: number, height: number) {
      size = { width, height }
      window.dispatchEvent(new Event("resize"))
    },
    start: () => Deferred.doneUnsafe(started, Effect.void),
    holdLayouts: () => (layouts = gate(false)),
    // The frame reports in a microtask, so any task that follows is later.
    measured: () => new Promise((resolve) => setTimeout(resolve)),
  }
}
