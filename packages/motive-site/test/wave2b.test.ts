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
const exampleIds = lessonIds.flatMap((id) => {
  const slug = id.split("/")[1]!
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
  expect(wave2bLessons.map((item) => item.lesson.slug)).toEqual(Object.keys(proofs))
  expect(examples).toHaveLength(42)
  expect(examples.map((item) => item.id)).toEqual(exampleIds)
  expect(Object.keys(sources)).toHaveLength(42)
  expect(readdirSync(join(root, "charts")).sort()).toEqual(
    Object.keys(sources)
      .map((key) => key + ".ts")
      .sort(),
  )
  for (const { lesson, examples: programs } of wave2bLessons) {
    const count = triples.includes(lesson.slug) ? 3 : 2
    expect(programs).toHaveLength(count)
    expect(lesson.beats).toHaveLength(count)
    for (const [index, beat] of lesson.beats.entries()) {
      const id = lesson.slug + "-0" + (index + 1)
      const key = id.replace(/-([a-z0-9])/gu, (_, letter: string) => letter.toUpperCase())
      const source = readFileSync(join(root, "charts", key + ".ts"), "utf8").trimEnd()
      expect(sources).toHaveProperty(key, source)
      expect(beat.playgroundExampleId).toBe(id)
      expect(beat.sourceCode).toBe(source)
      const program = programs[index]!
      expect(program.id).toBe(id)
      expect(program.mode).toBe("browser")
      expect(program.sourceCode).toBe(source)
      expect(program.chart).toBe(beat.chart)
      expect(program.beatId).toBe(beat.id)
      expect(program.lessonId).toBe(lesson.id)
      expect(source).toMatch(/^import /u)
      expect(Statechart.isStatechart(beat.chart)).toBe(true)
      expect(issues(beat.chart!)).toEqual([])
      const { start, end } = previewRange(beat)
      const focus = beat.highlightLines[0]!.startLine
      expect(start).toBeLessThan(focus)
      expect(end).toBeGreaterThanOrEqual(focus)
      const excerpt = source.split("\n").slice(start, end).join("\n")
      expect(ts.transpileModule(excerpt, { reportDiagnostics: true }).diagnostics).toEqual([])
    }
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
  for (const example of examples) check(example.id + ".ts", example.sourceCode)
})

it.each(["typescript-ts6", "typescript"])(
  "compiles standalone Playground files with %s",
  (compiler) => {
    const dir = mkdtempSync(join(site, ".wave2b-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    for (const example of examples) writeFileSync(join(dir, example.id + ".ts"), example.sourceCode)
    for (const { lesson } of wave2bLessons) {
      const blocks = lesson.proseSections.flatMap((section) => section.blocks)
      for (const [index, block] of blocks.entries()) {
        if (block._tag === "Code" && block.language === "ts")
          writeFileSync(join(dir, lesson.slug + "-prose-" + index + ".ts"), block.code)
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
    update: "platform",
    raise: "reverse",
    "activity-done": "approved-42",
    "activity-error": "unavailable",
  }
  for (const { lesson } of wave2bLessons) {
    expect(lesson.exercises.length).toBeGreaterThan(0)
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

it("distinguishes a decoded send, a decoding failure and an unknown public tag", () => {
  const one = runtime("event-schemas-01")
  expect(valueOf(one.dispatch("Refresh"), "Response")).toBe("Handled")
  const reload = one.dispatch("Reload")
  expect(valueOf(reload, "Schema error")).toContain("Refresh")
  expect(valueOf(reload, "Response")).toBe("No send")
  const ping = one.dispatch("Ping")
  expect(valueOf(ping, "Decoded")).toBe('{"_tag":"Ping"}')
  expect(valueOf(ping, "Declared accepts")).toBe("Refresh")
  expect(valueOf(ping, "Response")).toContain("EventTagMustBelongToChartAlphabet")
  expect(ping.trace).toHaveLength(2)
  const two = runtime("event-schemas-02")
  expect(valueOf(two.dispatch("trim"), "Decoded")).toBe('{"_tag":"ChangeMessage","message":"Platform 4"}')
  for (const id of ["empty", "number"]) {
    const invalid = two.dispatch(id)
    expect(valueOf(invalid, "Schema error")).toContain("message")
    expect(valueOf(invalid, "Board.message")).toBe("Platform 4")
    expect(invalid.seq).toBe(2)
  }
  expect(valueOf(two.dispatch("Ping"), "Response")).toContain("EventTagMustBelongToChartAlphabet")
})

it("selects only the active listener and first eligible branch", () => {
  expect(play("on-01", "UnlockDoor").trace.at(-1)).toMatchObject({ outcome: "Refused", seq: 1 })
  expect(
    play("on-02", "UnlockDoor", "UnlockDoor")
      .trace.slice(1)
      .map((row) => row.outcome),
  ).toEqual(["Handled", "Refused"])
  expect(play("match-01", "0000").trace.at(-1)?.outcome).toBe("Refused")
  expect(play("match-01", "0000", "1234").activePaths).toContain("Unlocked")
  const keypad = runtime("match-02")
  expect(keypad.dispatch("0000").trace.at(-1)).toMatchObject({
    outcome: "Handled",
    activePaths: ["", "Denied"],
  })
  keypad.dispatch("NewAttempt")
  expect(keypad.dispatch("9999").activePaths).toContain("Maintenance")
  const swapped = keypad.dispatch("swap")
  expect(swapped.activePaths).toContain("Unlocked")
  expect(issues(destinationOf(swapped.trace.at(-1))!)).toEqual([])
  keypad.dispatch("NewAttempt")
  expect(keypad.dispatch("1234").activePaths).toContain("Unlocked")
  expect(keypad.dispatch("swap").activePaths).toContain("Unlocked")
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
  for (const id of [
    "internal-descendant-transitions-01",
    "internal-descendant-transitions-02",
    "reenter-01",
  ]) {
    const profile = play(id, "SaveDraft", "SelectProfile")
    expect(valueOf(profile, "Exited")).toBe("Workspace.Overview")
    expect(valueOf(profile, "Workspace.draft")).toBe('"Q3 plan"')
    expect(valueOf(profile, "Workspace entries")).toBe("1")
    expect(valueOf(profile, "DraftTimer ref now")).toBe(valueOf(profile, "DraftTimer ref at start"))
  }
  expect(
    play("internal-descendant-transitions-01", "SelectProfile", "SelectProfile").trace.at(-1)?.outcome,
  ).toBe("Refused")
  const restarted = play("reenter-02", "SaveDraft", "SelectProfile")
  expect(valueOf(restarted, "Exited")).toBe("Workspace.Overview → Workspace")
  expect(valueOf(restarted, "Entered")).toBe("Workspace → Workspace.Profile")
  expect(valueOf(restarted, "DraftTimer ref now")).not.toBe(valueOf(restarted, "DraftTimer ref at start"))
})

it("counts initial entry and saves the local note on either departure", () => {
  expect(valueOf(play("entry-01", "VisitGiftShop", "EnterGallery"), "Gallery entries")).toBe("0")
  const lobby = play("entry-02", "EnterGallery", "ReturnToLobby")
  expect(valueOf(lobby, "Lobby entries now")).toBe("2")
  expect(valueOf(lobby, "Gallery entries")).toBe("1")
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

it("patches only selected fields and folds against the preceding update", () => {
  const bare = play("update-01", "platform")
  expect(bare.trace.at(-1)?.outcome).toBe("Handled")
  expect(valueOf(bare, "Sign.message")).toBe("Welcome")
  const patch = play("update-02", "platform")
  expect(valueOf(patch, "Sign.message")).toBe("Platform 4")
  expect(valueOf(patch, "Sign.revision")).toBe("0")
  expect(valueOf(patch, "Sign.foldedMessage")).toBe('""')
  const fold = play("update-03", "platform", "boarding")
  expect(valueOf(fold, "Sign.foldedMessage")).toBe('"Now boarding"')
  expect(valueOf(fold, "Sign.revision")).toBe("2")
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

it("observes both success payloads and retains only the field copied into Accepted", () => {
  for (const id of ["activity-done-01", "activity-done-02"]) {
    const run = runtime(id)
    expect(valueOf(run.snapshot(), "Mounted activities")).toBe("1")
    expect(valueOf(run.snapshot(), "ReviewOrder.input")).toBe('{"orderId":"order-42"}')
    for (const code of ["approved-42", "approved-99"]) {
      const accepted = run.dispatch(code)
      expect(accepted.activePaths).toContain("Accepted")
      expect(accepted.trace.at(-1)?.trigger).toBe("ReviewOrder.Done")
      expect(valueOf(accepted, "Mounted activities")).toBe("0")
      expect(valueOf(accepted, "event.value.approvalCode")).toBe(code)
      expect(valueOf(accepted, "Accepted.approvalCode")).toBe(id.endsWith("01") ? "None retained" : code)
    }
  }
})

it("keeps the modeled error, cause and destination fields distinct", () => {
  for (const id of ["activity-error-01", "activity-error-02"]) {
    const run = runtime(id)
    for (const [choice, reason] of [
      ["unavailable", "risk service unavailable"],
      ["limited", "provider rate limited"],
    ] as const) {
      const failed = run.dispatch(choice)
      expect(failed.activePaths).toContain("NeedsReview")
      expect(failed.trace.at(-1)?.trigger).toBe("ReviewOrder.Error")
      expect(valueOf(failed, "Mounted activities")).toBe("0")
      expect(valueOf(failed, "event.error._tag")).toBe("ReviewUnavailable")
      expect(valueOf(failed, "event.error.reason")).toBe(reason)
      expect(valueOf(failed, "event.cause")).toBe("Fail")
      expect(valueOf(failed, "NeedsReview.reason")).toBe(id.endsWith("01") ? "None retained" : reason)
    }
    const accepted = run.dispatch("approved-42")
    expect(accepted.activePaths).toContain("Accepted")
    expect(valueOf(accepted, "event.error.reason")).toBe("None")
    expect(valueOf(accepted, "NeedsReview.reason")).toBe("Absent")
  }
})

it("distinguishes a host command, a spent timer and exit before expiry", () => {
  const plain = play("timers-and-arm-01", "BeginWaiting", "Expire")
  expect(plain.activePaths).toContain("Expired")
  expect(valueOf(plain, "Mounted timers")).toBe("0")
  expect(valueOf(plain, "Virtual clock")).toBe("0 ms")
  const half = play("timers-and-arm-02", "BeginWaiting", "800")
  expect(valueOf(half, "Mounted timers")).toBe("1")
  expect(valueOf(half, "Resolved deadline")).toBe("1600 ms")
  expect(valueOf(half, "Virtual clock")).toBe("800 ms")
  const spent = play("timers-and-arm-02", "BeginWaiting", "1600", "1600")
  expect(spent.activePaths).toContain("Waiting")
  expect(valueOf(spent, "Mounted timers")).toBe("0")
  expect(spent.trace.slice(-2).map((row) => row.outcome)).toEqual(["Step", "Noop"])
  const completed = play("timers-and-arm-03", "BeginWaiting", "800", "Complete", "1000", "retired")
  expect(valueOf(completed, "Virtual clock")).toBe("1800 ms")
  expect(valueOf(completed, "Mounted timers")).toBe("0")
  expect(completed.activePaths).toContain("Completed")
  expect(completed.trace.at(-2)).toMatchObject({ seq: 3, outcome: "Noop" })
  expect(completed.trace.at(-1)).toMatchObject({ seq: 3, outcome: "Stale", summary: "NotArmed" })
  expect(play("timers-and-arm-03", "BeginWaiting", "1600").activePaths).toContain("Expired")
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

it("spends a void Done exactly once with or without a target", () => {
  for (const [id, target] of [
    ["timer-done-01", "Waiting"],
    ["timer-done-02", "Expired"],
  ] as const) {
    const run = runtime(id)
    const waiting = run.dispatch("BeginWaiting")
    const fired = run.dispatch("1300")
    expect(valueOf(waiting, "Resolved deadline")).toBe("1300 ms")
    expect(fired.seq).toBe(waiting.seq + 1)
    expect(fired.activePaths).toContain(target)
    expect(valueOf(fired, "Mounted timers")).toBe("0")
    expect(valueOf(fired, "IdleDeadline.Done payload")).toBe("void (undefined)")
    expect(valueOf(fired, "Retired ref")).toBe(valueOf(waiting, "Current ref"))
    const duplicate = run.dispatch("retired")
    expect(duplicate.activePaths).toEqual(fired.activePaths)
    expect(duplicate.trace.at(-1)).toMatchObject({
      trigger: "fireTimer",
      outcome: "Stale",
      summary: "NotArmed",
      seq: fired.seq,
    })
  }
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

it("rejects a superseded ref, expires its replacement and rearms after cancellation", () => {
  const run = runtime("restart-and-cancel-01")
  const initial = run.dispatch("BeginWaiting")
  expect(valueOf(initial, "Resolved deadline")).toBe("1600 ms")
  run.dispatch("600")
  const restarted = run.dispatch("RestartDeadline")
  expect(restarted.activePaths).toContain("Waiting")
  expect(valueOf(restarted, "Resolved deadline")).toBe("2200 ms")
  expect(valueOf(restarted, "Current ref")).not.toBe(valueOf(initial, "Current ref"))
  expect(valueOf(restarted, "Retired ref")).toBe(valueOf(initial, "Current ref"))
  const stale = run.dispatch("retired")
  expect(stale.trace.at(-1)).toMatchObject({
    trigger: "fireTimer",
    outcome: "Stale",
    summary: "Superseded",
    seq: restarted.seq,
  })
  expect(valueOf(stale, "Current ref")).toBe(valueOf(restarted, "Current ref"))
  const expired = run.dispatch("1600")
  expect(expired.activePaths).toContain("Expired")
  expect(valueOf(expired, "Virtual clock")).toBe("2200 ms")

  const cancel = runtime("restart-and-cancel-02")
  const armed = cancel.dispatch("BeginWaiting")
  const stopped = cancel.dispatch("CancelDeadline")
  expect(stopped.activePaths).toContain("Waiting")
  expect(valueOf(stopped, "Mounted timers")).toBe("0")
  expect(valueOf(stopped, "Retired ref")).toBe(valueOf(armed, "Current ref"))
  expect(cancel.dispatch("1600").trace.at(-1)).toMatchObject({ outcome: "Noop", seq: stopped.seq })
  expect(cancel.dispatch("retired").trace.at(-1)).toMatchObject({
    trigger: "fireTimer",
    outcome: "Stale",
    summary: "NotArmed",
    seq: stopped.seq,
  })
  const rearmed = cancel.dispatch("RestartDeadline")
  expect(rearmed.activePaths).toContain("Waiting")
  expect(valueOf(rearmed, "Mounted timers")).toBe("1")
  expect(valueOf(rearmed, "Resolved deadline")).toBe("3200 ms")
  expect(valueOf(rearmed, "Current ref")).not.toBe(valueOf(armed, "Current ref"))
  expect(cancel.dispatch("1600").activePaths).toContain("Expired")
})
