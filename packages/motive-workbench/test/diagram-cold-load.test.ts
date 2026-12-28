// @vitest-environment happy-dom
import { expect, it } from "vitest"
import { hostTag } from "../src/diagram/Interaction.js"
import { open } from "./diagram-start.js"

// A document defines the element once, so this case has a file to itself.
it("draws when the engine is ready after the first page load", async () => {
  expect(customElements.get(hostTag)).toBeUndefined()
  const page = await open()
  await page.measured()
  page.start()
  await expect.poll(page.width).toBe("1200")
  expect(page.container.querySelector("[data-stage]")).toBe(page.stage)
  expect(page.requests).toEqual([{ width: 1200, height: 800 }])
})
