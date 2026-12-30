// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Cause, Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { PublishJob } from "../src/demos/completion/publish-job.js"
import { openJoin, openBatch, openRetry } from "../src/demos/completion/scenarios.js"
import { openTerminal, openPublication } from "../src/demos/completion/terminal.js"
import { completion } from "../src/lessons/wave2f/completion-and-terminal-lifecycle.js"
import { SiteApp } from "../src/pages/SiteApp.js"

function session<A, E>(open: Effect.Effect<A, E, Scope.Scope>) {
  const scope = Scope.makeUnsafe()
  onTestFinished(() => Effect.runPromise(Scope.close(scope, Exit.void)))
  return Effect.runPromise(open.pipe(Scope.provide(scope)))
}

it.each([
  ["Finish", "Done", "Published"],
  ["Fail", "Error", "Rejected"],
  ["Crash", "Escalated", "Active.Broken"],
  ["Interrupt", "Interrupted", "Active.Working"],
  ["Cancel", "Cancelled", "Active.Working"],
  ["unborn", "Interrupted", undefined],
] as const)("compares the simulator and memory client after %s", async (command, tag, last) => {
  const run = await session(openTerminal)
  const { frame, ended, plan } = await Effect.runPromise(run(command))
  expect(ended?._tag).toBe(tag)
  expect(frame._tag).toBe(tag)
  expect(frame.configuration).toEqual(ended?.configuration)
  expect(frame.configuration.at(-1)).toBe(last)
  expect(frame.work).toEqual({})
  const cleanup = expect.arrayContaining(["Stop", "Emit", "Release"])
  expect(plan.map((i) => i._tag)).toEqual(command === "unborn" ? [] : cleanup)
  expect(Object.values(frame.facets.providers).map((p) => p.open)).toEqual(
    command === "unborn" ? [] : [false],
  )
  const { probe } = await Effect.runPromise(run("send"))
  expect(probe).toMatchObject({
    before: ended!.seq,
    after: ended!.seq,
    reply: 'InstanceEnded { status: "' + tag.toLowerCase() + '" }',
    decision: { committed: false, outcome: "AlreadyTerminal", snapshot: { seq: frame.seq } },
  })
})

it.each(["Finish", "Fail", "Crash", "Interrupt", "unborn"])(
  "returns the same root snapshot on repeat interrupt after %s",
  async (command) => {
    const run = await session(openTerminal)
    const { ended } = await Effect.runPromise(run(command))
    const repeated = await Effect.runPromise(run("repeat"))
    expect(repeated.probe).toMatchObject({
      before: ended!.seq,
      after: ended!.seq,
      reply: ended!._tag,
      decision: { outcome: "AlreadyTerminal", committed: false },
    })
  },
)

it("interrupts an unborn instance without constructing the root", async () => {
  const run = await session(openTerminal)
  const { frame } = await Effect.runPromise(run("unborn"))
  expect(frame.seq).toBe(1)
  expect(frame.data).toEqual({})
})

it("captures the result before terminal exits update the retained data", async () => {
  const run = await session(openTerminal)
  const { frame } = await Effect.runPromise(run("Finish"))
  expect(frame.value).toBe("start:exited")
  expect(Option.getOrThrow(frame.at(PublishJob)).marker).toBe("start:exited:terminal")
  expect(frame.configuration).toEqual(["", "Published"])
})

it.each([
  ["Crash", "lost connection"],
  ["Fail", "invalid"],
])("preserves the cause after %s", async (command, cause) => {
  const run = await session(openTerminal)
  const { frame } = await Effect.runPromise(run(command))
  expect(Cause.squash(frame.cause!)).toBe(cause)
})

it("retains the publication until confirmation without changing the terminal snapshot", async () => {
  const run = await session(openPublication)
  const staged = await Effect.runPromise(run("stage"))
  expect(staged.frame.activities.some((m) => m.status === "Publishing")).toBe(true)
  const stopped = await Effect.runPromise(run("Interrupt"))
  expect(stopped.pending).toHaveLength(1)
  expect(stopped.pending).toEqual(staged.pending)
  expect(stopped.frame.work).toEqual({})
  const confirmed = await Effect.runPromise(run("confirm"))
  expect(confirmed.frame).toBe(stopped.frame)
  expect(confirmed.pending).toEqual([])
  expect(confirmed.confirmation).toMatchObject({ outcome: "Stale", reason: "Superseded" })
})

it("probes a settled legal slot without committing or replacing its cohort", async () => {
  const run = await session(openBatch)
  await Effect.runPromise(run("children"))
  const before = await Effect.runPromise(run("complete"))
  const probed = await Effect.runPromise(run("parent"))
  if (!probed.jobs) throw new Error("Expected child jobs")
  const { frame, parent } = probed
  expect(frame).toEqual(before.frame)
  expect(parent).toEqual({ slot: "Settled", violation: "SendTargetMustBeRunning", sends: 0, seq: 2 })
})

it.each([
  ["approve", "reject"],
  ["reject", "approve"],
])("waits for both exits after %s", async (first, last) => {
  const run = await session(openJoin)
  expect((await Effect.runPromise(run(first))).frame.configuration).toContain("Checks")
  const review = await Effect.runPromise(run(last))
  expect(review.frame._tag).toBe("Running")
  expect(review.frame.configuration).toEqual(["", "Report"])
  expect(review).toMatchObject({ results: { Legal: Exit.void, Editorial: Exit.fail("typo") } })
})

it.each([
  ["legal", "editorial"],
  ["editorial", "legal"],
])("retains the cohort after %s", async (a, b) => {
  const run = await session(openBatch)
  const initial = await Effect.runPromise(run("Start"))
  const partial = await Effect.runPromise(run(a))
  expect(partial).toMatchObject({ report: undefined })
  expect(Object.values(partial.frame.work)[0]!.token).toBe(Object.values(initial.frame.work)[0]!.token)
  expect(await Effect.runPromise(run(b))).toMatchObject({
    report: { legal: Exit.void, editorial: Exit.fail("typo") },
  })
  expect(await Effect.runPromise(run("empty"))).toMatchObject({ frame: { seq: 1 }, report: {}, keys: [] })
})

it.each([true, false])("cancels only unfinished children (legal finished = %s)", async (complete) => {
  const run = await session(openBatch)
  await Effect.runPromise(run("children"))
  if (complete) await Effect.runPromise(run("complete"))
  const cancelled = await Effect.runPromise(run("cancel"))
  expect(cancelled).toMatchObject({
    legal: complete ? "Done" : "Cancelled",
    editorial: "Cancelled",
    rejected: 'InstanceEnded { status: "cancelled" }',
  })
  expect(cancelled.frame.configuration).toEqual(["", "Stopped"])
  expect(cancelled.frame.work).toEqual({})
})

it("retries a modeled failure under the original ref and bypasses retry on Die", async () => {
  const run = await session(openRetry)
  const waiting = await Effect.runPromise(run("try"))
  const member = waiting.frame.activities[0]!
  expect(member).toMatchObject({
    status: "Retrying",
    deadline: 1000,
    retryJournal: { firstFailure: "unavailable", deadline: 1000 },
  })
  expect(waiting).toMatchObject({ attempts: [1], packets: ["WaitRetry"] })
  const awake = await Effect.runPromise(run("wake"))
  expect(awake.frame.activities[0]).toMatchObject({ ref: member.ref, attempt: 2, status: "Running" })
  const failed = await Effect.runPromise(run("try"))
  expect(failed).toMatchObject({
    attempts: [1, 2],
    packets: ["WaitRetry", "Retry", "Outcome"],
    frame: { _tag: "Error" },
  })
  expect(Cause.squash(failed.frame.cause!)).toBe("unavailable")
  const fresh = await session(openRetry)
  const defect = await Effect.runPromise(fresh("die"))
  expect(defect).toMatchObject({ attempts: [1], packets: ["Outcome"], frame: { _tag: "Escalated" } })
  expect(Cause.hasDies(defect.frame.cause!)).toBe(true)
})

it("displays the exact modules exercised by the labs", async () => {
  const blocks = completion.lesson.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
  let generated = "// Generated by completion.test.ts --update.\n"
  const names = ["publish", "join", "batch", "jobs", "retry"]
  expect(blocks).toHaveLength(names.length)
  for (const [i, block] of blocks.entries()) {
    const text = readFileSync(
      join(import.meta.dirname, "../src/demos/completion", block.filename!),
      "utf8",
    ).trimEnd()
    generated +=
      "export const " +
      names[i] +
      " = `" +
      text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${") +
      "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2f/completionSources.ts")
  for (const block of blocks)
    expect(block.code).toBe(
      readFileSync(join(import.meta.dirname, "../src/demos/completion", block.filename!), "utf8").trimEnd(),
    )
})

it("hydrates all six labs independently and retains bookmarked headings", async () => {
  const props = {
    catalog: createSiteCatalog(),
    initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/" + completion.lesson.id)),
  }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  const host = document.createElement("div")
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  onTestFinished(() => host.remove())
  for (const anchor of [
    "status",
    "publish",
    "result",
    "parallel-joins",
    "compare",
    "batch-barriers",
    "retries-and-exhaustion",
    "post-end-sends",
    "cleanup",
    "checks",
    "beat-1",
    "beat-2",
    "beat-3",
    "beat-4",
  ])
    expect(host.querySelectorAll("article #" + anchor)).toHaveLength(1)
  expect(host.querySelectorAll("article [data-explorable]")).toHaveLength(6)
  window.history.replaceState(null, "", "/docs/" + completion.lesson.id)
  onTestFinished(() => window.history.replaceState(null, "", "/"))
  const app = await session(HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state))
  await Effect.runPromise(app.adopted)
  const click = async (name: string, command: string, expected: string) => {
    const selector = '[data-explorable="' + name + '"]'
    const button = () =>
      host.querySelector<HTMLButtonElement>(selector + ' [data-command="' + command + '"]')
    await expect.poll(button).toBeTruthy()
    button()!.click()
    await expect
      .poll(() => host.querySelector(selector + " [aria-busy=false]")?.textContent)
      .toContain(expected)
  }
  await click("terminal-job", "Finish", "start:exited:terminal")
  expect(host.querySelector("#status [aria-pressed=true]")?.textContent).toBe("Finish")
  await click("parallel-join", "reject", "Editorial.Rejected")
  await click("parallel-join", "approve", "Report.results")
  await click("fixed-batch", "empty", "{}")
  await click("fixed-batch", "restart", "{}")
  await click("fixed-batch", "children", "Queue")
  await click("fixed-batch", "complete", "legalDone")
  await click("fixed-batch", "parent", "SendTargetMustBeRunning")
  await click("fixed-batch", "restart", "seq 1")
  expect(host.querySelector("#batch-barriers [aria-pressed=true]")?.textContent).toBe("Child jobs")
  await click("retry-budget", "try", "WaitRetry")
  await click("retry-budget", "wake", "attempt 2")
  await click("post-end", "Interrupt", "Interrupted")
  await click("post-end", "send", "AlreadyTerminal")
  await click("publication-cleanup", "stage", "Publishing")
  await click("publication-cleanup", "Interrupt", "Interrupted")
  await click("publication-cleanup", "confirm", "Stale (Superseded)")
  await click("terminal-job", "reset", "Running")
  expect(host.querySelector("#post-end-sends .cl-lab")?.textContent).toContain("AlreadyTerminal")
  expect(host.querySelector("#status .cl-lab")?.textContent).not.toContain("Decision plan")
})
