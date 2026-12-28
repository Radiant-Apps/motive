import assert from "node:assert/strict"
import { soon } from "./chromium-wait.ts"

/** JSON returned by the two Workbench pages over DevTools. */
export interface Evidence {
  head: {
    chartName: string
    instanceId: string
    status: string
    seq: number
    head: {
      status: string
      states: Record<string, unknown>
      work: Record<string, { single: { deadline: number; revision: number } }>
    }
  }
  steps: { seq: number; occurredAt: number; event: { _tag: string } }[]
  snapshot: {
    seq: number
    configuration: string[]
    chartName: string
    instanceId: string
    status: string
    states: { _tag: string; note?: string; assignee?: string; samples?: number }[]
  }
}

interface UI {
  evaluate: (expression: string) => Promise<unknown>
  frames: () => Promise<unknown>
  rect: (selector: string) => Promise<DOMRectReadOnly>
  mouse: (
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    point: { x: number; y: number },
  ) => Promise<unknown>
  click: (selector: string) => Promise<unknown>
  key: (key: string) => Promise<unknown>
  viewport: (width: number, height: number, polarity: string) => Promise<unknown>
  wait: (expression: string) => Promise<unknown>
}

// A button center can be several pixels away from its title. Use the actual
// transformed SVG text, including when the browser hits a neighbor's halo.
export async function clickGlyph(ui: UI, label: string, id: string) {
  const selector = id.startsWith("state:")
    ? '[data-state="' + id + '"] > text'
    : '[data-edge-label="' + id + '"] > text'
  const target = "document.querySelector(" + JSON.stringify(selector) + ")"
  await soon(async () => assert.equal(await ui.evaluate(target + "?.textContent"), label, id))
  await ui.evaluate(target + '.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"})')
  await ui.frames()
  const { x, y, width, height } = await ui.rect(selector)
  const center = { x: x + width / 2, y: y + height / 2 }
  await ui.mouse("mouseMoved", center)
  await ui.mouse("mousePressed", center)
  await ui.mouse("mouseReleased", center)
  await ui.frames()
}

export async function checkMobileInspector(ui: UI) {
  const visible = (selector: string) =>
    ui.evaluate("document.querySelector(" + JSON.stringify(selector) + ").checkVisibility()")
  await ui.viewport(390, 844, "dark")
  await soon(async () => {
    const toolbar = await ui.rect(".mw-canvas [data-toolbar]")
    const tools = await ui.rect(".mw-canvas [data-tools]")
    assert(tools.height >= 24 && toolbar.height <= 24, "Fit the diagram controls in one touch row")
    assert(tools.left >= toolbar.left && tools.right <= toolbar.right)
    if (!(await visible(".mw-canvas [data-heading]"))) {
      const offset = tools.left + tools.width / 2 - (toolbar.left + toolbar.width / 2)
      assert(Math.abs(offset) < 1, "Center the diagram controls when the chart name is hidden")
    }
  })
  await ui.viewport(320, 700, "light")
  const steps = ".mw-pane-switch button:first-child"
  const inspector = ".mw-pane-switch button:last-child"
  await soon(async () => {
    assert(await visible(".mw-diary"))
    assert.equal(await visible(".mw-side"), false)
  })
  await ui.click(inspector)
  await soon(async () => {
    assert.equal(await visible(".mw-diary"), false)
    assert(await visible(".mw-side"))
    assert.deepEqual(
      await ui.evaluate(
        '[...document.querySelectorAll(".mw-tabs button")].map(b=>b.textContent.split(" ")[0])',
      ),
      ["State", "Diff", "JSON", "Lint"],
    )
  })
  await ui.click(steps)
  const hits: Record<string, unknown> = {}
  for (const [label, id] of [
    ["Monitoring", "state:Active.Work.Monitoring"],
    ["Annotate", "transition:Active.Work.Monitoring#0"],
    ["SLA", "state:Active.SLA"],
  ] as const) {
    await clickGlyph(ui, label, id)
    await ui.wait('!!document.querySelector(".mw-anatomy .mw-bar code")')
    await soon(async () => {
      assert(await visible(".mw-anatomy"))
      hits[label] = await ui.evaluate('document.querySelector(".mw-anatomy .mw-bar code").textContent')
      assert.equal(hits[label], id, label)
    })
    await ui.key("Escape")
    await ui.wait('!document.querySelector(".mw-anatomy")')
    await soon(async () => assert(await visible(".mw-diary")))
  }
  return hits
}
