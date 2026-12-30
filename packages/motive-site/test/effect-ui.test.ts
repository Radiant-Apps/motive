// @vitest-environment happy-dom
import { Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { effectUiExplorables } from "../src/demos/EffectUiExplorables.js"
import { hydrate, openStream } from "../src/demos/effectUi/resilience.js"
import { runPlay, runScene } from "../src/demos/effectUi/testingBench.js"

const Lab = Html.component({
  name: "EffectUIExample",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view: (h) => h.main(effectUiExplorables.lifetimes.render(h, "lab")),
})
it("measures real shared and fresh subscriptions, receipts and the private interrupt", async () => {
  const scope = Scope.makeUnsafe()
  const host = document.createElement("div")
  document.body.append(host)
  try {
    const rendered = await Effect.runPromise(HtmlServer.renderToHtml(Lab, {}))
    host.innerHTML = rendered.html
    const root = await Effect.runPromise(
      HtmlHydrate.hydrateEffect(Lab, Effect.succeed({}), host, rendered.state).pipe(Scope.provide(scope)),
    )
    await Effect.runPromise(root.adopted)
    const contains = (expected: string) => expect.poll(() => host.textContent).toContain(expected)
    const click = async (label: string, expected: string) => {
      const button = [...host.querySelectorAll("button")].find((b) => b.textContent === label)
      expect(button?.disabled).toBe(false)
      button!.click()
      await contains(expected)
    }
    await contains("Active changes streams1")
    await contains("Empty · edits 0")
    await click("Resume", "Refused")
    await click("Assign Sam", "T-42: Sam")
    await contains("Handled #2")
    await click("Fresh registry", "Active changes streams2")
    await click("Shared registry", "Active changes streams1")
    await click("Unmount A", "Mount A")
    await contains("Active changes streams1")
    await click("Unmount B", "Active changes streams0")
    const resident = host.querySelector(".eui-ownership")
    expect([...resident!.querySelectorAll("span")].map((span) => span.textContent)).toEqual([
      "Resident Ticket #42",
      "Running",
      "seq #2",
      "Assigned",
    ])
    await click("Mount A", "T-42: Sam")
    await click('Add "billing"', "billing · edits 1")
    await click("Unmount C", "Interrupted")
    await click("Mount C", "Empty · edits 0")
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  }
})
it("confirms an equal projection, retries, expires and reopens at the floor", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openStream
        expect((yield* run("assign")).owner).toContain("Sam · present")
        const audit = yield* run("audit")
        expect(audit).toMatchObject({ floor: 3, frames: 1, opens: 1 })
        expect(audit.confirmation).toContain("0 extra stream frames")
        expect((yield* run("drop")).owner).toContain("waiting: true")
        const held = yield* run("15")
        expect(held.opens).toBeGreaterThan(1)
        expect(held.owner).toContain("Sam")
        expect((yield* run("offline")).assignedOffline).toBe(4)
        expect((yield* run("15")).owner).toContain("failure")
        const restored = yield* run("restore")
        expect(restored.owner).toContain("Ada")
        expect(restored.after).toBe(3)
        expect(restored.floor).toBe(4)
        expect(restored.confirmation).toBe("Last readAfter: seq #3 (0 extra stream frames)")
        yield* run("pause")
        expect((yield* run("drop")).owner).toContain("absent · waiting: true")
        expect((yield* run("30")).paused).toBe(true)
        yield* run("restore")
        const before = yield* run("resume")
        const revoked = yield* run("revoke")
        expect(revoked.opens).toBe(before.opens)
        expect(revoked.retriesAfterRevoke).toBe(0)
        expect(revoked.owner).toContain("AccessDenied")
        expect(revoked.status).toContain("AccessDenied")
      }),
    ),
  )
})
it.each(["advance", "fail", "denied"])(
  "adopts the server button and rechecks access on %s",
  async (action) => {
    const result = await Effect.runPromise(hydrate(action))
    expect(result).toMatchObject({
      after: 2,
      adopted: true,
      sameNode: action === "advance",
      opens: 1,
      frames: 1,
      serverSeq: 2,
      closed: true,
      serverBirths: 0,
      clientBirths: 1,
      text:
        action === "advance"
          ? "Ada"
          : action === "fail"
            ? "Unavailable · failure (RuntimeStopped)"
            : "Unavailable · failure (AccessDenied)",
    })
    expect(result.html).toContain("Sam")
    expect(result.checks > 0).toBe(action !== "fail")
    expect(result.commit).toBe(action === "advance" ? 3 : undefined)
  },
)
it("shows the actual command mismatch and pending-work failures", async () => {
  expect(await Effect.runPromise(runScene("scene"))).toMatchObject({ text: "Assign", failed: false })
  expect((await Effect.runPromise(runScene("absent"))).text).toBe("Inactive")
  expect((await Effect.runPromise(runScene("wrong"))).verdict).toContain("Wrong")
  expect(await Effect.runPromise(runPlay(false))).toMatchObject({
    text: "Assign → Pause → Inactive",
    pending: 0,
    failed: false,
  })
  expect((await Effect.runPromise(runPlay(true))).verdict).toContain("Pending UI work")
})
