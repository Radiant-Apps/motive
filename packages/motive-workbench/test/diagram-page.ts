import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import * as Layout from "@radiantops/motive-ui/Layout"
import { Effect, Exit, ManagedRuntime, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import type {
  BrushHighlight,
  DiagramCameraState,
  DiagramPaintMode,
  DiagramProps,
  ResolvedPolarity,
} from "@radiantops/motive-workbench/Contracts"
import * as Diagram from "@radiantops/motive-workbench/Diagram"
import { themeCss } from "@radiantops/motive-workbench/Theme"
import { lamps } from "./diagram-lamp.js"
import { recovery } from "./diagram-recovery.js"
import {
  branchRows,
  edited,
  escalatedRow,
  foreignRow,
  gate,
  loan,
  observed,
  selfRow,
  session,
  signalsOf,
} from "./branches-fixture.js"
import { witness } from "./diagram-fixture.js"

const styles = `
html, body { margin:0; height:100%; }
body { box-sizing:border-box; padding:22px; background:var(--motive-surface-inset); }
main { height:100%; display:grid; grid-template-rows:minmax(0,1fr) auto; border:1px solid var(--motive-hairline); border-radius:var(--motive-radius-outer); overflow:hidden; box-sizing:border-box; background:var(--motive-surface); }
#example { min-height:0; min-width:0; }
footer, .modes, .step { display:flex; align-items:center; }
footer { border-top:1px solid var(--motive-hairline); padding:7px 15px; justify-content:space-between; flex-wrap:wrap; gap:8px; }
.step { gap:10px; color:var(--motive-muted); font-size:12px; }
.step code { font:560 12px var(--motive-font-mono); color:var(--motive-accent); }
.modes { padding:2px; border-radius:7px; background:var(--motive-surface-subtle); border:1px solid var(--motive-hairline); }
.modes button { height:25px; padding:0 11px; border:0; color:var(--motive-muted); background:none; border-radius:4px; font:520 12px/1 var(--motive-font-sans); cursor:pointer; }
.modes button:hover { color:var(--motive-ink); }
.modes [aria-pressed="true"] { color:var(--motive-ink); background:var(--motive-surface-raised); box-shadow:0 1px 2px var(--motive-hairline); }
@media(max-width:620px) {
  body { padding:8px; }
  footer { padding:8px; }
  .modes button { padding-inline:8px; }
}
`
const shell = `<main>
  <div id="example"></div>
  <footer>
    <div class="step"><span></span><code></code></div>
    <div class="modes" role="group" aria-label="Paint">
      <button id="model" aria-pressed="false">Model</button>
      <button id="observed" aria-pressed="true">Observed</button>
    </div>
  </footer>
</main>`

function element(selector: string) {
  const match = document.querySelector<HTMLElement>(selector)
  if (!match) throw new Error("Missing " + selector)
  return match
}
const tick = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
const settled = async () => {
  await tick()
  await tick()
}

async function acquire() {
  const runtime = ManagedRuntime.make(LayoutElkjs.layer)
  const provider = await runtime.runPromise(Layout.Layout)
  const evidence = await runtime.runPromise(witness)
  const scope = await runtime.runPromise(Scope.make())
  const style = document.createElement("style")
  style.textContent = themeCss + styles
  document.head.append(style)
  document.body.dataset.motiveTheme = "light"
  document.body.innerHTML = shell
  element(".step span").textContent =
    `Step ${evidence.selected.identity.seq} of ${evidence.temporalIndex.coherentHeadSeq}`
  element(".step code").textContent = evidence.selected.event.event._tag
  const container = element("#example")
  const requests: number[] = []
  const accepted: number[] = []
  const delivered: number[] = []
  const opened: string[] = []
  const focused: (string | null)[] = []
  const brushed: BrushHighlight[] = []
  let layout: Layout.LayoutResult | undefined
  let camera: DiagramCameraState | undefined
  let cameraUpdates = 0
  let next: "success" | "failure" | undefined
  const held = new Map<number, () => void>()
  const service = Layout.Layout.of({
    dispose: provider.dispose,
    layout: (request) =>
      Effect.gen(function* () {
        const n = request.generation.value
        requests.push(n)
        const defer = next
        next = undefined
        const value = yield* provider.layout(request)
        if (defer) {
          yield* Effect.promise(() => new Promise<void>((resolve) => held.set(n, resolve)))
          held.delete(n)
        }
        delivered.push(n)
        if (defer === "failure")
          return yield* new Layout.LayoutFailed({
            generation: request.generation,
            reason: "Superseded layout failed",
          })
        return value
      }),
  })
  const off = Diagram.onLayoutQuiescent(container, (result) => {
    layout = result
    accepted.push(result.generation.value)
  })
  let props: DiagramProps = {
    model: evidence.model,
    signals: evidence.signals,
    temporalIndex: evidence.temporalIndex,
    layout: null,
    polarity: "light",
    paintMode: "observed",
    onFocus: (id) => {
      focused.push(id)
    },
    onOpenAnatomy: (id) => {
      opened.push(id)
    },
    onBrushChange: (brush) => {
      brushed.push(brush)
      change({ brush })
    },
    onCameraChange: (value) => {
      camera = value
      cameraUpdates++
    },
  }
  const page = await runtime.runPromise(HtmlServer.renderToHtml(Diagram.StatechartDiagram, props))
  if (page.failures.length) throw new Error(String(page.failures[0]?.cause))
  container.innerHTML = page.html
  const original = element("[data-stage]")
  const root = await runtime.runPromise(
    HtmlHydrate.hydrateEffect(Diagram.StatechartDiagram, props, container, page.state).pipe(
      Effect.provideService(Layout.Layout, service),
      Scope.provide(scope),
    ),
  )
  await runtime.runPromise(root.adopted)
  const adopted = original === container.querySelector("[data-stage]")
  const stage = element("[data-stage]")
  const captures: number[] = []
  const lost: number[] = []
  stage.addEventListener("gotpointercapture", (event) => captures.push(event.pointerId))
  stage.addEventListener("lostpointercapture", (event) => lost.push(event.pointerId))
  function change(patch: Partial<DiagramProps>) {
    props = { ...props, ...patch }
    root.setProps(props)
  }
  function mode(paintMode: DiagramPaintMode) {
    element("#model").setAttribute("aria-pressed", String(paintMode === "model"))
    element("#observed").setAttribute("aria-pressed", String(paintMode === "observed"))
    change({ paintMode })
  }
  element("#model").onclick = () => mode("model")
  element("#observed").onclick = () => mode("observed")
  function report() {
    const view = { width: stage.clientWidth, height: stage.clientHeight }
    return {
      adopted,
      view,
      requests,
      accepted,
      delivered,
      held: [...held.keys()],
      camera,
      cameraUpdates,
      opened,
      focused,
      brushed,
      captures,
      lost,
      moving: container.querySelector("[data-moving]") !== null,
      generation: layout?.generation.value,
      direction: layout?.decision.direction,
      lod: stage.querySelector("svg")?.dataset.lod,
      alert: container.querySelector("[role=alert]")?.textContent,
      zoom: container.querySelector("[data-zoom-live]")?.textContent,
      focus: document.activeElement?.getAttribute("data-anchor"),
      active: stage.querySelectorAll('[data-state][data-active="true"]').length,
    }
  }
  // Measure the work through the DOM commit and a forced layout read. Waiting
  // for the next slot, the compositor and CDP round trips are outside it.
  async function benchmark() {
    const draft = element('article[data-state-path="Draft"]')
    const layer = stage.querySelector<SVGGElement>("[data-camera]")
    if (!layer) throw new Error("No live camera to benchmark")
    const scrub: number[] = []
    const pan: number[] = []
    const period = 1000 / 120
    const warmup = 12
    const total = 120
    const start = performance.now()
    for (let i = 0; i < total + warmup; i++) {
      const deadline = start + i * period
      const wait = deadline - performance.now()
      if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait))
      const was = draft.dataset.active
      const frame = evidence.frames[was === "true" ? 2 : 0]
      if (!frame) throw new Error("Missing scrub evidence")
      const committed = new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          if (draft.dataset.active === was) return
          observer.disconnect()
          resolve()
        })
        observer.observe(draft, { attributes: true, attributeFilter: ["data-active"] })
      })
      const a = performance.now()
      change({ signals: frame })
      await committed
      const before = layer.getScreenCTM()
      const b = performance.now()
      stage.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaX: i % 2 ? 1.25 : -1.25,
          deltaY: 0,
        }),
      )
      const after = layer.getScreenCTM()
      const c = performance.now()
      if (!before || !after || Math.abs(after.e - before.e) < 1)
        throw new Error("Pan did not move the scene")
      if (i >= warmup) {
        scrub.push(b - a)
        pan.push(c - b)
      }
    }
    const duration = performance.now() - start
    const p95 = (values: number[]) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
    return { samples: total, period, duration, scrub: p95(scrub), pan: p95(pan) }
  }
  const beats: DiagramProps[] = []
  async function prepareLamps() {
    element("footer").style.display = "none"
    await settled()
    for (const [i, model] of lamps.entries()) {
      const request = Diagram.buildLayoutRequest(
        model,
        { width: stage.clientWidth, height: stage.clientHeight },
        101 + i,
      )
      const result = await runtime.runPromise(provider.layout(request))
      beats.push({
        model,
        layout: result,
        signals: Diagram.initialSignals(Diagram.anatomyFor(model).index),
        paintMode: "model",
        presentation: "live",
        motion: "full",
        continuity: "authored",
        brush: {},
      })
    }
    change({ ...beats[0], continuity: "none", polarity: "light" })
    await settled()
  }
  function pose() {
    const rect = (state: Element) => {
      const body = state.querySelector(':scope > rect:not([fill="none"])')!
      const value = (key: string) => Number(body.getAttribute(key))
      return [value("x"), value("y"), value("width"), value("height"), value("rx")] as const
    }
    const root = element('[data-state="state:"]')
    const group =
      stage.querySelector<SVGGElement>('[data-state="state:Dimmed"],[data-state="state:On.Dimmed"]') ??
      element("[data-state]")
    const box = group.querySelector("[data-node-hit]")!
    const transitions = [...stage.querySelectorAll<SVGGElement>('[data-route^="transition:"]')]
    const wire = (label: string) => {
      const edge = transitions.find((e) => e.querySelector("text")?.textContent === label)
      if (!edge) return
      return {
        path: edge.querySelector("path")?.getAttribute("d"),
        arrow: edge.querySelector("[data-arrow]")?.getAttribute("d"),
        label: ["x", "y"].map((key) => Number(edge.querySelector("text")?.getAttribute(key))),
      }
    }
    const scene = stage.querySelector<SVGGElement>("[data-diagram-scene]")
    const exits = stage.querySelector<SVGGElement>("[data-diagram-exits]")
    const bounds = scene?.getBoundingClientRect()
    const view = stage.getBoundingClientRect()
    const ghosts = [...stage.querySelectorAll<SVGElement>("[data-diagram-exit-ghost]")]
    return {
      host: stage === container.querySelector("[data-stage]"),
      busy: container.querySelector("[data-diagram-morphing]") !== null,
      moving: container.querySelector("[data-moving]") !== null,
      camera,
      accepted: accepted.at(-1),
      count: accepted.length,
      state: group.dataset.state,
      root: rect(root),
      children: [...stage.querySelectorAll<SVGElement>('[data-state]:not([data-state="state:"])')].map(
        (child) => ({ box: rect(child), opacity: Number(child.style.opacity || 1) }),
      ),
      shell: stage.querySelector("[data-diagram-shell]")?.childElementCount ?? 0,
      coords: ["x", "y", "width", "height"].map((k) => Number(box.getAttribute(k))),
      ...wire("SwitchOn"),
      brighten: wire("Brighten"),
      wires: transitions
        .filter((e) => getComputedStyle(e).opacity !== "0")
        .map((e) => e.querySelector("text")?.textContent ?? "")
        .sort((a, b) => a.localeCompare(b)),
      dots: [...stage.querySelectorAll<SVGGElement>('[data-routing="initial"]')].filter(
        (e) => getComputedStyle(e).opacity !== "0" && e.querySelector("circle"),
      ).length,
      opacity: Number(scene?.style.opacity || 1),
      scale: scene?.style.transform,
      exitOpacity: exits?.firstChild ? Number(exits.style.opacity || 1) : 0,
      fitted:
        bounds &&
        bounds.left >= view.left &&
        bounds.right <= view.right &&
        bounds.top >= view.top &&
        bounds.bottom <= view.bottom,
      bright: stage.querySelector<SVGElement>('[data-state$="Bright"]')?.style.opacity,
      ghosts: ghosts.length,
      inert: ghosts.every(
        (g) => g.getAttribute("aria-hidden") === "true" && g.style.pointerEvents === "none",
      ),
      animations: stage.getAnimations({ subtree: true }).length,
    }
  }
  function beat(index: number, patch: Partial<DiagramProps> = {}) {
    const before = pose()
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect()
        queueMicrotask(() => resolve({ before, first: pose() }))
      })
      observer.observe(stage, { childList: true, attributes: true, subtree: true })
      change({ ...beats[index], ...patch })
    })
  }
  async function prepareBranches() {
    element("footer").style.display = "none"
    await settled()
    const rows = await runtime.runPromise(branchRows)
    const temporalIndex = await runtime.runPromise(observed)
    const view = { width: stage.clientWidth, height: stage.clientHeight }
    const place = (model: typeof loan, generation: number) =>
      runtime.runPromise(provider.layout(Diagram.buildLayoutRequest(model, view, generation)))
    const shared = { brush: {}, continuity: "none", motion: "reduced", presentation: "live" } as const
    const drawn = { ...shared, model: loan, layout: await place(loan, 201), paintMode: "model" } as const
    branchFrames.push(...rows.map((row) => ({ ...drawn, signals: signalsOf(loan, row) })), {
      ...drawn,
      signals: null,
      temporalIndex,
      paintMode: "observed",
    })
    for (const [model, row] of [
      [edited, foreignRow],
      [gate, selfRow],
      [session, escalatedRow],
    ] as const)
      branchFrames.push({
        ...drawn,
        model,
        layout: await place(model, 201 + branchFrames.length),
        signals: signalsOf(model, await runtime.runPromise(row)),
      })
  }
  /** The branch and the state at the tip of an arrow, from the layout alone. */
  function arrowEnd(layout: Layout.LayoutResult, route: string | undefined, arrow: Element) {
    const [x, y] = arrow.getAttribute("d")!.split(" L")[1]!.split(" ").map(Number)
    const near = (a: number, b: number) => Math.abs(a - b) < 0.1
    const section = layout.transitions
      .find(({ transitionId }) => transitionId.value === route)
      ?.sections.find(({ terminal, end }) => terminal && near(end.x, x!) && near(end.y, y!))
    const [node] = layout.nodes
      .filter(({ bounds: b }) => {
        const beside = x! >= b.x - 1 && x! <= b.x + b.width + 1 && y! >= b.y - 1 && y! <= b.y + b.height + 1
        const gaps = [x! - b.x, x! - b.x - b.width, y! - b.y, y! - b.y - b.height]
        return beside && Math.min(...gaps.map(Math.abs)) < 2
      })
      .sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)
    return section?.branchId.value.split(":")[1] + " " + node?.id.value
  }
  const branchFrames: DiagramProps[] = []
  async function branches(index: number, polarity: ResolvedPolarity, hovered?: string) {
    const frame = branchFrames[index]!
    document.body.dataset.motiveTheme = polarity
    change({
      ...frame,
      polarity,
      ...(hovered !== undefined && { brush: { hoveredTransitionId: hovered } }),
    })
    await settled()
    return Object.fromEntries(
      [...stage.querySelectorAll<SVGElement>('[data-route][data-executed="true"]')].map((route) => [
        route.dataset.route,
        [...route.querySelectorAll('[data-arrow="executed"]')].map((arrow) =>
          arrowEnd(frame.layout!, route.dataset.route, arrow),
        ),
      ]),
    )
  }
  return {
    prepareLamps,
    showRecovery: () =>
      change({
        model: recovery("retain"),
        layout: null,
        signals: null,
        paintMode: "model",
        motion: "reduced",
      }),
    prepareBranches,
    branches,
    beat,
    pose,
    async layout() {
      await document.fonts.ready
      await settled()
      const limit = performance.now() + 6000
      while (!layout || layout.generation.value !== root.model()?.layout.generation) {
        const failure = container.querySelector("[role=alert]")?.textContent
        if (failure || performance.now() >= limit)
          throw new Error(JSON.stringify({ failure, report: report(), frame: root.model() }))
        await tick()
      }
      await settled()
      return report()
    },
    async polarity(polarity: ResolvedPolarity) {
      document.body.dataset.motiveTheme = polarity
      change({ polarity })
      await settled()
    },
    mode,
    change,
    report,
    settled,
    benchmark,
    hold: (outcome: "failure" | "success") => {
      next = outcome
    },
    release: (generation: number) => held.get(generation)?.(),
    scrub: (step: number) => change({ signals: evidence.frames[step - 1] ?? null }),
    async close() {
      off()
      await runtime.runPromise(Scope.close(scope, Exit.void))
      await runtime.dispose()
    },
  }
}

export type DiagramService = Awaited<ReturnType<typeof acquire>>
Object.assign(window, { acquire })
