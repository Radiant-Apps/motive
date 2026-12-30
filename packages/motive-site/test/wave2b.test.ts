import { Bench } from "../src/demos/restartAndCancel/model.js"
import { entrySnippet, entrySource } from "./entrySnippet.js"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Statechart, issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import ts from "typescript-ts6"
import { expect, it, onTestFinished } from "vitest"
import { proofs } from "./exercisePaths.js"
import { previewRange } from "../src/lessons/authoring.js"
import { destinationOf, valueOf } from "../src/lessons/runtime.js"
import { wave2bLessons } from "../src/lessons/wave2b/index.js"
import { sources } from "../src/lessons/wave2b/sources.js"

const site = join(import.meta.dirname, "..")
const root = join(site, "src/lessons/wave2b")
const examples = wave2bLessons.flatMap((item) => item.examples)
const beats = wave2bLessons.flatMap((item) => item.lesson.beats)
const lessonIds = [
  "events-and-transitions/event-schemas",
  "events-and-transitions/on",
  "events-and-transitions/match",
  "events-and-transitions/targetless-on",
  "events-and-transitions/always",
  "events-and-transitions/internal-descendant-transitions",
  "events-and-transitions/reenter",
  "actions/entry",
  "actions/exit",
  "actions/update",
  "actions/raise",
  "side-effects/emit",
  "side-effects/activity-done",
  "side-effects/activity-error",
  "time/timers-and-arm",
  "time/timer-inputs",
  "time/timer-done",
  "time/named-timer-occurrences",
  "time/restart-and-cancel",
]
const triples = ["always", "update", "raise", "timers-and-arm"]
const references = [
  "event-schemas",
  "on",
  "match",
  "internal-descendant-transitions",
  "entry",
  "update",
  "activity-done",
  "activity-error",
  "timer-done",
  "restart-and-cancel",
]
const payment = readFileSync(join(site, "src/demos/activityError/payment.ts"), "utf8")
const standalone = ["update", "event-schemas", "timers-and-arm", "restart-and-cancel"]
const exampleIds = lessonIds.flatMap((id) => {
  const slug = id.split("/")[1]!
  if (references.includes(slug) && !standalone.includes(slug)) return []
  return (triples.includes(slug) ? ["01", "02", "03"] : ["01", "02"]).map((n) => slug + "-" + n)
})
function runtime(id: string) {
  const beat = beats.find((item) => item.playgroundExampleId === id)
  if (!beat?.createRuntime) throw new Error("Missing runtime for " + id)
  return beat.createRuntime()
}

function play(id: string, ...actions: string[]) {
  const run = runtime(id)
  for (const action of actions) {
    expect(run.snapshot().actions.find((item) => item.id === action)?.enabled).toBe(true)
    run.dispatch(action)
  }
  return run.snapshot()
}

it("publishes each checked module verbatim under its frozen Playground ID", () => {
  expect(wave2bLessons).toHaveLength(19)
  expect(wave2bLessons.map((item) => item.lesson.id)).toEqual(lessonIds)
  expect(
    wave2bLessons.filter(({ lesson }) => lesson.exercises.length > 0).map((item) => item.lesson.slug),
  ).toEqual(Object.keys(proofs))
  expect(examples).toHaveLength(28)
  expect(examples.map((item) => item.id)).toEqual(exampleIds)
  expect(Object.keys(sources)).toHaveLength(28)
  expect(readdirSync(join(root, "charts")).sort()).toEqual(
    Object.keys(sources)
      .map((key) => key + ".ts")
      .sort(),
  )
  for (const { lesson, examples: programs } of wave2bLessons) {
    const size = triples.includes(lesson.slug) ? 3 : 2
    const count = standalone.includes(lesson.slug) || references.includes(lesson.slug) ? 0 : size
    expect(lesson.pageLayout === "reference").toBe(references.includes(lesson.slug))
    expect(programs).toHaveLength(standalone.includes(lesson.slug) ? size : count)
    expect(lesson.beats).toHaveLength(count)
    for (const [index, program] of programs.entries()) {
      const id = lesson.slug + "-0" + (index + 1)
      const key = id.replace(/-([a-z0-9])/gu, (_, letter: string) => letter.toUpperCase())
      const source = readFileSync(join(root, "charts", key + ".ts"), "utf8").trimEnd()
      expect(sources).toHaveProperty(key, source)
      expect(program.id).toBe(id)
      expect(program.mode).toBe("browser")
      expect(program.sourceCode).toBe(source)
      expect(program.lessonId).toBe(lesson.id)
      expect(source).toMatch(/^import /u)
      expect(Statechart.isStatechart(program.chart)).toBe(true)
      expect(issues(program.chart!)).toEqual([])
      const beat = lesson.beats[index]
      expect(program.beatId).toBe(beat?.id)
      if (!beat) continue
      expect(beat.playgroundExampleId).toBe(id)
      expect(beat.sourceCode).toBe(source)
      expect(program.chart).toBe(beat.chart)
      const { start, end } = previewRange(beat)
      const focus = beat.highlightLines[0]!.startLine
      expect(start).toBeLessThan(focus)
      expect(end).toBeGreaterThanOrEqual(focus)
      const excerpt = beat.sourceCode.split("\n").slice(start, end).join("\n")
      expect(ts.transpileModule(excerpt, { reportDiagnostics: true }).diagnostics).toEqual([])
    }
  }
})

it("keeps the three original timer Playground programs available outside the new labs", () => {
  const { lesson, examples: programs } = wave2bLessons.find(
    ({ lesson }) => lesson.slug === "timers-and-arm",
  )!
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  for (const [i, program] of programs.entries()) {
    expect(program.beatId).toBeUndefined()
    expect(program.sourceCode).toBe(
      readFileSync(join(root, "charts", "timersAndArm0" + (i + 1) + ".ts"), "utf8").trimEnd(),
    )
    expect(issues(program.chart!)).toEqual([])
  }
})

it("keeps all lesson modules and control variants clean under the chart style rules", () => {
  function check(name: string, text: string) {
    expect(text).not.toMatch(
      /node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
    )
    expect(analyzeChartStyleSource(name, text)).toEqual([])
  }
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) check(file.name, readFileSync(join(file.parentPath, file.name), "utf8"))
  }
  check("payment.ts", payment)
  const inspectors = join(site, "src/demos/eventSchemas")
  for (const name of readdirSync(inspectors)) check(name, readFileSync(join(inspectors, name), "utf8"))
  for (const { lesson } of wave2bLessons) {
    for (const block of lesson.proseSections.flatMap((section) => section.blocks)) {
      if (block._tag === "Code" && block.language === "ts")
        check(block.filename ?? lesson.slug + ".ts", entrySnippet(block.filename, block.code))
    }
  }
  for (const example of examples) check(example.id + ".ts", example.sourceCode)
})

it.each(["typescript-ts6", "typescript"])(
  "compiles standalone Playground files with %s",
  (compiler) => {
    const dir = mkdtempSync(join(site, ".wave2b-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, "payment.ts"), payment)
    writeFileSync(join(dir, "probe.ts"), entrySource("probe"))
    for (const example of examples) writeFileSync(join(dir, example.id + ".ts"), example.sourceCode)
    for (const { lesson } of wave2bLessons) {
      const blocks = lesson.proseSections.flatMap((section) => section.blocks)
      for (const [index, block] of blocks.entries()) {
        if (block._tag !== "Code" || block.language !== "ts") continue
        if (lesson.slug === "restart-and-cancel" && !block.filename) {
          // The heartbeat rule compiles inside the lab's full Holding state.
          const hold = blocks.find((b) => b._tag === "Code" && b.filename === "hold.ts")
          if (hold?._tag !== "Code" || !hold.code.includes(block.code.replace(/^/gmu, "    ")))
            throw new Error("Missing heartbeat rule in hold.ts")
          continue
        }
        writeFileSync(
          join(
            dir,
            lesson.slug === "timers-and-arm" ? block.filename! : lesson.slug + "-prose-" + index + ".ts",
          ),
          entrySnippet(block.filename, block.code),
        )
      }
    }
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "../../../tsconfig.base.json",
        compilerOptions: { noEmit: true, strict: true, skipLibCheck: false },
        include: ["*.ts"],
      }),
    )
    const cli = join(site, "../../node_modules", compiler, "bin/tsc")
    const heap = compiler === "typescript-ts6" ? ["--max-old-space-size=4096"] : []
    const result = spawnSync(process.execPath, [...heap, cli, "-p", dir, "--pretty", "false"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 120000,
    })
    if (result.error) throw result.error
    expect({ status: result.status, diagnostics: result.stdout + result.stderr }).toEqual({
      status: 0,
      diagnostics: "",
    })
  },
  130000,
)

it("runs all enabled controls and ignores disabled or unknown actions by identity", () => {
  for (const beat of beats) {
    const run = runtime(beat.playgroundExampleId)
    const initial = run.snapshot()
    expect(initial.trace.length).toBeGreaterThan(0)
    expect(run.dispatch("undeclared")).toBe(initial)
    for (const item of initial.actions.filter((row) => !row.enabled)) {
      expect(run.dispatch(item.id)).toBe(initial)
    }
    for (const item of initial.actions.filter((row) => row.enabled)) {
      expect(run.dispatch(item.id).activePaths).toContain("")
      run.reset()
    }
  }
})

it("proves each exercise through its controls and forgets the result on reset", () => {
  // Single-action exercises need a different, valid attempt to prove failure.
  const alternatives: Record<string, string> = {
    always: "cycle",
    raise: "reverse",
  }
  for (const { lesson } of wave2bLessons) {
    expect(lesson.exercises.length > 0).toBe(
      lesson.pageLayout !== "hub" && !references.includes(lesson.slug),
    )
    for (const exercise of lesson.exercises) {
      const owner = lesson.beats.find((beat) => beat.id === exercise.beatId)
      if (!exercise.check || !owner?.createRuntime) throw new Error(lesson.id)
      const run = owner.createRuntime()
      expect(exercise.check(run.snapshot())).toBe(false)
      const steps = proofs[lesson.slug]!
      const miss = alternatives[lesson.slug] ?? steps[0]!
      expect(exercise.check(play(owner.playgroundExampleId, miss))).toBe(false)
      for (const id of steps) {
        expect(exercise.check(run.snapshot())).toBe(false)
        expect(run.snapshot().actions.find((item) => item.id === id)?.enabled).toBe(true)
        run.dispatch(id)
      }
      expect(exercise.check(run.snapshot())).toBe(true)
      expect(exercise.check(run.reset())).toBe(false)
    }
  }
})

it("separates a refusal, a targetless receipt, a self-target and reentry", () => {
  expect(play("targetless-on-01", "Heartbeat").trace.at(-1)).toMatchObject({ outcome: "Refused", seq: 1 })
  const compare = play("targetless-on-02", "compare")
  expect(valueOf(compare, "No active listener")).toContain(
    "Refused · seq 2 → 2 · Connected.Streaming · entries 1 · same ref",
  )
  expect(valueOf(compare, "Targetless")).toContain(
    "Handled · seq 2 → 3 · Connected.Streaming · entries 1 · same ref",
  )
  expect(valueOf(compare, "Self-target")).toContain(
    "Handled · seq 2 → 3 · Connected.Idle · entries 1 · same ref",
  )
  expect(valueOf(compare, "Self-target with reentry")).toContain(
    "Handled · seq 2 → 3 · Connected.Idle · entries 2 · new ref",
  )
})

it("traces transient entries, commits stable heads and isolates a failed cycle", () => {
  expect(play("always-01", "Begin", "Continue").trace.map((row) => row.activePaths.at(-1))).toEqual([
    "Idle",
    "Preparing",
    "Ready",
  ])
  const automatic = play("always-02", "Begin")
  expect(automatic.seq).toBe(2)
  expect(valueOf(automatic, "Entered")).toBe("Preparing → Ready")
  const checkout = runtime("always-03")
  const failed = checkout.dispatch("cycle")
  expect(valueOf(failed, "Cycle failure")).toMatch(/MicrostepLimitExceeded.*256/u)
  expect(failed.seq).toBe(1)
  const settled = checkout.dispatch("Begin")
  expect(settled.activePaths).toEqual(["", "Ready"])
  expect(valueOf(settled, "Last send · microsteps")).toBe("3")
  expect(valueOf(settled, "Commits after start")).toBe("1")
})

it("retains a parent across child navigation and replaces it only on explicit reentry", () => {
  const profile = play("reenter-01", "SaveDraft", "SelectProfile")
  expect(valueOf(profile, "Exited")).toBe("Workspace.Overview")
  expect(valueOf(profile, "Workspace.draft")).toBe('"Q3 plan"')
  expect(valueOf(profile, "Workspace entries")).toBe("1")
  expect(valueOf(profile, "DraftTimer ref now")).toBe(valueOf(profile, "DraftTimer ref at start"))
  const restarted = play("reenter-02", "SaveDraft", "SelectProfile")
  expect(valueOf(restarted, "Exited")).toBe("Workspace.Overview → Workspace")
  expect(valueOf(restarted, "Entered")).toBe("Workspace → Workspace.Profile")
  expect(valueOf(restarted, "DraftTimer ref now")).not.toBe(valueOf(restarted, "DraftTimer ref at start"))
})

it("saves the local note on either departure", () => {
  const plain = play("exit-01", "EnterGallery", "WriteNote", "StepOutside")
  expect(valueOf(plain, "Gallery exits")).toBe("0")
  expect(valueOf(plain, "Museum.lastNote")).toBe('""')
  for (const route of ["ReturnToLobby", "StepOutside"]) {
    const gallery = runtime("exit-02")
    gallery.dispatch("EnterGallery")
    const inside = gallery.dispatch("WriteNote")
    expect(valueOf(inside, "Gallery.note")).toBe('"Blue vase"')
    expect(valueOf(inside, "Gallery exits")).toBe("0")
    const outside = gallery.dispatch(route)
    expect(valueOf(outside, "Gallery.note")).toBe("Absent")
    expect(valueOf(outside, "Museum.lastNote")).toBe('"Blue vase"')
    expect(valueOf(outside, "Gallery exits")).toBe("1")
  }
})

it("drains raised events in order against the new configuration", () => {
  expect(valueOf(play("raise-01", "Submit"), "Checkout.recordedIds")).toBe("[]")
  const publicRun = play("raise-01", "Submit", "RecordSubmission")
  expect(valueOf(publicRun, "Checkout.recordedIds")).toBe('["order-123"]')
  expect(publicRun.seq).toBe(3)
  const raised = play("raise-02", "Submit")
  expect(valueOf(raised, "Checkout.recordedIds")).toBe('["order-123"]')
  expect(valueOf(raised, "Public commands")).toBe("Submit")
  expect(valueOf(raised, "Last send · microsteps")).toBe("2")
  expect(raised.seq).toBe(2)
  const queue = runtime("raise-03")
  expect(valueOf(queue.dispatch("reverse"), "Checkout.recordedIds")).toBe('["audit:order-123","order-123"]')
  const discarded = queue.dispatch("inactive")
  expect(discarded.activePaths).toContain("Submitted")
  expect(issues(destinationOf(discarded.trace.at(-1))!)).toEqual([])
  expect(valueOf(discarded, "Checkout.recordedIds")).toBe("[]")
  expect(valueOf(discarded, "Last send · microsteps")).toBe("1")
  expect(valueOf(queue.dispatch("original"), "Last send · microsteps")).toBe("3")
})

it("separates approval, planned intent, live delivery and receipt deduplication", () => {
  const plain = play("emit-01", "Approve")
  expect(plain.activePaths).toContain("Approved")
  expect(valueOf(plain, "Emit intents")).toBe("0")
  expect(valueOf(plain, "Handler calls")).toBe("0")

  const run = runtime("emit-02")
  const unbound = run.dispatch("unbound")
  const bound = run.dispatch("bound")
  for (const approved of [unbound, bound]) {
    expect(approved.activePaths).toContain("Approved")
    expect(valueOf(approved, "Live order")).toBe("Approved")
    expect(valueOf(approved, "Emit intents")).toBe("1")
    expect(JSON.parse(valueOf(approved, "decision.plan")!)).toMatchObject([
      {
        _tag: "Emit",
        event: { _tag: "ReceiptRequested", orderId: "order-42" },
        origin: { phase: "transition" },
      },
    ])
  }
  expect(valueOf(unbound, "Handler calls")).toBe("0")
  expect(valueOf(unbound, "Delivered order ID")).toBe("None")
  expect(valueOf(bound, "Delivered order ID")).toBe("order-42")
  expect(valueOf(unbound, "Receipts issued")).toBe("0")
  expect(valueOf(bound, "Handler calls")).toBe("1")
  expect(valueOf(bound, "Receipts issued")).toBe("1")
  expect(valueOf(bound, "redelivery")).toBe("fresh")
  const key = valueOf(bound, "idempotencyKey")
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  const replay = run.dispatch("redeliver")
  expect(valueOf(replay, "redelivery")).toBe("redriven")
  expect(valueOf(replay, "idempotencyKey")).toBe(key)
  expect(valueOf(replay, "Handler calls")).toBe("2")
  expect(valueOf(replay, "Receipts issued")).toBe("1")
  expect(replay.trace).toEqual(bound.trace)
  expect(valueOf(run.reset(), "Handler calls")).toBe("0")
})

it("publishes Activity.Done as an explorable reference without Playground steps", () => {
  const { lesson } = wave2bLessons.find(({ lesson }) => lesson.slug === "activity-done")!
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((block) => block._tag === "Explorable")).toHaveLength(1)
  expect(blocks.filter((block) => block._tag === "Code" && block.language === "ts")).toHaveLength(2)
})

it("captures timer input once, then rereads the policy on explicit restart", () => {
  const fixed = play("timer-inputs-01", "BeginWaiting")
  expect(valueOf(fixed, "Captured timer input")).toBe("None")
  expect(valueOf(fixed, "Resolved deadline")).toBe("1600 ms")
  const run = runtime("timer-inputs-02")
  expect(valueOf(run.dispatch("long"), "Resolved deadline")).toBe("2400 ms")
  expect(valueOf(run.dispatch("short"), "Resolved deadline")).toBe("1200 ms")
  const changed = run.dispatch("ChangeDelay")
  expect(valueOf(changed, "Waiting.milliseconds")).toBe("2400 ms")
  expect(valueOf(changed, "Captured timer input")).toBe("1200 ms")
  expect(valueOf(changed, "Resolved deadline")).toBe("1200 ms")
  expect(run.dispatch("1200").activePaths).toContain("Expired")
  run.dispatch("short")
  run.dispatch("ChangeDelay")
  const restarted = run.dispatch("RestartDeadline")
  expect(valueOf(restarted, "Captured timer input")).toBe("2400 ms")
  expect(valueOf(restarted, "Resolved deadline")).toBe("2400 ms")
  expect(run.dispatch("1200").activePaths).toContain("Waiting")
  expect(valueOf(run.dispatch("RestartDeadline"), "Resolved deadline")).toBe("3600 ms")
  expect(run.dispatch("2400").activePaths).toContain("Expired")
})

it("shares the Deadline binding while the two named occurrences race independently", () => {
  const single = runtime("named-timer-occurrences-01")
  expect(valueOf(single.dispatch("BeginWaiting"), "Resolved deadline")).toBe("1400 ms")
  expect(single.dispatch("1400").activePaths).toContain("Expired")
  const pair = runtime("named-timer-occurrences-02")
  const both = pair.dispatch("BeginWaiting")
  expect(valueOf(both, "Mounted timers")).toBe("2")
  expect(valueOf(both, "Reminder ref")).not.toBe(valueOf(both, "Expiration ref"))
  expect(valueOf(both, "Reminder deadline")).toBe("800 ms")
  expect(valueOf(both, "Expiration deadline")).toBe("1900 ms")
  const reminded = pair.dispatch("800")
  expect(reminded.activePaths).toContain("Waiting")
  expect(valueOf(reminded, "Reminder")).toBe("Fired")
  expect(valueOf(reminded, "Expiration")).toBe("Armed")
  expect(valueOf(reminded, "Expiration ref")).toBe(valueOf(both, "Expiration ref"))
  expect(valueOf(reminded, "Mounted timers")).toBe("1")
  expect(valueOf(reminded, "Last Waiting.reminded")).toBe("true")
  const expired = pair.dispatch("1900")
  expect(expired.activePaths).toContain("Expired")
  expect(valueOf(expired, "Expiration")).toBe("Fired")
  expect(valueOf(expired, "Last Waiting.reminded")).toBe("true")
  const swapped = pair.dispatch("swap")
  expect(valueOf(swapped, "Virtual clock")).toBe("0 ms")
  expect(valueOf(swapped, "Reminder deadline")).toBe("1900 ms")
  expect(valueOf(swapped, "Expiration deadline")).toBe("800 ms")
  const early = pair.dispatch("800")
  expect(early.activePaths).toContain("Expired")
  expect(valueOf(early, "Mounted timers")).toBe("0")
  expect(valueOf(early, "Reminder")).toBe("Canceled")
  expect(valueOf(early, "Expiration")).toBe("Fired")
  expect(valueOf(early, "Last Waiting.reminded")).toBe("false")
  expect(pair.dispatch("1900").trace.at(-1)?.outcome).toBe("Noop")
})

it("clears probe results when Lease changes and commits a second cancel without re-entering Holding", () => {
  const bench = new Bench()
  const original = bench.read().live!
  expect(bench.read()).toMatchObject({
    path: "Hold → Holding",
    clock: 0,
    seq: 1,
    entries: 1,
    live: { revision: 1, deadline: 1600 },
  })
  bench.step("advance")
  expect(bench.read()).toMatchObject({ clock: 600, seq: 1, last: { outcome: "Noop" } })
  bench.step("restart")
  const replacement = bench.read().live!
  expect(replacement).toMatchObject({ revision: 2, deadline: 2200 })
  expect(replacement.ref).not.toBe(original.ref)
  bench.step({ ref: original.ref })
  expect(bench.read()).toMatchObject({
    seq: 2,
    live: replacement,
    last: { op: "fireTimer", outcome: "Stale", reason: "Superseded" },
  })
  expect(bench.retired[0]?.verdict).toBe("Stale · Superseded · seq +0")
  bench.step("cancel").step("cancel")
  expect(bench.retired.every((row) => !row.verdict)).toBe(true)
  expect(bench.alreadyUnarmed).toBe(true)
  expect(bench.read()).toMatchObject({
    seq: 4,
    live: undefined,
    last: { step: { outcome: "Handled", committed: true } },
  })
  bench.step({ ref: replacement.ref })
  expect(bench.retired).toMatchObject([
    { timer: replacement, reason: "Cancelled", verdict: "Stale · NotArmed · seq +0" },
    { timer: original, reason: "Restarted" },
  ])
  bench.step("deadline")
  expect(bench.read()).toMatchObject({ clock: 2200, seq: 4, last: { outcome: "Noop" } })
  expect(bench.retired[0]?.verdict).toBe("Stale · NotArmed · seq +0")
  bench.step("restart")
  expect(bench.retired.every((row) => !row.verdict)).toBe(true)
  expect(bench.read()).toMatchObject({ entries: 1, seq: 5, armedAt: 2200, live: { deadline: 3800 } })
  bench.step({ ref: original.ref }).step("short")
  expect(bench.retired.every((row) => !row.verdict)).toBe(true)
  bench.step({ ref: original.ref }).step("deadline")
  expect(bench.retired.every((row) => !row.verdict)).toBe(true)
  expect(bench.read()).toMatchObject({ path: "Hold → Expired", clock: 3000, live: undefined })
  bench.step({ ref: original.ref })
  expect(bench.read().last.reason).toBe("NotArmed")
})

it("uses the patched timer input for subsequent heartbeats and retains four exact refs", () => {
  const bench = new Bench().step("advance").step("short")
  expect(bench.read().live).toMatchObject({ input: { durationMs: 800 }, deadline: 1400 })
  bench.step("heartbeat")
  for (let beats = 1; beats <= 5; beats++) {
    const before = bench.read().live!
    bench.step("deadline")
    expect(bench.read()).toMatchObject({
      entries: 1,
      active: { beats },
      live: { deadline: 1400 + 800 * beats },
    })
    expect(bench.retired.every((row) => !row.verdict)).toBe(true)
    expect(bench.retired[0]).toMatchObject({ timer: before, reason: "Fired" })
    bench.step({ ref: before.ref })
    expect(bench.read().last.reason).toBe("Superseded")
  }
  expect(bench.retired).toHaveLength(4)
  expect(new Set(bench.retired.map(({ timer }) => timer.ref)).size).toBe(4)
  const reset = bench.step("reset")
  expect(reset.retired).toEqual([])
  expect(reset.read()).toMatchObject({
    clock: 0,
    seq: 1,
    active: { beats: 0, heartbeat: false },
    live: { deadline: 1600 },
  })
})
