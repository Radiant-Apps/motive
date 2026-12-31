// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { attemptLifetimesCutaway, boundaryCrossingPlate } from "../src/demos/resource-boundaries/plates.js"
import { type Command, drafts, launch, Reading } from "../src/demos/resource-boundaries/run.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { declarations } from "./quotedOrder.js"

const catalog = createSiteCatalog()
const lesson = catalog.getLesson("resource-boundaries/overview")!
const blocks = lesson.proseSections.flatMap((section) => section.blocks)
const props = {
  catalog,
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/resource-boundaries/overview")),
}
const chips = ["Submit A", "Queue B", "Commit Key", "Settle & Ack", "Conflict", "Retry", "Reset"]
const private_ = Object.values(drafts)

// Every word that either drawing may print.
const crossing = new Set(
  [
    ["Durable State", "Checkpoint Boundary", "Provider Host"],
    ["Thread", "Idle", "Appending", "Blocked", "Publishing"],
    ["head: rev-0", "head: rev-1", "head: rev-2", "pending: sub-A", "pending: sub-B"],
    ["queue: []", "queue: [sub-B]", "Checkpoint", "Outbox", "sub-A", "sub-B", "rev-0", "rev-1", "rev-2"],
    ["g-1", "g-2", "g-3", "Publish rev-1", "Publish rev-2", "Ack sub-A", "Ack sub-B", "Abandon"],
    ["Input", "Output", "Submission", "Transcript", "Handle", "Erased", "Staging", "Published"],
  ].flat(),
)
const lifetimes = [
  ["Process Scope", "Atomic Commit", "Durable Outbox", "Input", "Output"],
  ["Claim", "acquire", "Handler", "release", "releaseGrant"],
  ["material", "prepare", "key", "abandon", "Manifest", "settle", "Published", "Done"],
  ["Crash-safe", "order"],
].flat()
const words = (svg: Element) => [...svg.querySelectorAll("text")].map((text) => text.textContent)

async function open() {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  const plate = host.querySelector<HTMLElement>('[data-explorable="boundary-crossing"]')!
  const chip = (label: string) => plate.querySelector<HTMLButtonElement>(`[data-command="${label}"]`)!
  /** What one of the two drawings shows, without the parts that have gone. */
  const drawn = (name: string) => {
    const svg = plate.querySelector(".rb-" + name)!
    for (const text of words(svg)) expect(crossing).toContain(text)
    return Object.fromEntries(
      [...svg.querySelectorAll('[data-part][data-in="true"]')].map((part) => [
        part.getAttribute("data-part"),
        words(part)[0],
      ]),
    )
  }
  const shown = () => {
    const wide = drawn("wide")
    expect(drawn("stacked")).toEqual(wide)
    for (const text of private_) expect(host.innerHTML).not.toContain(text)
    const buttons = [...plate.querySelectorAll<HTMLButtonElement>(".ms-chip")]
    expect(buttons.map((button) => button.textContent)).toEqual(chips)
    for (const button of buttons)
      expect(button.getAttribute("aria-disabled")).toBe(button.disabled ? "true" : null)
    return {
      status: plate.querySelector('[role="status"]')!.textContent,
      open: buttons.filter((button) => !button.disabled).map((button) => button.textContent),
      state: plate.querySelector(".rb-wide .rb-piston[data-on]")!.getAttribute("data-state"),
      parts: wide,
    }
  }
  const opening = shown()
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  const press = async (...labels: string[]) => {
    for (const label of labels) {
      const before = plate.innerHTML
      expect(chip(label).disabled).toBe(false)
      chip(label).click()
      await expect.poll(() => plate.innerHTML).not.toBe(before)
    }
    return shown()
  }
  return { host, plate, chip, shown, opening, press }
}

const idle = {
  status: "Idle, head: rev-0, queue: []",
  open: ["Submit A"],
  state: "Idle",
  parts: {
    head: "head: rev-0",
    queue: "queue: []",
    "saved head": "rev-0",
    "draft sub-A": "sub-A",
    "draft sub-B": "sub-B",
    "published rev-0": "rev-0",
  },
}
const appending = {
  status: "Appending, head: rev-0, pending: sub-A, queue: []",
  open: ["Queue B", "Commit Key", "Conflict", "Reset"],
  state: "Appending",
  parts: {
    ...idle.parts,
    pending: "pending: sub-A",
    "saved pending": "sub-A",
    grant: "g-1",
    handle: "Handle",
  },
}

it("hydrates the opening Snapshot, with every private value on the provider's side", async () => {
  const { opening, shown } = await open()
  expect(opening).toEqual(idle)
  expect(shown()).toEqual(idle)
})

it("commits a key, publishes behind it, and erases only the submission it acknowledged", async () => {
  const { press } = await open()
  expect(await press("Submit A")).toEqual(appending)
  const { grant: _grant, handle: _handle, ...ungranted } = appending.parts
  expect(await press("Commit Key")).toEqual({
    status: "Publishing, head: rev-0, pending: sub-A, queue: [], Publish rev-1",
    open: ["Queue B", "Settle & Ack", "Reset"],
    state: "Appending",
    parts: {
      ...ungranted,
      Publishing: "Publishing",
      Publish: "Publish rev-1",
      "saved manifest": "rev-1",
      "key at the glass": "rev-1",
      staged: "rev-1",
    },
  })
  expect(await press("Settle & Ack")).toEqual({
    status: "Idle, head: rev-1, queue: [], Ack sub-A",
    open: ["Reset"],
    state: "Idle",
    parts: {
      head: "head: rev-1",
      queue: "queue: []",
      "saved head": "rev-1",
      Ack: "Ack sub-A",
      "erased sub-A": "Erased",
      "draft sub-B": "sub-B",
      "published rev-0": "rev-0",
      "published rev-1": "rev-1",
    },
  })
  expect(await press("Reset")).toEqual(idle)
})

it("keeps the draft and the queue through a conflict, then retries under a new grant", async () => {
  const { press } = await open()
  const queued = await press("Submit A", "Queue B")
  expect(queued).toEqual({
    status: "Appending, head: rev-0, pending: sub-A, queue: [sub-B]",
    open: ["Commit Key", "Conflict", "Reset"],
    state: "Appending",
    parts: { ...appending.parts, queue: "queue: [sub-B]", "saved queue": "sub-B" },
  })
  const { grant: _grant, handle: _handle, ...kept } = queued.parts
  expect(await press("Conflict")).toEqual({
    status: "Blocked, head: rev-0, pending: sub-A, queue: [sub-B], Abandon",
    open: ["Retry", "Reset"],
    state: "Blocked",
    parts: { ...kept, Abandon: "Abandon" },
  })
  // The second attempt cannot be refused again, so the grants end at g-3.
  expect(await press("Retry")).toEqual({
    ...queued,
    open: ["Commit Key", "Reset"],
    parts: { ...queued.parts, grant: "g-2" },
  })
  const second = await press("Commit Key", "Settle & Ack")
  expect(second).toMatchObject({
    status: "Appending, head: rev-1, pending: sub-B, queue: [], Ack sub-A",
    state: "Appending",
    parts: { grant: "g-3", handle: "Handle", "erased sub-A": "Erased", "draft sub-B": "sub-B" },
  })
  expect((await press("Commit Key")).parts).toMatchObject({ Publish: "Publish rev-2", staged: "rev-2" })
  expect(await press("Settle & Ack")).toMatchObject({
    status: "Idle, head: rev-2, queue: [], Ack sub-B",
    open: ["Reset"],
    parts: { "erased sub-A": "Erased", "erased sub-B": "Erased", "published rev-2": "rev-2" },
  })
})

it("queues B while A is blocked or publishing, and starts it when A is done", async () => {
  const { press } = await open()
  expect((await press("Submit A", "Conflict", "Queue B")).status).toBe(
    "Blocked, head: rev-0, pending: sub-A, queue: [sub-B], Abandon",
  )
  await press("Reset")
  expect((await press("Submit A", "Commit Key", "Queue B")).status).toBe(
    "Publishing, head: rev-0, pending: sub-A, queue: [sub-B], Publish rev-1",
  )
  expect((await press("Settle & Ack")).parts).toMatchObject({ grant: "g-2", pending: "pending: sub-B" })
})

it("does nothing for a chip that is not available", async () => {
  const { chip, press, shown } = await open()
  for (const label of chips.filter((name) => name !== "Submit A")) chip(label).click()
  expect(shown()).toEqual(idle)
  expect(await press("Submit A")).toEqual(appending)
})

it("never saves the private text or the staged body in the thread's history", async () => {
  const saved = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { press, thread } = yield* launch
        const commands: readonly Command[] = [
          ...(["Submit A", "Queue B", "Conflict", "Retry"] as const),
          ...(["Commit Key", "Settle & Ack", "Commit Key", "Settle & Ack"] as const),
        ]
        const readings = yield* Effect.forEach(commands, press)
        return { readings, history: yield* thread.timeline({ fromSeq: 1, limit: 100 }) }
      }),
    ),
  )
  expect(Schema.is(Schema.Array(Reading))(saved.readings)).toBe(true)
  const text = JSON.stringify(saved)
  expect(text).toContain("sub-B")
  for (const draft of private_) expect(text).not.toContain(draft)
})

it("runs the chart that the page prints", () => {
  const file = readFileSync(join(import.meta.dirname, "../src/demos/resource-boundaries/thread.ts"), "utf8")
  const running = new Map(declarations(file))
  const bare = (text: string) =>
    text
      .replace(/^\/\*\*.*\*\/\n|^\/\/.*\n/gmu, "")
      .replace(/^export /u, "")
      .trim()
  for (const filename of ["resources.ts", "thread.ts"]) {
    const block = blocks.find((part) => part._tag === "Code" && part.filename === filename)
    if (block?._tag !== "Code") throw new Error("Missing " + filename)
    const printed = declarations(block.code).filter(([name]) => name !== "imports")
    expect(printed.length).toBeGreaterThan(5)
    for (const [name, code] of printed)
      expect([name, bare(running.get(name) ?? "")]).toEqual([name, bare(code)])
  }
})

it("draws both lifetimes in one still cutaway with only its own labels", async () => {
  const { host } = await open()
  const figure = host.querySelector('[data-explorable="attempt-lifetimes"]')!
  expect(figure.querySelectorAll("button, [tabindex]")).toHaveLength(0)
  expect(figure.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe(
    attemptLifetimesCutaway.outcome,
  )
  const drawings = [...figure.querySelectorAll("svg")]
  expect(drawings).toHaveLength(2)
  for (const svg of drawings) expect(words(svg).toSorted()).toEqual(lifetimes.toSorted())
})

it("uses the briefed titles and captions, without an em dash in either plate", async () => {
  const { host, plate } = await open()
  expect(plate.getAttribute("aria-label")).toBe("Durable keys vs live provider values")
  const figures = [...host.querySelectorAll("figure[data-explorable]")]
  expect(figures.map((figure) => figure.querySelector("figcaption")!.textContent)).toEqual([
    "Only keys, permits, and grant ledgers enter the checkpoint on the left. Private submission payloads, live handles, and staged revisions remain on the provider host until commit and settlement authorize publication or erasure.",
    "Process-scoped release and pre-commit abandon stay left of the commit plane and can be skipped or retried if a runner dies. Once a decision commits, releaseGrant and settle become durable outbox obligations.",
  ])
  const copy = [boundaryCrossingPlate, attemptLifetimesCutaway].flatMap(({ title, outcome }) => [
    title,
    outcome,
  ])
  expect(copy.join("") + figures.map((figure) => figure.outerHTML).join("")).not.toContain("\u2014")
})
