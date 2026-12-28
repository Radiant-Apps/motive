// @vitest-environment happy-dom
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Deferred, Effect, Struct } from "effect"
import { expect, it } from "vitest"
import { buildLayoutRequest } from "../src/Diagram.js"
import { manuscript } from "./diagram-fixture.js"
import { position } from "./diagram-layout.js"
import { open } from "./diagram-start.js"

it("draws when the diagram measures itself before the view is listening", async () => {
  const page = await open()
  await page.measured()
  expect(page.stage.textContent).toBe("Laying out diagram…")
  page.start()
  await expect.poll(page.width).toBe("1200")
  expect(page.requests).toEqual([{ width: 1200, height: 800 }])
})

it("lays out only the latest size when the page is resized before the view is listening", async () => {
  const page = await open()
  await page.measured()
  page.resize(960, 540)
  page.start()
  await expect.poll(page.width).toBe("960")
  expect(page.requests).toEqual([{ width: 960, height: 540 }])
})

it.each(["before", "after"])("draws when it is mounted again %s the view is listening", async (order) => {
  const page = await open()
  await page.measured()
  page.container.remove()
  if (order === "after") page.start()
  await page.measured()
  document.body.append(page.container)
  await page.measured()
  page.start()
  await expect.poll(page.width).toBe("1200")
  page.container.remove()
  document.body.append(page.container)
  await page.measured()
  expect(page.width()).toBe("1200")
  expect(page.requests).toEqual([{ width: 1200, height: 800 }])
})

it("follows a size change while the first layout is running", async () => {
  const page = await open()
  await page.measured()
  const layouts = page.holdLayouts()
  page.start()
  await expect.poll(() => page.requests.length).toBe(1)
  page.resize(960, 540)
  await expect.poll(() => page.requests.length).toBe(2)
  Deferred.doneUnsafe(layouts, Effect.void)
  await expect.poll(page.width).toBe("960")
  expect(page.requests).toHaveLength(2)
})

it("draws a supplied layout at the detail its zoom needs", async () => {
  const layout = position(buildLayoutRequest(manuscript, { width: 1200, height: 800 }, 1))
  const page = await open({ layout })
  await page.measured()
  page.start()
  await expect.poll(() => page.drawing()?.getAttribute("data-lod")).toBe("mid")
  expect(page.requests).toEqual([])
})

it("draws a readable chart at the current size after one it could not read", async () => {
  const { root } = manuscript
  const anatomy = new ReadModel.StateAnatomy(Struct.assign(root.anatomy, { initialPaths: ["Missing"] }))
  const unreadable = new ReadModel.StatechartReadModel(
    Struct.assign(manuscript, { root: new ReadModel.StateFact(Struct.assign(root, { anatomy })) }),
  )
  const page = await open({ model: unreadable })
  page.start()
  await page.measured()
  expect(page.stage.textContent).toContain("Cannot resolve this chart")
  page.change({ model: manuscript })
  await expect.poll(page.width).toBe("1200")
  page.change({ model: unreadable })
  await expect.poll(page.drawing).toBeNull()
  page.resize(960, 540)
  page.change({ model: manuscript })
  await expect.poll(page.width).toBe("960")
})
