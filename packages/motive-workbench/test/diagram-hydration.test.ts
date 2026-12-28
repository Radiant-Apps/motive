// @vitest-environment happy-dom
import * as Layout from "@radiantops/motive-ui/Layout"
import { Effect, Exit, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import type { BrushHighlight, DiagramCameraState, DiagramProps } from "../src/Contracts.js"
import { onLayoutQuiescent, StatechartDiagram } from "../src/Diagram.js"
import { manuscript, witness } from "./diagram-fixture.js"
import { layoutService, position } from "./diagram-layout.js"

async function mount(service?: Layout.Service) {
  const container = document.createElement("main")
  document.body.append(container)
  const scope = await Effect.runPromise(Scope.make())
  const opened: string[] = []
  const focused: (string | null)[] = []
  const cameras: DiagramCameraState[] = []
  const brushes: BrushHighlight[] = []
  const ready: number[] = []
  const remove = onLayoutQuiescent(container, (result) => ready.push(result.generation.value))
  onTestFinished(async () => {
    remove()
    await Effect.runPromise(Scope.close(scope, Exit.void))
    container.remove()
  })
  let props: DiagramProps = {
    model: manuscript,
    layout: null,
    motion: "reduced",
    onFocus: (id) => focused.push(id),
    onOpenAnatomy: (id) => opened.push(id),
    onBrushChange: (brush) => brushes.push(brush),
    onCameraChange: (camera) => cameras.push(camera),
  }
  function element(selector: string) {
    const item = container.querySelector<HTMLElement>(selector)
    if (!item) throw new Error("Missing " + selector)
    return item
  }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(StatechartDiagram, props))
  expect(page.failures).toEqual([])
  container.innerHTML = page.html
  const stage = element("[data-stage]")
  // The test DOM implements events but has no CSS layout engine.
  let stageSize = { width: 1200, height: 800 }
  let layoutReads = 0
  Object.defineProperties(stage, {
    clientWidth: {
      configurable: true,
      get() {
        layoutReads += 1
        return stageSize.width
      },
    },
    clientHeight: {
      configurable: true,
      get() {
        layoutReads += 1
        return stageSize.height
      },
    },
  })
  const hydrate = HtmlHydrate.hydrateEffect(StatechartDiagram, props, container, page.state).pipe(
    Scope.provide(scope),
  )
  const root = await Effect.runPromise(
    service ? hydrate.pipe(Effect.provideService(Layout.Layout, service)) : hydrate,
  )
  await Effect.runPromise(root.adopted)
  expect(element("[data-stage]")).toBe(stage)
  function change(patch: Partial<DiagramProps>) {
    props = { ...props, ...patch }
    root.setProps(props)
  }
  function setStageSize(width: number, height: number) {
    stageSize = { width, height }
    window.dispatchEvent(new Event("resize"))
  }
  function key(key: string) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    document.activeElement?.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }
  return {
    opened,
    focused,
    cameras,
    brushes,
    ready,
    element,
    stage,
    change,
    setStageSize,
    reads: () => layoutReads,
    key,
  }
}

it("adopts the stage, follows document order and links hover, focus and external brushes in place", async () => {
  const requests: number[] = []
  const service = layoutService((request) =>
    Effect.sync(() => {
      requests.push(request.generation.value)
      return position(request)
    }),
  )
  const { opened, focused, cameras, brushes, ready, element, stage, change, setStageSize, reads, key } =
    await mount(service)
  await expect.poll(() => ready, { timeout: 5000 }).toEqual([1])
  const svg = () => stage.querySelector("svg[data-motive-diagram]")
  expect(svg()?.getAttribute("width")).toBe("1200")
  expect(svg()?.getAttribute("height")).toBe("800")
  const items = [...stage.querySelectorAll<HTMLButtonElement>("[data-anchor]")]
  expect(items).toHaveLength(20)
  // One item takes Tab. The arrow keys reach the others.
  const stops = () => items.filter((item) => item.tabIndex === 0).map((item) => item.dataset.anchor)
  expect(stops()).toEqual(["state:"])
  change({ focusedId: "transition:Draft#1" })
  await expect.poll(stops, { timeout: 5000 }).toEqual(["transition:Draft#1"])
  change({ focusedId: "state:Gone" })
  await expect.poll(stops, { timeout: 5000 }).toEqual(["state:"])
  change({ focusedId: null })
  stage.focus()
  for (const [stroke, index] of [
    ["Home", 0],
    ["ArrowDown", 1],
    ["ArrowRight", 2],
    ["ArrowLeft", 1],
    ["ArrowUp", 0],
    ["End", 19],
    ["Home", 0],
  ] as const) {
    key(stroke)
    const item = items[index]
    expect(document.activeElement).toBe(item)
    expect(focused.at(-1)).toBe(item?.dataset.anchor)
  }
  key("Enter")
  key(" ")
  expect(opened).toEqual(["state:", "state:"])
  key("Escape")
  expect(document.activeElement).toBe(stage)
  expect(focused.at(-1)).toBeNull()
  expect(brushes.at(-1)).toEqual({})
  const id = "transition:Draft#1"
  const route = element('[data-anchor="transition:Draft#1"]')
  route.focus()
  expect(brushes.at(-1)).toEqual({ hoveredTransitionId: id })
  route.blur()
  expect(brushes.at(-1)).toEqual({})
  route.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
  expect(brushes.at(-1)).toEqual({ hoveredTransitionId: id })
  stage.dispatchEvent(new PointerEvent("pointerleave"))
  expect(brushes.at(-1)).toEqual({})
  change({ brush: { hoveredStateId: "state:Draft" } })
  const level = () => element('[data-route="transition:Draft#1"]').dataset.emphasis
  await expect.poll(level, { timeout: 5000 }).toBe("linked")
  change({ brush: { hoveredTransitionId: id } })
  await expect.poll(level, { timeout: 5000 }).toBe("primary")
  expect(element('[data-state="state:Draft"]').dataset.emphasis).toBe("linked")
  const count = cameras.length
  const toggle = element("[data-legend-toggle]")
  toggle.click()
  await expect.poll(() => toggle.getAttribute("aria-expanded"), { timeout: 5000 }).toBe("true")
  expect(element("[data-legend]").hidden).toBe(false)
  toggle.click()
  await expect.poll(() => element("[data-legend]").hidden, { timeout: 5000 }).toBe(true)
  expect(cameras).toHaveLength(count)
  stage.focus()
  const zoom = () => element('[role="status"][aria-live="polite"]').textContent
  const initial = zoom()
  key("+")
  expect(zoom()).not.toBe(initial)
  expect(cameras).toHaveLength(count + 1)
  expect(element("[data-motive-chart]").hasAttribute("data-moving")).toBe(false)
  key("-")
  expect(zoom()).toBe(initial)
  key("0")
  expect(zoom()).toBe(initial)
  const evidence = await Effect.runPromise(witness)
  const readsBeforeScrub = reads()
  for (const signals of evidence.frames) {
    change({ signals, paintMode: "observed", temporalIndex: evidence.temporalIndex, brush: {} })
    await Promise.resolve()
  }
  await expect
    .poll(() => element('[data-state="state:Review.Legal"]').dataset.visits, { timeout: 5000 })
    .toBe("×14")
  expect(reads()).toBe(readsBeforeScrub)
  expect(requests).toEqual([1])
  expect(ready).toEqual([1])
  expect(element('[data-anchor="transition:Draft#1"]')).toBe(route)
  setStageSize(960, 540)
  await expect.poll(() => ready, { timeout: 5000 }).toEqual([1, 2])
  expect(svg()?.getAttribute("width")).toBe("960")
  expect(svg()?.getAttribute("height")).toBe("540")
})

it("reports an unavailable live layout in place and never calls the ready hook", async () => {
  const { stage, ready } = await mount()
  await expect
    .poll(() => stage.querySelector("[role=alert]")?.textContent, { timeout: 5000 })
    .toContain("Layout.Layout")
  expect(ready).toEqual([])
  expect(stage.getAttribute("aria-busy")).toBe("false")
})

it("switches presentation modes without losing listeners or reporting rejected geometry", async () => {
  const results: Layout.LayoutResult[] = []
  const service = layoutService((request) =>
    Effect.sync(() => {
      const measured = position(request)
      results.push(measured)
      return measured
    }),
  )
  const { stage, change, element, key, ready } = await mount(service)
  await expect.poll(() => ready.length, { timeout: 5000 }).toBe(1)
  const first = results[0]
  if (!first) throw new Error("No first layout")
  change({ viewportMode: "overview" })
  await expect.poll(() => stage.querySelectorAll("button").length, { timeout: 5000 }).toBe(0)
  expect(stage.hasAttribute("tabindex")).toBe(false)
  expect(element("[data-camera]").getAttribute("transform")).toContain("scale(")
  change({ viewportMode: "inline" })
  await expect
    .poll(() => stage.querySelector("svg")?.getAttribute("viewBox"), { timeout: 5000 })
    .toBe("0 0 900 1600")
  expect(stage.querySelector("svg")?.getAttribute("width")).toBe("900")
  expect(stage.querySelector("svg")?.getAttribute("height")).toBe("1600")
  await expect.poll(() => results.length, { timeout: 5000 }).toBe(2)
  await expect.poll(() => ready.at(-1), { timeout: 5000 }).toBe(2)
  change({ viewportMode: "viewport", layout: first })
  await expect.poll(() => stage.querySelectorAll("[data-anchor]").length, { timeout: 5000 }).toBe(20)
  expect(stage.querySelector("svg")?.getAttribute("width")).toBe("1200")
  expect(stage.querySelector("svg")?.getAttribute("height")).toBe("800")
  expect(element("[data-stage]")).toBe(stage)
  stage.focus()
  key("End")
  expect(document.activeElement?.getAttribute("data-anchor")).toBe("state:Rejected")
  const count = ready.length
  const { decision, contentSize, ports, labels, transitions, generation, nodes } = first
  change({
    layout: new Layout.LayoutResult({
      decision,
      contentSize,
      ports,
      labels,
      transitions,
      generation,
      nodes,
      anatomySignature: "wrong",
    }),
  })
  await expect
    .poll(() => stage.querySelector("[role=alert]")?.textContent)
    .toContain("Layout does not match")
  expect(ready).toHaveLength(count)
  change({ layout: first })
  await expect.poll(() => ready.length).toBe(count + 1)
  expect(element("[data-camera]").getAttribute("transform")).toContain("scale(")
  expect(results).toHaveLength(2)
})
