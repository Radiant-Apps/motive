import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Violation,
  issues,
} from "@radiantops/motive"
import { checkSource, checkProgram } from "./checkLessonSource.js"
import { Cause, Effect, Option, Result } from "effect"
import ts from "typescript-ts6"
import { expect, it, onTestFinished } from "vitest"
import { facetDiagnostics } from "./facetDiagnostics.js"
import { compare, initial, preview } from "../src/demos/deepHistory/model.js"
import { inspectReview, sendReview, startReview } from "../src/demos/deepHistory/review.js"
import { edits, inventory } from "./exercisePaths.js"
import { fullSource, previewRange } from "../src/lessons/authoring.js"
import { destinationOf, valueOf } from "../src/lessons/runtime.js"
import { wave2aLessons } from "../src/lessons/wave2a/index.js"
import { CallChart as joinMuted } from "../src/lessons/wave2a/charts/deepEntry.js"
import { CallChart as reconnectingInside } from "../src/lessons/wave2a/charts/callInside.js"
import { program, live, startDoors } from "../src/lessons/wave2a/charts/door.js"
import * as report from "../src/lessons/wave2a/charts/reportTerminal.js"
import * as keep from "../src/lessons/wave2a/charts/reportAlternate.js"
import * as archive from "../src/lessons/wave2a/charts/reportNested.js"
import * as job from "../src/lessons/wave2a/charts/jobTerminal.js"
import * as recover from "../src/lessons/wave2a/charts/jobNested.js"
import * as escalate from "../src/lessons/wave2a/charts/jobAlternate.js"
import * as deep from "../src/lessons/wave2a/charts/editorDeep.js"
import * as timed from "../src/lessons/wave2a/charts/editorTimed.js"

const root = join(import.meta.dirname, "../src/lessons/wave2a")
const workspace = join(import.meta.dirname, "../../..")
function runtime(exampleId: string) {
  const beat = wave2aLessons
    .flatMap(({ lesson }) => lesson.beats)
    .find((b) => b.playgroundExampleId === exampleId)
  if (!beat?.createRuntime) throw new Error("No live example " + exampleId)
  const run = beat.createRuntime()
  onTestFinished(() => run.dispose?.())
  return run
}

it("derives the browser exhibits verbatim from all compiled modules", async () => {
  const charts = join(root, "charts")
  const lines = readdirSync(charts)
    .filter((name) => name.endsWith(".ts"))
    .sort()
    .map((name) => {
      const text = readFileSync(join(charts, name), "utf8").trimEnd()
      const escaped = text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${")
      const key = name.slice(0, -3)
      return "  " + (key.includes("-") ? JSON.stringify(key) : key) + ": `" + escaped + "`,\n"
    })
  const generated =
    "// Generated from wave2a/charts. Refresh with wave2a.test.ts --update.\nexport const sources = {\n" +
    lines.join("") +
    "}\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2a/sources.ts")
})

it("keeps the whole wave browser safe and follows CS1 through CS6", () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((file) => file.isFile())
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    checkSource(file.name, readFileSync(join(file.parentPath, file.name), "utf8"))
  }
})

it("uses exactly the 19 reserved IDs in reading order", () => {
  expect(wave2aLessons.map(({ lesson }) => lesson.id)).toEqual(inventory.map(([, id]) => id))
  const actual = wave2aLessons.flatMap(({ examples }) => examples.map(({ id }) => id))
  expect(actual).toHaveLength(19)
  expect(actual).toEqual(
    inventory.flatMap(([, id, , count]) =>
      Array.from(
        {
          length:
            id === "completion-and-history/deep-history"
              ? 2
              : id === "data-and-queries/data-and-facets"
                ? 3
                : count,
        },
        (_, i) => id.split("/")[1] + "-" + String(i + 1).padStart(2, "0"),
      ),
    ),
  )
})

for (const [experiment, id, title, count, solutions] of inventory) {
  const { lesson, examples } = wave2aLessons.find((item) => item.lesson.id === id)!
  it(experiment + " checks each " + title + " beat, program, focus, chart and live action", () => {
    expect(lesson.title).toBe(title)
    expect(lesson.beats).toHaveLength(count)
    expect(examples.filter((example) => example.beatId)).toHaveLength(count)
    for (const [i, beat] of lesson.beats.entries()) {
      const example = examples[i]!
      expect(beat.id).toBe("beat-" + (i + 1))
      expect(beat.playgroundExampleId).toBe(example.id)
      expect(example.lessonId).toBe(id)
      expect(example.beatId).toBe(beat.id)
      expect(example.mode).toBe("browser")
      expect(Statechart.isStatechart(beat.chart)).toBe(true)
      expect(issues(beat.chart!)).toEqual([])
      expect(example.chart).toBe(beat.chart)
      const { sourceCode } = fullSource(beat, example)
      expect(sourceCode).toBe(example.sourceCode)
      checkProgram(example.filename, sourceCode, beat.sourceCode)
      const { start, end } = previewRange(beat)
      const focus = beat.highlightLines[0]!.startLine
      expect(start).toBeLessThan(focus)
      expect(end).toBeGreaterThanOrEqual(focus)
      const preview = beat.sourceCode.split("\n").slice(start, end).join("\n")
      expect(ts.transpileModule(preview, { reportDiagnostics: true }).diagnostics).toEqual([])
      const run = runtime(example.id)
      const initial = run.snapshot()
      expect(initial.trace.length).toBeGreaterThan(0)
      expect(initial.activePaths).toContain("")
      expect(run.dispatch("undeclared")).toBe(initial)
      expect(initial.actions.some((a) => a.enabled)).toBe(true)
      for (const command of initial.actions.filter((a) => !a.enabled)) {
        expect(run.dispatch(command.id)).toBe(initial)
      }
      for (const command of initial.actions.filter((a) => a.enabled)) {
        expect(run.dispatch(command.id).activePaths).toContain("")
        expect(run.reset()).toEqual(initial)
      }
    }
  })
  it(experiment + " requires live evidence for every exercise and clears it on reset", () => {
    expect(solutions.length === 0).toBe(
      id === "completion-and-history/deep-history" ||
        id === "state-modeling/chart-and-instance" ||
        id === "state-modeling/atomic-states" ||
        id === "data-and-queries/data-and-facets" ||
        id === "data-and-queries/queries" ||
        id === "data-and-queries/query-gen" ||
        id === "data-and-queries/query-fn" ||
        id === "data-and-queries/composing-queries",
    )
    expect(lesson.exercises).toHaveLength(solutions.length)
    for (const [i, exercise] of lesson.exercises.entries()) {
      const beat = lesson.beats.find((b) => b.id === exercise.beatId)!
      const run = runtime(beat.playgroundExampleId)
      expect(exercise.check!(run.snapshot())).toBe(false)
      for (const action of solutions[i]!) {
        const previous = run.snapshot()
        expect(run.dispatch(action)).not.toBe(previous)
      }
      expect(exercise.check!(run.snapshot())).toBe(true)
      expect(exercise.check!(run.reset())).toBe(false)
    }
  })
}

it("uses separate real clients for the same front door and an independent back door", async () => {
  const { front, sameDoor, back } = await Effect.runPromise(program)
  expect(front.configuration).toEqual(["", "Closed", "Closed.Unlocked"])
  expect(sameDoor.configuration).toEqual(front.configuration)
  expect(back.configuration).toEqual(["", "Closed", "Closed.Locked"])
  expect([front.seq, sameDoor.seq, back.seq]).toEqual([2, 2, 1])
  const handles = await Effect.runPromise(
    Effect.gen(function* () {
      const { frontDoor, backDoor, secondHandle } = yield* startDoors
      expect(secondHandle).not.toBe(frontDoor)
      yield* secondHandle.send.UnlockDoor()
      return [yield* frontDoor.snapshot, yield* backDoor.snapshot]
    }).pipe(Effect.provide(live), Effect.scoped),
  )
  expect(handles.map((s) => [s.instanceId, s.seq])).toEqual([
    ["front-door", 2],
    ["back-door", 1],
  ])
})

it("follows the deep initial target and preserves bitrate only below Connected", () => {
  expect(Effect.runSync(Simulator.make(joinMuted)).snapshot.configuration).toEqual([
    "",
    "Connected",
    "Connected.Muted",
  ])
  const run = runtime("compound-states-03")
  run.dispatch("Connect")
  expect(run.dispatch("Mute").activePaths).toContain("Connected.Muted")
  const dropped = run.dispatch("DropNetwork")
  expect(dropped.activePaths).toEqual(["", "Reconnecting"])
  expect(valueOf(dropped, "Inside · Connected.bitrate")).toBe("48 kbps")
  expect(valueOf(dropped, "Beside · Connected.bitrate")).toBe("None")
  const other = run.dispatch("inside")
  expect(other.seq).toBe(dropped.seq)
  expect(destinationOf(other.trace.at(-1))).toBe(reconnectingInside)
  expect(other.activePaths).toEqual(["", "Connected", "Connected.Reconnecting"])
  const idle = run.dispatch("HangUp")
  expect(idle.trace.at(-1)?.outcome).toBe("Handled")
  expect(idle.activePaths).toEqual(["", "Idle"])
  expect(valueOf(idle, "Inside · Connected.bitrate")).toBe("None")
  const outside = run.dispatch("outside")
  expect(outside.trace.at(-1)?.outcome).toBe("Refused")
  expect(outside.seq).toBe(dropped.seq)
})

for (const door of ["Closed", "Open"])
  for (const payment of ["Unpaid", "Paid"]) {
    it("decides Reset once from " + door + " / " + payment, () => {
      const run = runtime("parallel-states-03")
      const winners: string[] = []
      if (door === "Open") {
        run.dispatch("OpenDoor")
        winners.push("Door.Open")
      }
      if (payment === "Paid") {
        run.dispatch("Pay")
        winners.push("Payment.Paid")
      }
      const before = run.snapshot()
      expect(JSON.parse(valueOf(before, "Query.substates(Order)")!)).toEqual({
        Door: { _tag: "Door" },
        Payment: { _tag: "Payment" },
      })
      expect(valueOf(before, "Query.substate(Door)")).toBe(door)
      expect(valueOf(before, "Query.substate(Payment)")).toBe(payment)
      const after = run.dispatch("Reset")
      expect(after.seq).toBe(before.seq + (winners.length ? 1 : 0))
      expect(after.trace).toHaveLength(before.trace.length + 1)
      expect(after.trace.at(-1)?.outcome).toBe(winners.length ? "Handled" : "Refused")
      expect(after.trace.at(-1)?.activePaths).toEqual(after.activePaths)
      expect(after.activePaths).toContain("Door.Closed")
      expect(after.activePaths).toContain("Payment.Unpaid")
      for (const key of ["Winning sources", "Exited together"]) {
        const text = valueOf(after, key)
        expect(text === "None" ? [] : text?.split(", ").sort()).toEqual(winners)
      }
    })
  }

it("moves each region independently without changing the immediate region values", () => {
  const run = runtime("parallel-states-02")
  const initial = run.snapshot()
  run.dispatch("Pay")
  run.dispatch("OpenDoor")
  const closed = run.dispatch("CloseDoor")
  expect(valueOf(closed, "Query.substate(Payment)")).toBe("Paid")
  expect(valueOf(closed, "Query.substates(Order)")).toBe(valueOf(initial, "Query.substates(Order)"))
  expect(run.dispatch("Refund").activePaths).toEqual(initial.activePaths)
})

it("separates atomic labels from results on both running roots", () => {
  const completed = runtime("done-01").dispatch("Finish")
  expect(completed.activePaths).toEqual(["", "Completed"])
  expect(valueOf(completed, "Status")).toBe("Running")
  expect(valueOf(completed, "Report.value")).toBe("None")
  const failed = runtime("error-01").dispatch("FailJob")
  expect(failed.activePaths).toEqual(["", "Failed"])
  expect(valueOf(failed, "Status")).toBe("Running")
  expect(valueOf(failed, "Job.cause")).toBe("None")
})

it("keeps both terminal values and declines a second Finish in the simulator and memory client", async () => {
  const chart = report.ReportChart
  const finish = report.Finish.make({})
  const run = Result.getOrThrow(Effect.runSync(Simulator.make(chart)).send(finish))
  expect(run.snapshot._tag).toBe("Done")
  expect(run.snapshot.value).toBe("Q4 summary")
  expect(Option.getOrThrow(run.snapshot.at(report.Completed)).value).toBe("Q4 summary")
  const again = Result.getOrThrow(run.send(finish))
  expect(again.trace.at(-1)?.outcome).toBe("AlreadyTerminal")
  expect(again.snapshot.seq).toBe(run.snapshot.seq)
  const rejected = await Effect.runPromise(
    Effect.gen(function* () {
      yield* chart.register()
      const client = (yield* chart.client)(Statechart.id("quarterly"))
      yield* client.start()
      yield* client.send.Finish()
      return yield* Effect.flip(client.send.Finish())
    }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped),
  )
  expect(rejected._tag).toBe("InstanceEnded")
})

it("consumes Publishing completion with and without a target on the same Finish", () => {
  expect(issues(keep.ReportChart)).toEqual([])
  const run = runtime("done-03")
  const archived = run.dispatch("Finish")
  expect(archived.activePaths).toEqual(["", "Archived"])
  expect(valueOf(archived, "Archived.summary")).toBe("Q4 summary")
  expect(valueOf(archived, "Status")).toBe("Running")
  const kept = run.dispatch("keep")
  expect(kept.activePaths).toEqual(["", "Publishing", "Publishing.Completed"])
  expect(valueOf(kept, "Status")).toBe("Running")
  expect(valueOf(kept, "Completed.value")).toBe("Q4 summary")
  expect(kept.seq).toBe(archived.seq)
  expect(destinationOf(kept.trace.at(-1))).toBe(keep.ReportChart)
  expect(destinationOf(run.dispatch("archive").trace.at(-1))).toBe(archive.ReportChart)
})

it("reports uncovered nested success and failure even when their owner has no other rules", () => {
  class Report extends State.Compound<Report>()("Report") {
    static states = States.make(() => [Publishing])
  }
  class Publishing extends State.Compound<Publishing>()("Publishing") {
    static states = States.make(() => [Drafting, Completed, Failed])
  }
  class Drafting extends State.Atomic<Drafting>()("Drafting") {}
  class Completed extends State.Done<Completed>()("Completed") {}
  class Failed extends State.Error<Failed>()("Failed") {}
  let uncovered: unknown
  try {
    // @ts-expect-error StateCompletionNeedsHandler also rejects this chart at assembly time.
    Statechart.make(Report)
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    uncovered = error.context
  }
  expect(uncovered).toEqual([
    { _tag: "StateCompletionNeedsHandler", path: "Publishing", detail: expect.stringContaining("Done") },
    { _tag: "StateCompletionNeedsHandler", path: "Publishing", detail: expect.stringContaining("Error") },
  ])
})

it("keeps a targetless error handler in Attempt.Failed", () => {
  const rules = Rules.of<typeof Job>()
  class Job extends State.Compound<Job>()("Job") {
    static states = States.make(() => [Attempt])
  }
  class Attempt extends State.Compound<Attempt>()("Attempt") {
    static states = States.make(() => [Working, job.Failed])
    static rules = rules(this, ({ on }) => [on(State.error(this))])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = rules(this, ({ on }) => [on(job.FailJob, job.Failed, ({ event }) => event.reason)])
  }
  const chart = Statechart.make(Job, { accepts: job.FailJob })
  expect(issues(chart)).toEqual([])
  const fail = job.FailJob.make({ reason: "Health check failed" })
  const { snapshot } = Result.getOrThrow(Effect.runSync(Simulator.make(chart)).send(fail))
  expect(snapshot._tag).toBe("Running")
  expect(snapshot.configuration).toEqual(["", "Attempt", "Attempt.Failed"])
  expect(Option.getOrThrow(snapshot.at(job.Failed)).error).toBe(fail.reason)
  expect(snapshot.cause).toBeUndefined()
})

it("distinguishes root Error from recovery and Escalated with the same modeled cause", () => {
  const fail = job.FailJob.make({ reason: "Health check failed" })
  const failed = Result.getOrThrow(Effect.runSync(Simulator.make(job.JobChart)).send(fail)).snapshot
  expect(failed._tag).toBe("Error")
  expect(Option.getOrThrow(failed.at(job.Failed)).error).toBe(fail.reason)
  expect(failed.cause).toEqual(Cause.fail(fail.reason))
  expect(issues(escalate.JobChart)).toEqual([])
  const escalated = Result.getOrThrow(Effect.runSync(Simulator.make(escalate.JobChart)).send(fail)).snapshot
  expect(escalated._tag).toBe("Escalated")
  expect(escalated.cause).toEqual(failed.cause)
  expect(Option.getOrThrow(escalated.at(escalate.Failed)).error).toBe(fail.reason)
  const run = runtime("error-03")
  const recovered = run.dispatch("FailJob")
  expect(recovered.activePaths).toEqual(["", "NeedsAttention"])
  expect(valueOf(recovered, "Status")).toBe("Running")
  expect(valueOf(recovered, "NeedsAttention.reason")).toBe(fail.reason)
  expect(valueOf(recovered, "Job.cause")).toBe("None")
  const other = run.dispatch("escalate")
  expect(other.seq).toBe(recovered.seq)
  expect(other.activePaths).toEqual(escalated.configuration)
  expect(valueOf(other, "Status")).toBe(escalated._tag)
  expect(destinationOf(other.trace.at(-1))).toBe(escalate.JobChart)
  expect(destinationOf(run.dispatch("recover").trace.at(-1))).toBe(recover.JobChart)
})

it.each([
  ["shallow-history-01", "None", "Workspace.Browsing", "Personal", "None", "None"],
  [
    "shallow-history-02",
    "Workspace → Editing",
    "Workspace.Editing.Title",
    "Newsroom",
    "Night ferry",
    "None",
  ],
])(
  "tests first use, recorded depth and restored fields in %s",
  (id, record, path, workspace, draft, body) => {
    const run = runtime(id)
    expect(run.snapshot().activePaths).toEqual(["", "Paused"])
    const first = run.dispatch("Resume")
    expect(first.activePaths).toEqual(["", "Workspace", "Workspace.Browsing"])
    expect(valueOf(first, "Recorded states")).toBe("None")
    for (const event of edits.slice(1)) run.dispatch(event)
    const before = run.snapshot()
    expect(before.activePaths.at(-1)).toBe("Workspace.Editing.Body")
    expect(valueOf(before, "Workspace.workspaceLabel")).toBe("Newsroom")
    expect(valueOf(before, "Editing.draftTitle")).toBe("Night ferry")
    expect(valueOf(before, "Body.bodyText")).toBe("Last crossing at nine.")
    const paused = run.dispatch("Pause")
    expect(paused.activePaths).toEqual(["", "Paused"])
    expect(valueOf(paused, "Recorded states")).toBe(record)
    const after = run.dispatch("Resume")
    expect(after.activePaths.at(-1)).toBe(path)
    expect(after.activePaths).not.toContain("Workspace.Recent")
    expect(valueOf(after, "Workspace.workspaceLabel")).toBe(workspace)
    expect(valueOf(after, "Editing.draftTitle")).toBe(draft)
    expect(valueOf(after, "Body.bodyText")).toBe(body)
  },
)

it("branches the same draft at the paused frame and the pre-pause checkpoint", () => {
  const { short, full, saved, fork, recovered } = compare({
    ...initial,
    restart: true,
    bodyText: 'A "quoted" line.',
  })
  expect(saved?.seq).toBe(7)
  for (const { paused, result } of [short, full]) {
    expect(paused.seq).toBe(8)
    expect(paused.configuration).toEqual(["", "Paused"])
    expect(paused.timers).toEqual([])
    expect(result).toMatchObject({
      workspace: "Newsroom",
      title: "Night ferry",
      entries: 2,
      delta: 1,
      seq: 9,
      left: 30,
    })
    expect(result.ref).not.toBe(saved?.timers[0]?.ref)
  }
  expect(short.result).toMatchObject({
    tree: ["Editor", "Workspace", "Editing", "Title"],
    body: undefined,
    history: ["Workspace", "Editing"],
  })
  expect(full.result).toMatchObject({
    tree: ["Editor", "Workspace", "Editing", "Body"],
    body: 'A "quoted" line.',
    history: ["Workspace", "Editing", "Body"],
  })
  expect(fork).toMatchObject({
    seq: 7,
    tree: full.result.tree,
    body: full.result.body,
    history: [],
    entries: 1,
    delta: 0,
    ref: saved?.timers[0]?.ref,
    left: 30,
  })
  expect(recovered).toBe(18)
  expect(JSON.parse(preview(full.paused, full.history, true))).toEqual(full.history)
  expect(
    JSON.parse(preview(full.paused, full.history, false))["Workspace.Recent"]["Workspace.Editing.Body"]
      .bodyText,
  ).toBe(full.result.body)
})

it("runs both missing-record defaults and never invents a fork", () => {
  const { short, full, fork } = compare({ ...initial, first: true })
  for (const { result } of [short, full])
    expect(result).toMatchObject({
      tree: ["Editor", "Workspace", "Browsing"],
      workspace: "Personal",
      entries: 0,
      history: [],
      ref: undefined,
      seq: 2,
    })
  expect(fork).toBeUndefined()
})

it.each([0, 12, 25])("distinguishes recovery after %i seconds from a full-duration fork", (elapsed) => {
  const state = { ...initial, elapsed, seconds: 18 }
  const { short, full, fork, due } = compare(state)
  expect(due).toBe(Math.max(0, 12 - elapsed))
  for (const lane of [short.result, full.result, fork]) expect(lane?.left).toBe(12)
  for (const choice of [{ fire: true }, { seconds: 36 }]) {
    const sent = compare({ ...state, ...choice })
    expect([sent.short.result, sent.full.result, sent.fork].map((l) => [l?.left, l?.seq])).toEqual([
      [0, 10],
      [0, 10],
      [0, 8],
    ])
  }
})

it("raises Legal completion again only on the deep branch of a paused review", () => {
  const approved = sendReview(startReview(), "Approve")
  const paused = sendReview(sendReview(approved, "Read"), "Pause")
  expect(inspectReview(paused)).toMatchObject({ paused: true, completions: 1 })
  expect(inspectReview(sendReview(paused, "ResumeDeep"))).toMatchObject({
    legal: "Approved",
    editorial: "InReview",
    completions: 2,
  })
  expect(inspectReview(sendReview(paused, "ResumeShallow"))).toMatchObject({
    legal: "Waiting",
    editorial: "Waiting",
    completions: 1,
  })
  expect(inspectReview(sendReview(sendReview(approved, "Pause"), "ResumeDeep"))).toMatchObject({
    legal: "Approved",
    editorial: "Waiting",
    completions: 2,
  })
})

it("changes only the history depth and contrasts fresh mounted work with an exact checkpoint fork", () => {
  expect(
    readFileSync(join(root, "charts/editorTimed.ts"), "utf8").replace(
      "State.ShallowHistory",
      "State.DeepHistory",
    ),
  ).toBe(readFileSync(join(root, "charts/editorDeep.ts"), "utf8"))
  expect(issues(timed.EditorChart)).toEqual([])
  const event = deep.EditorEvent.cases
  let run = Effect.runSync(deep.start)
  for (const command of [
    event.Resume.make({}),
    event.EditWorkspace.make({ label: "Letters" }),
    event.BeginEditing.make({}),
    event.RenameDraft.make({ title: "Dispatch" }),
    event.EditBody.make({}),
    event.WriteBody.make({ text: "Arrived." }),
  ])
    run = Result.getOrThrow(run.send(command))
  const saved = run.snapshot
  expect(Option.getOrThrow(saved.at(deep.Editor)).entries).toBe(1)
  expect(saved.timers).toMatchObject([{ status: "Running", deadline: 30_000 }])
  const paused = Result.getOrThrow(run.send(event.Pause.make({})))
  expect(paused.snapshot.timers).toEqual([])
  const resumed = Result.getOrThrow(paused.send(event.Resume.make({}))).snapshot
  expect(resumed.configuration).toEqual(saved.configuration)
  expect(Option.getOrThrow(resumed.at(deep.Workspace)).workspaceLabel).toBe("Letters")
  expect(Option.getOrThrow(resumed.at(deep.Editing)).draftTitle).toBe("Dispatch")
  expect(Option.getOrThrow(resumed.at(deep.Body)).bodyText).toBe("Arrived.")
  expect(Option.getOrThrow(resumed.at(deep.Editor)).entries).toBe(2)
  expect(resumed.timers).toMatchObject([{ status: "Running" }])
  expect(resumed.timers[0]!.ref).not.toBe(saved.timers[0]!.ref)
  const fork = Effect.runSync(
    Simulator.fromSnapshot(deep.EditorChart, saved, { timers: { Autosave: 30_000 } }),
  )
  expect(fork.trace).toEqual([])
  expect(fork.snapshot.seq).toBe(saved.seq)
  expect(fork.snapshot.states).toEqual(saved.states)
  expect(fork.snapshot.timers).toEqual(saved.timers)
  expect(Option.getOrThrow(fork.snapshot.at(deep.Editor)).entries).toBe(1)
})

it.each([
  ["typescript-ts6", "6.0.3"],
  ["typescript", "7.0.2"],
] as const)(
  "compiles all 19 programs and prose with %s, then rejects only the documented lines",
  (compiler, version) => {
    const dir = mkdtempSync(join(workspace, ".wave2a-"))
    onTestFinished(() => rmSync(dir, { force: true, recursive: true }))
    symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "junction")
    const write = (filename: string, code: string) => writeFileSync(join(dir, filename), code)
    write("package.json", JSON.stringify({ type: "module", private: true }))
    write(
      "tsconfig.json",
      JSON.stringify({
        extends: "../tsconfig.base.json",
        compilerOptions: { types: ["node"], noEmit: true, skipLibCheck: false },
        include: ["*.ts"],
      }),
    )
    const compilerRoot = join(workspace, "node_modules", compiler)
    expect(JSON.parse(readFileSync(join(compilerRoot, "package.json"), "utf8")).version).toBe(version)
    function compile() {
      const result = spawnSync(
        process.execPath,
        [
          "--max-old-space-size=4096",
          join(compilerRoot, "bin/tsc"),
          "-p",
          ".",
          "--pretty",
          "false",
          "--noErrorTruncation",
        ],
        { cwd: dir, encoding: "utf8", timeout: 180_000 },
      )
      if (result.error) throw result.error
      return { status: result.status, diagnostics: result.stdout + result.stderr }
    }
    const files = new Map<string, string>()
    const witnesses: Array<{
      name: string
      line: number
      state: string
      code: string
      diagnostic: string
    }> = []
    for (const { lesson, examples } of wave2aLessons) {
      for (const example of examples) write("program-" + example.id + ".ts", example.sourceCode)
      for (const section of lesson.proseSections)
        for (const block of section.blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          const { filename: name } = block
          const partial = lesson.id === "data-and-queries/queries" && name === "packing-queries.ts"
          if (!name || !/^(?!w2[a-f]-)[\w.-]+\.ts$/u.test(name) || (files.has(name) && !partial))
            throw new Error("Invalid or duplicate prose filename " + name)
          const code = [files.get(name), block.code].filter(Boolean).join("\n\n")
          files.set(name, code)
          if (partial) checkSource(name, block.code)
          checkSource(name, code)
          expect(code).toMatch(/^import /u)
          write(name, code)
          const witness =
            /^\/\/ StrictReadMustBeProvablyActive<"(\w+)", "perspective">\n\/\/ export const illegal = /mu.exec(
              code,
            )
          if (witness) {
            const line = code.slice(0, witness.index).split("\n").length + 1
            witnesses.push({
              name,
              line,
              state: witness[1]!,
              diagnostic: "StrictReadMustBeProvablyActive",
              code: code.replace(/^\/\/ export const illegal = /mu, "export const illegal = "),
            })
          }
          if (name === "query-fn-invalid-anchor.ts") {
            const lines = code.split("\n")
            const unchecked = code.replace(/@ts-expect-error /gu, "")
            for (const [index, text] of lines.entries()) {
              const diagnostic = text.split("@ts-expect-error ")[1]?.replace("< ", "<")
              if (diagnostic)
                witnesses.push({ name, line: index + 2, state: "Packing", diagnostic, code: unchecked })
            }
          }
          if (name === "publishing-in-place.ts" || name === "escalate-attempt.ts") {
            const lines = code.split("\n")
            const handler = lines.findIndex((line) => line.includes("[on(State."))
            if (handler < 0) throw new Error("Missing completion handler in " + name)
            lines[handler] = ""
            witnesses.push({
              name,
              line: lines.findIndex((line) => line.includes("Statechart.make(")) + 1,
              state: name === "publishing-in-place.ts" ? "Publishing.Done" : "Attempt.Error",
              diagnostic: "StateCompletionNeedsHandler",
              code: lines.join("\n"),
            })
          }
        }
    }
    expect(files.size).toBe(30)
    for (const code of files.values()) expect(code).toMatch(/^export /mu)
    for (const name of ["packing-list.ts", "packing-queries.ts"])
      expect(files.get(name)).toBe(readFileSync(join(root, "charts", name), "utf8").trimEnd())
    expect(witnesses).toHaveLength(7)
    expect(compile()).toEqual({ status: 0, diagnostics: "" })
    for (const { name, code } of witnesses) write(name, code)
    const facets = Object.entries(facetDiagnostics(files))
    for (const [law, source] of facets) write("reject-" + law + ".ts", source)
    const { status, diagnostics } = compile()
    expect([1, 2]).toContain(status)
    const errors = diagnostics.trim().split(/\n(?=\S.*\(\d+,\d+\): error TS)/u)
    for (const [law] of facets) {
      const failures = errors.filter((message) => message.startsWith("reject-" + law + ".ts("))
      if (failures.length !== 1)
        throw new Error("Expected one " + law + " diagnostic\n" + failures.join("\n"))
      expect(failures[0]!.split(": error TS")[1]).toContain(law)
    }
    expect(errors).toHaveLength(witnesses.length + facets.length)
    for (const { name, line, state, diagnostic } of witnesses) {
      const message = errors.find((text) => text.startsWith(name + "(" + line + ","))
      if (!message) throw new Error("Missing diagnostic at " + name + "(" + line + ")\n" + diagnostics)
      expect(message).toContain(diagnostic)
      expect(message).toContain(state)
    }
  },
  365_000,
)
