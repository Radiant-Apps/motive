import { describe, expect, it } from "vitest"
import { Deferred, Effect, Fiber, Schema } from "effect"
import { Html, HtmlServer } from "effect/ui/html"
import * as Layout from "@radiantops/motive-ui/Layout"
import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import {
  anatomyFor,
  buildLayoutRequest,
  drawScene,
  emptyLayout,
  initialSignals,
  makeLayoutBridge,
  placeHeader,
  planLayout,
  projectScene,
  renderDiagramSvg,
  renderStatechartDiagram,
  sceneFor,
  settleLayout,
  StatechartDiagram,
  type Vector,
} from "../src/Diagram.js"
import { labelSizes } from "../src/diagram/Lod.js"
import { selectionPaint } from "../src/diagram/Paint.js"
import type { DiagramProps } from "../src/Contracts.js"
import { manuscript, witness } from "./diagram-fixture.js"
import { layoutService, position } from "./diagram-layout.js"

const view = { width: 1200, height: 800 }
const measured = buildLayoutRequest(manuscript, view, 1)
const layout = position(measured)
const document: DiagramProps = { model: manuscript, layout: null, presentation: "document" }
const html = (props: DiagramProps) => Effect.runPromise(HtmlServer.renderToHtml(StatechartDiagram, props))
const occurrences = (text: string, re: RegExp) => [...text.matchAll(re)].length

describe("StatechartDiagram", () => {
  it("renders the declared initials without browser globals or an observation and restores no chart state", async () => {
    expect(typeof globalThis.window).toBe("undefined")
    expect(StatechartDiagram.definition.restore).toBe(false)
    const page = await html(document)
    expect(page.failures).toEqual([])
    expect(page.model).toEqual({ layout: emptyLayout, tier: "focus", zoom: 1, legend: false })
    expect(JSON.stringify(page.state)).not.toMatch(/Manuscript|Screening|Submit/)
    expect(page.html).toContain("<figure")
    expect(page.html).not.toMatch(/<button|<script|<motive-diagram-viewport|tabindex=|<svg/)
    expect(occurrences(page.html, /<article /g)).toBe(manuscript.semanticOrder.length)
    expect(occurrences(page.html, /<article [^>]*data-active="true"/g)).toBe(2)
    expect(page.html).toMatch(/<article [^>]*data-state-path="Draft"[^>]*data-active="true"/)
    expect(page.html).toContain("Submit")
    expect(page.html).toContain("History default")
    expect((await html({ ...document, signals: null })).html).not.toMatch(
      /<article [^>]*data-active="true"/,
    )
  })

  it("allows the Workbench to render two independently keyed slots through the public renderer", async () => {
    const Parent = Html.component({
      name: "Document",
      model: Schema.Null,
      message: Schema.Never,
      restore: false,
    }).make({
      init: () => null,
      update: () => null,
      view: (h) =>
        h.main(
          renderStatechartDiagram(h, "first")(document),
          renderStatechartDiagram(h, "second")({ ...document, layout }),
        ),
    })
    const page = await Effect.runPromise(HtmlServer.renderToHtml(Parent, {}))
    expect(page.failures).toEqual([])
    expect(occurrences(page.html, /<figure /g)).toBe(2)
    expect(occurrences(page.html, /<svg /g)).toBe(1)
    expect(page.html).toContain('viewBox="0 0 900 1600"')
  })

  it("fills untargeted parallel regions without taking a sibling default or activating bookmarks", () => {
    class Dispatch extends State.Compound<Dispatch>()("Dispatch") {
      static states = States.make(() => [Skip, Review], { initial: () => Later })
    }
    class Skip extends State.Atomic<Skip>()("Skip") {}
    class Review extends State.Parallel<Review>()("Review") {
      static states = States.make(() => [Left, Right, Bookmark])
    }
    class Left extends State.Compound<Left>()("Left") {
      static states = States.make(() => [Early, Later])
    }
    class Early extends State.Atomic<Early>()("Early") {}
    class Later extends State.Atomic<Later>()("Later") {}
    class Right extends State.Atomic<Right>()("Right") {}
    class Bookmark extends State.DeepHistory()("Bookmark") {
      static default = HistoryDefault.make(this, () => Early)
    }
    const anatomy = anatomyFor(ReadModel.projectStatechart(Statechart.make(Dispatch)))
    expect(initialSignals(anatomy.index).active.map((id) => id.value)).toEqual([
      "state:",
      "state:Review",
      "state:Review.Left",
      "state:Review.Left.Later",
      "state:Review.Right",
    ])
  })

  it("uses reverse ink throughout solid leaves, including terminal marks, statuses and stays", () => {
    const anatomy = anatomyFor(manuscript)
    const scene = sceneFor(anatomy, layout)
    const initial = initialSignals(anatomy.index)
    for (const path of ["Draft", "Published", "Rejected"]) {
      const id = new Layout.SemanticId({ value: "state:" + path })
      const signals = { ...initial, active: [id], entered: [id] }
      const paint = selectionPaint(anatomy.edges, { signals })
      const state = drawScene(scene, paint, "focus", 1).find(
        (node) => node.attributes["data-state"] === id.value,
      )!
      const inks = new Set<string>()
      function collect(node: Vector) {
        const { fill, stroke } = node.attributes
        for (const ink of [fill, stroke]) if (ink && ink !== "none") inks.add(ink)
        if (typeof node.children !== "string") node.children.forEach(collect)
      }
      collect(state)
      expect(inks).toEqual(new Set(["var(--motive-active)", "var(--motive-executed-ink)"]))
    }
  })

  it("paints possible exits before guard evaluation, including the blocked Publish, apart from executed routes", async () => {
    const data = await Effect.runPromise(witness)
    const model = await html({
      ...document,
      layout,
      signals: data.signals,
      paintMode: "model",
      temporalIndex: data.temporalIndex,
    })
    expect(model.failures).toEqual([])
    expect(model.html).not.toMatch(/data-visits="/)
    expect(occurrences(model.html, /data-candidate="true"/g)).toBe(5)
    expect(model.html).toMatch(
      /data-route="transition:Review.Editorial.Editing#0"[^>]*data-candidate="true"/,
    )
    expect(model.html).toMatch(
      /data-route="transition:Draft#1"[^>]*data-executed="true"[^>]*data-candidate="false"/,
    )
    expect(occurrences(model.html, /data-status="entered"/g)).toBe(5)
    expect(occurrences(model.html, /data-status="exited"/g)).toBe(1)
    expect(model.html).toMatch(/<g data-reentry-port(?:=""|)>/)
    const ended = await html({ ...document, layout, signals: { ...data.signals, ended: true } })
    expect(ended.html).toContain('data-active="true"')
    expect(ended.html).not.toMatch(/data-candidate="true"|Potential exit/)
    const observed = await html({
      ...document,
      layout,
      signals: data.signals,
      paintMode: "observed",
      temporalIndex: data.temporalIndex,
    })
    expect(observed.failures).toEqual([])
    expect(observed.html).not.toContain('data-candidate="true"')
    expect(observed.html).toContain("No retained visits")
    expect(observed.html).toMatch(/data-state="state:Review.Legal"[^>]*data-visits="×14"/)
    expect(observed.html).toMatch(/data-route="transition:Review.Legal#0"[^>]*data-visits="×13"/)
    expect(observed.html).toMatch(/data-state="state:Review.Legal.Cleared"[^>]*data-visits="×0"/)
    expect(observed.html).toContain("--motive-heat-4)")
  })

  it("keeps one action per transition including always, HistoryDefault and multi-target events, and hides duplicate labels", async () => {
    const live = await html({ model: manuscript, layout })
    expect(live.failures).toEqual([])
    expect(live.html).toContain("Use the arrow keys to explore. Press 0 to fit.")
    expect(live.html).not.toContain("Enter opens anatomy.")
    const inspectable = await html({ model: manuscript, layout, onOpenAnatomy: () => undefined })
    expect(inspectable.html).toContain("Enter opens anatomy.")
    expect(occurrences(live.html, /data-anchor="transition:/g)).toBe(9)
    expect(occurrences(live.html, /data-anchor="transition:Draft#1"/g)).toBe(1)
    expect(occurrences(live.html, /data-edge-label="[^"]*" aria-hidden="true"/g)).toBe(9)
    expect(live.html).toContain(
      'data-anchor="transition:Review.Editorial.Previous#0" aria-label="History default',
    )
    expect(live.html).toMatch(/role="status" aria-live="polite"/)
    // A state can be entered then left in one step, or the other way around.
    expect(live.html).toMatch(/<b aria-hidden="true">±<\/b>Entered and exited</)
    const rules = Rules.of<typeof Book>()
    class Book extends State.Compound<Book>()("Book") {
      static states = States.make(() => [First, Last])
    }
    class First extends State.Atomic<First>()("First") {
      static rules = rules(this, ({ always }) => [always(Last)])
    }
    class Last extends State.Atomic<Last>()("Last") {}
    const model = ReadModel.projectStatechart(Statechart.make(Book))
    const other = await html({ model, layout: position(buildLayoutRequest(model, view)) })
    expect(other.html).toMatch(/data-anchor="transition:First#0" aria-label="always, to Last"/)
    expect(occurrences(other.html, /data-anchor="transition:/g)).toBe(1)
  })

  it("omits controls and tab stops for overview, inline, and supplied document geometry", async () => {
    for (const props of [
      { viewportMode: "overview" },
      { viewportMode: "inline" },
      { presentation: "document" },
    ] as const) {
      const page = await html({ model: manuscript, layout, ...props })
      expect(page.failures).toEqual([])
      expect(page.html).not.toMatch(/<button|tabindex=|data-zoom-live=""/)
      expect(page.html).toContain("<svg")
      expect(page.html).toContain('aria-hidden="true"')
      expect(page.html).toContain("<article")
    }
  })

  it("rejects incoherent layout and unresolved configuration in place", async () => {
    const wrong = position(measured, { anatomySignature: "foreign" })
    expect((await html({ ...document, layout: wrong })).html).toContain("Layout does not match")
    const { decision, contentSize, ports, labels, transitions, generation, anatomySignature } = layout
    const incomplete = new Layout.LayoutResult({
      decision,
      contentSize,
      ports,
      labels,
      transitions,
      generation,
      anatomySignature,
      nodes: [],
    })
    const refusal = await html({ ...document, layout: incomplete })
    expect(refusal.failures).toEqual([])
    expect(refusal.html).toContain("missing geometry")
    const signals = initialSignals(anatomyFor(manuscript).index)
    const missing = await html({
      ...document,
      layout,
      signals: {
        ...signals,
        unresolved: [{ _tag: "UnresolvedStateSignal", signal: "Active", path: "Ghost" }],
      },
    })
    expect(missing.html).toContain('role="alert"')
    expect(missing.html).not.toContain("<svg")
  })

  it("links state and transition emphasis without rebuilding paths or admitting unescaped XML", () => {
    const anatomy = anatomyFor(manuscript)
    const scene = sceneFor(anatomy, layout)
    const shot = renderDiagramSvg(scene, view, {
      brush: { hoveredTransitionId: "transition:Draft#1" },
      ariaLabel: '<a title="&">',
      lod: "focus",
    })
    expect(shot).toContain("&lt;a title=&quot;&amp;&quot;&gt;")
    expect(shot).toMatch(/data-route="transition:Draft#1"[^>]*data-emphasis="primary"/)
    expect(shot).toMatch(/data-state="state:Review.Editorial.Editing"[^>]*data-emphasis="linked"/)
    expect(shot).toMatch(/data-state="state:Review.Legal.Screening"[^>]*data-emphasis="linked"/)
    expect(sceneFor(anatomyFor(manuscript), layout)).toBe(scene)
    expect(() => projectScene(anatomy, layout, 2)).toThrow("Stale")
  })
  it("keeps names and all transition labels in the fitted macro view", () => {
    const scene = sceneFor(anatomyFor(manuscript), layout)
    const shot = renderDiagramSvg(
      scene,
      { width: 364, height: 164 },
      {
        camera: { cx: 0, cy: 0, zoom: 0.27, dpr: 1 },
      },
    )
    expect(shot).toContain('data-lod="macro"')
    expect(occurrences(shot, /data-edge-label=/g)).toBe(9)
    for (const { state } of scene.states.filter(({ state }) => state.kind !== "History")) {
      expect(shot).toContain(`>${state.identity.id}</text>`)
    }
    expect(shot).not.toContain("textLength=")
    expect(shot).not.toContain("lengthAdjust=")
  })
  it("scales leaf, header, and route labels proportionally at 30% mobile zoom without glyph squishing", () => {
    const mobile = labelSizes(0.3, "macro")
    expect(mobile.compact).toBe(true)
    expect(mobile.title).toBe(33)
    expect(mobile.header).toBe(26)
    expect(mobile.route).toBe(27)
    const mid = labelSizes(0.6, "mid")
    expect(mid.compact).toBe(false)
    expect(mid.title).toBeCloseTo(14 * 1.54, 6)
    const focus = labelSizes(1, "focus")
    expect(focus).toEqual({ scale: 1, compact: false, title: 14, header: 14, route: 11 })
    const portrait = buildLayoutRequest(manuscript, { width: 390, height: 844 }, 1)
    const shot = renderDiagramSvg(
      sceneFor(anatomyFor(manuscript), position(portrait)),
      { width: 390, height: 844 },
      { camera: { cx: 0, cy: 0, zoom: 0.3, dpr: 1 } },
    )
    expect(shot).toContain('data-lod="macro"')
    expect(shot).not.toContain("textLength=")
    expect(occurrences(shot, /data-edge-label=/g)).toBe(9)
  })
  it("keeps status at the trailing edge when an incoming route splits a compound header", () => {
    const placed = placeHeader(
      [
        { x: 10, width: 70 },
        { x: 92, width: 100 },
      ],
      92,
    )
    expect(placed?.marker).toBe(181)
  })
  it("places the title, visit counter and status in separate clear header runs", () => {
    const placed = placeHeader(
      [
        { x: 10, width: 76 },
        { x: 100, width: 39 },
        { x: 150, width: 24 },
      ],
      75,
    )
    expect(placed).toEqual({ title: { x: 10, width: 76 }, count: { x: 101, width: 38 }, marker: 163 })
  })
})

describe("LayoutBridge", () => {
  it("does not mistake a malformed provider echo for another request and preserves current typed errors", async () => {
    const attempted: number[] = []
    const service = layoutService((request) =>
      Effect.gen(function* () {
        const index = request.generation.value
        attempted.push(index)
        if (index === 1) return position(request, { anatomySignature: "different" })
        if (index === 2) return position(request, { generation: new Layout.LayoutGeneration({ value: 3 }) })
        if (index === 3)
          return yield* new Layout.LayoutFailed({
            generation: new Layout.LayoutGeneration({ value: 4 }),
            reason: "wrong request",
          })
        return yield* new Layout.LayoutUnavailable({ generation: request.generation, reason: "shut down" })
      }),
    )
    const bridge = makeLayoutBridge()
    await Effect.runPromise(
      Effect.gen(function* () {
        for (let i = 0; i < 3; i++) {
          expect(yield* bridge.layout(manuscript, view)).toBeNull()
          expect(bridge.current.failure).toBeNull()
        }
        const refusal = yield* Effect.flip(bridge.layout(manuscript, view))
        expect(refusal._tag).toBe("LayoutUnavailable")
        expect(bridge.current.failure).toBe("shut down")
      }).pipe(Effect.provideService(Layout.Layout, service)),
    )
    expect(attempted).toEqual([1, 2, 3, 4])
  })

  it("allows the same measurement again after an interrupted in-flight request", async () => {
    const bridge = makeLayoutBridge()
    await Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const service = layoutService((request) =>
          request.generation.value === 1
            ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.succeed(position(request)),
        )
        const measure = bridge.layout(manuscript, view).pipe(Effect.provideService(Layout.Layout, service))
        const first = yield* Effect.forkChild(measure)
        yield* Deferred.await(entered)
        expect(yield* measure).toBeNull()
        expect(bridge.current.generation).toBe(1)
        yield* Fiber.interrupt(first)
        expect((yield* measure)?.generation.value).toBe(2)
      }),
    )
  })
  it("fences the signature and generation on success and failure, even across a same-size change", () => {
    const anatomy = anatomyFor(manuscript)
    const first = planLayout(emptyLayout, anatomy, view)
    const duplicate = planLayout(first.frame, anatomy, { ...view, padding: 12 })
    expect(duplicate.frame).toBe(first.frame)
    expect(duplicate.request).toBeUndefined()
    for (const wrong of [
      position(measured, { anatomySignature: "other" }),
      position(measured, { generation: new Layout.LayoutGeneration({ value: 0 }) }),
    ]) {
      expect(settleLayout(first.frame, { _tag: "Positioned", layout: wrong })).toBe(first.frame)
      expect(
        settleLayout(first.frame, {
          _tag: "LayoutError",
          anatomySignature: wrong.anatomySignature,
          error: new Layout.LayoutFailed({ generation: wrong.generation, reason: "late" }),
        }),
      ).toBe(first.frame)
    }
    const changed = planLayout(first.frame, { ...anatomy, signature: "new geometry" }, view)
    expect(changed.frame.generation).toBe(2)
    expect(settleLayout(changed.frame, { _tag: "Positioned", layout })).toBe(changed.frame)
  })
  it("drops delayed answers and failures, and only calls the Worker on actual layout changes", async () => {
    const attempts: number[] = []
    const quiescent: number[] = []
    const bridge = makeLayoutBridge((value) => quiescent.push(value.generation.value))
    await Effect.runPromise(
      Effect.gen(function* () {
        const waiting = yield* Deferred.make<void>()
        const first = yield* Deferred.make<void>()
        const second = yield* Deferred.make<void>()
        const fake = layoutService((request) =>
          Effect.gen(function* () {
            const n = request.generation.value
            attempts.push(n)
            if (n < 3) {
              yield* Deferred.succeed(n === 1 ? first : second, undefined)
              yield* Deferred.await(waiting)
            }
            if (n === 2 || n === 4)
              return yield* new Layout.LayoutFailed({
                generation: request.generation,
                reason: "stale or current",
              })
            return position(request)
          }),
        )
        yield* Effect.gen(function* () {
          const a = yield* Effect.forkChild(bridge.layout(manuscript, view))
          yield* Deferred.await(first)
          const b = yield* Effect.forkChild(bridge.layout(manuscript, { ...view, width: 850 }))
          yield* Deferred.await(second)
          const current = yield* bridge.layout(manuscript, { ...view, width: 700 })
          yield* Deferred.succeed(waiting, undefined)
          expect(yield* Fiber.join(a)).toBeNull()
          expect(yield* Fiber.join(b)).toBeNull()
          for (let i = 0; i < 100; i++)
            expect(yield* bridge.layout(manuscript, { ...view, width: 700 })).toBe(current)
          expect(bridge.current.geometry).toBe(current)
          expect(bridge.current.failure).toBeNull()
          const failure = yield* Effect.flip(bridge.layout(manuscript, { ...view, width: 800 }))
          expect(failure.reason).toBe("stale or current")
          expect(bridge.current.failure).toBe(failure.reason)
          expect(bridge.current.geometry).toBeNull()
        }).pipe(Effect.provideService(Layout.Layout, fake))
      }),
    )
    expect(attempts).toEqual([1, 2, 3, 4])
    expect(quiescent).toEqual([3])
  })
})
