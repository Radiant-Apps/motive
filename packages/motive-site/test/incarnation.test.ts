import { issues } from "@radiantops/motive"
import { Cause, Exit, Option } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { WatchRun, handlerKey } from "../src/demos/incarnation/run.js"
import { keysAndIncarnationIdentity } from "../src/lessons/wave2c/keysAndIncarnationIdentity.js"
import { sources } from "../src/lessons/wave2c/sources.js"

function start() {
  const run = new WatchRun()
  onTestFinished(() => run.runner.dispose())
  return run
}

it("keeps one comparison, the section anchors and all three original programs", () => {
  const { lesson, examples } = keysAndIncarnationIdentity
  expect(lesson.id).toBe("multiplicity/keys-and-incarnation-identity")
  expect(lesson.beats).toEqual([])
  expect(lesson.exercises).toEqual([])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(1)
  const watcher = blocks.find((b) => b._tag === "Code")
  expect(watcher?.code).toBe(sources.incarnation.trimEnd())
  expect(watcher?.displayCode).not.toContain("oxfmt-ignore")
  expect(watcher?.displayCode).toContain('Schema.withConstructorDefault(Effect.succeed("guide-v1.md"))')
  expect(watcher?.displayCode).toContain("Schema.withConstructorDefault(Effect.succeed(true))")
  expect(blocks.find((b) => b._tag === "Table")?.id).toBe("operations-matrix")
  expect(lesson.proseSections.flatMap((s) => [s.id, s.headingAlias])).toEqual(
    expect.arrayContaining([
      "coordinates",
      "beat-1",
      "beat-2",
      "beat-3",
      "operations-matrix",
      "fencing-late-work",
      "playground-examples",
    ]),
  )
  expect(examples.map((e) => e.sourceCode)).toEqual([
    sources.identity01,
    sources.identity02,
    sources.identity03,
  ])
  for (const [i, example] of examples.entries()) {
    expect(example.id).toBe("keys-and-incarnation-identity-0" + (i + 1))
    expect(issues(example.chart!)).toEqual([])
    expect(example.lessonId).toBe(lesson.id)
    expect(
      blocks.some(
        (b) =>
          b._tag === "List" &&
          b.items.some((item) => item.detail.includes("/playground?example=" + example.id)),
      ),
    ).toBe(true)
  }
})

it("retains the settled Exit through input drift and refuses a second cancellation", () => {
  const run = start()
  const initial = run.member!
  expect(initial).toMatchObject({
    key: "guide",
    input: "guide-v1.md",
    revision: 1,
    microstep: 1,
    ordinal: 1,
    attempt: 1,
  })
  run.dispatch("Finish")
  run.dispatch("Edit")
  expect(run.drift).toBe(true)
  expect(run.member).toMatchObject({ ref: initial.ref, input: initial.input, status: "Settled" })
  expect(Option.getOrThrow(run.query.guide!.exit)).toEqual(Exit.void)
  run.dispatch("Restart")
  expect(run.member?.ref).not.toBe(initial.ref)
  expect(run.member?.input).toBe(initial.input)
  run.dispatch("Cancel")
  expect(run.member?.ref).toBe(run.before.ref)
  const exit = Option.getOrThrow(run.query.guide!.exit)
  expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true)
  const settled = run.runner.frame
  run.dispatch("Cancel")
  expect(run.history[0]).toMatchObject({ committed: false, verdict: "MemberAlreadySettled · rolled back" })
  expect(run.runner.frame).toBe(settled)
})

it("reports the committed sequence when a late result or a stale click follows a restart", () => {
  const run = start()
  run.dispatch("Edit")
  run.dispatch("Restart")
  expect(run.history[0]).toMatchObject({ committed: true, seq: 3 })
  run.dispatch("Late")
  expect(run.runner.lastDecision).toMatchObject({ meta: { seq: 4 }, snapshot: { seq: 3 } })
  expect(run.history[0]).toMatchObject({ committed: false, seq: 3, verdict: "Stale · seq unchanged" })
  run.dispatch("CancelOld")
  expect(run.history[0]).toMatchObject({ committed: false, seq: 3, verdict: "StaleMember · rolled back" })
})

it.each(["restart", "reopen"])("keeps the retired watcher through path edits after %s", (action) => {
  const run = start()
  const retired = run.member!
  run.dispatch("Edit")
  if (action === "restart") run.dispatch("Restart")
  else {
    run.dispatch("SetOpen")
    run.dispatch("SetOpen")
  }
  const replacement = run.member!
  run.dispatch("Edit")
  expect(run.before.ref).toBe(retired.ref)
  expect(run.member?.ref).toBe(replacement.ref)
  expect(run.retired).toBe(true)
  expect(run.canDeliver).toBe(true)
  expect(run.history[0]?.delta).toBe(
    action === "restart" ? "Same ref · input matches" : "Same ref · input drifted",
  )
  const frame = run.runner.frame
  run.dispatch("Late")
  expect(run.history[0]?.verdict).toBe("Stale · seq unchanged")
  run.dispatch("CancelOld")
  expect(run.history[0]?.verdict).toBe("StaleMember · rolled back")
  expect(run.runner.frame).toBe(frame)
})

it("runs the modeled handler through the retry journal and fences the previous attempt", () => {
  const run = start()
  const first = run.member!
  run.dispatch("Edit")
  run.dispatch("Fail")
  expect(run.member).toMatchObject({
    status: "Retrying",
    attempt: 1,
    deadline: 1000,
    retryJournal: { policy: "RetryWatch" },
  })
  run.dispatch("Retry")
  const second = run.member!
  expect(second).toMatchObject({ status: "Running", attempt: 2, ref: first.ref, input: first.input })
  expect(handlerKey(first, false)).toBe(handlerKey(second, false))
  expect(handlerKey(first, true)).not.toBe(handlerKey(second, true))
  const frame = run.runner.frame
  run.dispatch("Late")
  expect(run.runner.lastDecision).toMatchObject({ committed: false, outcome: "Stale" })
  expect(run.runner.frame).toBe(frame)
  run.dispatch("Restart")
  expect(run.member).toMatchObject({ attempt: 1, input: first.input })
  expect(run.member?.ref).not.toBe(first.ref)
  expect(run.member?.retryJournal).toBeUndefined()
  run.dispatch("Fail")
  expect(run.member?.status).toBe("Retrying")
  run.dispatch("Cancel")
  expect(run.before.status).toBe("Retrying")
  expect(run.member?.status).toBe("Settled")
  expect(run.canDeliver).toBe(true)
  const cancelled = run.runner.frame
  run.dispatch("Late")
  expect(run.history[0]?.verdict).toBe("Stale · seq unchanged")
  expect(run.runner.frame).toBe(cancelled)
})

it("exhausts one retry and restarts a settled failure", () => {
  const run = start()
  for (const event of ["Fail", "Retry", "Fail"]) run.dispatch(event)
  expect(run.member?.status).toBe("Settled")
  const failed = Option.getOrThrow(run.query.guide!.exit)
  expect(Exit.isFailure(failed) && Cause.hasFails(failed.cause)).toBe(true)
  run.dispatch("Restart")
  expect(run.member).toMatchObject({ status: "Running", attempt: 1 })
})

it("recaptures the changed path and fences both old packets and old clicks", () => {
  const run = start()
  const initial = run.member!
  run.dispatch("Edit")
  run.dispatch("SetOpen")
  expect(run.query).toEqual({})
  run.dispatch("SetOpen")
  expect(run.before.ref).toBe(initial.ref)
  expect(run.member?.ref).not.toBe(initial.ref)
  expect(run.member?.input).toBe("guide-v2.md")
  const current = run.runner.frame
  run.dispatch("Late")
  expect(run.history[0]?.verdict).toBe("Stale · seq unchanged")
  run.dispatch("CancelOld")
  expect(run.history[0]?.verdict).toBe("StaleMember · rolled back")
  expect(run.runner.frame).toBe(current)
  expect(run.query.guide!.ref).toBe(run.member?.ref)
  expect(run.history).toHaveLength(4)
})
