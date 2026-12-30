// @vitest-environment happy-dom
import { Deferred, Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { button, instruments, type Draw } from "../src/demos/scopedInstrument.js"

const draw =
  (text: string): Draw =>
  (h) =>
    h.div.children(h.output(text), button(h, "next", "Next"), button(h, "last", "Last"))

async function mount(...blocked: string[]) {
  const gates = new Map(blocked.map((key) => [key, Deferred.makeUnsafe<void>()]))
  const calls: string[] = []
  const sessions: Array<(action: string) => Effect.Effect<void>> = []
  const instrument = instruments("Test", "test", "probe", "")
  const panel = instrument(
    "probe",
    "Probe",
    () => draw("preview"),
    (notify) =>
      Effect.sync(() => {
        const generation = sessions.push(notify)
        return Effect.fnUntraced(function* (action: string) {
          const key = generation + ":" + action
          calls.push(key)
          const gate = gates.get(key)
          if (gate) yield* Deferred.await(gate)
          return draw(key)
        })
      }),
  )
  const Lab = Html.component({ name: "TestLab", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: () => null,
    view: (h) => panel.render(h, "probe"),
  })
  const scope = Scope.makeUnsafe()
  const host = document.createElement("div")
  document.body.append(host)
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const page = await Effect.runPromise(HtmlServer.renderToHtml(Lab, {}))
  host.innerHTML = page.html
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Lab, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  const output = () => host.querySelector("output")?.textContent
  await expect.poll(output).toBe("1:start")
  return {
    calls,
    output,
    busy: () => host.querySelector("[aria-busy]")?.getAttribute("aria-busy"),
    click: (action: string) =>
      host.querySelector<HTMLButtonElement>('[data-command="' + action + '"]')!.click(),
    notify: (action: string) => Effect.runPromise(sessions[0]!(action)),
    release: (key: string) => Effect.runPromise(Deferred.succeed(gates.get(key)!, undefined)),
  }
}

it("accepts clicks on a newly drawn panel and stays busy through the last queued click", async () => {
  const { click, output, busy, release, calls } = await mount("1:last")
  click("next")
  await expect.poll(output).toBe("1:next")
  expect(busy()).toBe("false")
  click("next")
  click("last")
  await expect.poll(() => calls.at(-1)).toBe("1:last")
  expect(busy()).toBe("true")
  await release("1:last")
  await expect.poll(output).toBe("1:last")
  expect(busy()).toBe("false")
  expect(calls).toEqual(["1:start", "1:next", "1:next", "1:last"])
})

it("waits for inbox space and never counts a notification as a click completion", async () => {
  const { notify, click, output, busy, release, calls } = await mount("1:hold", "1:next")
  await notify("hold")
  await expect.poll(() => calls.at(-1)).toBe("1:hold")
  for (const action of ["typed", "released", "refresh"]) await notify(action)
  click("next")
  await expect.poll(busy).toBe("true")
  await release("1:hold")
  await expect.poll(output).toBe("1:refresh")
  expect(busy()).toBe("true")
  await release("1:next")
  await expect.poll(output).toBe("1:next")
  expect(busy()).toBe("false")
  expect(calls).toEqual(["1:start", "1:hold", "1:typed", "1:released", "1:refresh", "1:next"])
})

it("discards old work and late notifications when Reset starts a new session", async () => {
  const { notify, click, output, busy, release, calls } = await mount("1:next", "2:start")
  click("next")
  await expect.poll(() => calls.at(-1)).toBe("1:next")
  for (const action of ["typed", "released", "refresh"]) await notify(action)
  click("last")
  click("Reset")
  await expect.poll(() => calls.at(-1)).toBe("2:start")
  await release("1:next")
  await notify("released")
  expect(output()).toBe("preview")
  expect(busy()).toBe("true")
  click("next")
  await release("2:start")
  await expect.poll(output).toBe("2:next")
  expect(busy()).toBe("false")
  expect(calls).toEqual(["1:start", "1:next", "2:start", "2:next"])
})
