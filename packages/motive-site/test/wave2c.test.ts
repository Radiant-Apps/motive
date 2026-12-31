import { spawnSync } from "node:child_process"
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { issues, Query, Selection, Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Deferred, Effect, Exit, Option, Stream } from "effect"
import ts from "typescript-ts6"
import { expect, it, onTestFinished } from "vitest"
import { syllabus, paths } from "./exercisePaths.js"
import { previewRange } from "../src/lessons/authoring.js"
import { valueOf } from "../src/lessons/runtime.js"
import { wave2cLessons } from "../src/lessons/wave2c/index.js"
import { sources } from "../src/lessons/wave2c/sources.js"
import * as gateway from "../src/lessons/wave2c/charts/ports03.js"
import * as recovered from "../src/lessons/wave2c/charts/retry02.js"
import * as exhausted from "../src/lessons/wave2c/charts/retry03.js"
import * as retained from "../src/lessons/wave2c/charts/spawn02.js"
import * as retired from "../src/lessons/wave2c/charts/spawn03.js"
import * as artwork from "../src/lessons/wave2c/charts/named02.js"
import * as shipping from "../src/lessons/wave2c/charts/fixed02.js"
import * as identity from "../src/lessons/wave2c/charts/identity03.js"
import * as queue from "../src/lessons/wave2c/charts/epochs02.js"
import * as rollout from "../src/lessons/wave2c/charts/regions03.js"
import * as views from "../src/lessons/wave2c/charts/views02.js"

const root = join(import.meta.dirname, "../src/lessons/wave2c")
const workspace = join(import.meta.dirname, "../../..")
const programs = wave2cLessons.flatMap(({ lesson, examples }, i) => {
  const [id, base] = syllabus[i]!
  return lesson.beats.map((beat, index) => {
    const number = String(index + 1).padStart(2, "0")
    const key = (base + number) as keyof typeof sources
    return { lesson, beat, example: examples[index]!, key, id, exampleId: id.split("/")[1] + "-" + number }
  })
})
function start(key: keyof typeof sources) {
  return programs.find((p) => p.key === key)!.beat.createRuntime!()
}
function literal(value: string) {
  const quote = String.fromCharCode(96)
  return (
    quote +
    value
      .replaceAll("\\", "\\\\")
      .replaceAll(quote, "\\" + quote)
      .replaceAll("${", "\\${") +
    quote
  )
}
it("derives the entire source catalog verbatim from the compiled chart modules", async () => {
  const folder = join(root, "charts")
  const files = readdirSync(folder).sort()
  expect(files).toEqual(programs.map((p) => p.key + ".ts").sort())
  const generated =
    "// Generated from charts by wave2c.test.ts --update.\nexport const sources = {\n" +
    files
      .map((f) => "  " + f.slice(0, -3) + ": " + literal(readFileSync(join(folder, f), "utf8")) + ",\n")
      .join("") +
    "}\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2c/sources.ts")
  expect(Object.keys(sources).sort()).toEqual(files.map((f) => f.slice(0, -3)))
  for (const { key, example, beat } of programs) {
    expect(example.sourceCode).toBe(readFileSync(join(folder, key + ".ts"), "utf8"))
    expect(beat.sourceCode).toBe(example.sourceCode)
  }
})
it("keeps every browser file and every copied program within the current authoring rules", () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => ({ filename: f.name, sourceCode: readFileSync(join(f.parentPath, f.name), "utf8") }))
  for (const { filename, sourceCode } of [...files, ...programs.map((p) => p.example)]) {
    expect(sourceCode).not.toMatch(
      /node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema|StatechartProxy/u,
    )
    expect(analyzeChartStyleSource(filename, sourceCode)).toEqual([])
  }
})
it("publishes the canonical twenty lessons and forty-six browser programs in reading order", () => {
  expect(wave2cLessons.map((p) => p.lesson.id)).toEqual(syllabus.map(([id]) => id))
  expect(programs).toHaveLength(46)
  for (const [i, { lesson, examples }] of wave2cLessons.entries()) {
    expect(lesson.beats).toHaveLength(syllabus[i]![2])
    expect(examples).toHaveLength(lesson.beats.length)
    expect(lesson.exercises.map((e) => e.beatId)).toEqual(lesson.beats.map((beat) => beat.id))
  }
})
for (const { lesson, beat, example, id, key, exampleId } of programs) {
  it(exampleId + " has a checked chart, a complete preview and a reachable exercise", () => {
    expect(lesson.id).toBe(id)
    expect(example.id).toBe(exampleId)
    expect(example.lessonId).toBe(id)
    expect(example.beatId).toBe(beat.id)
    expect(beat.playgroundExampleId).toBe(exampleId)
    expect(example.mode).toBe("browser")
    expect(example.chart).toBe(beat.chart)
    const chart = beat.chart!
    expect(Statechart.isStatechart(chart)).toBe(true)
    expect(issues(chart)).toEqual([])
    expect(beat.relatedCharts?.length ?? 0).toBe(beat.sourceCode.match(/spawn\(/gu)?.length ?? 0)
    for (const child of beat.relatedCharts ?? []) {
      expect(Statechart.isStatechart(child)).toBe(true)
      expect(issues(child)).toEqual([])
    }
    const { start: from, end } = previewRange(beat)
    const lines = beat.sourceCode.split("\n")
    expect(beat.highlightLines.length).toBeGreaterThan(0)
    expect(beat.highlightLines[0]!.startLine).toBeGreaterThan(from)
    expect(beat.highlightLines[0]!.startLine).toBeLessThanOrEqual(end)
    for (const range of beat.highlightLines) expect(lines[range.startLine - 1]?.trim()).toBeTruthy()
    expect(
      ts.transpileModule(lines.slice(from, end).join("\n"), { reportDiagnostics: true }).diagnostics,
    ).toEqual([])
    const exercise = lesson.exercises.find((e) => e.beatId === beat.id)!
    const run = start(key)
    const initial = run.snapshot()
    expect(initial.trace.length).toBeGreaterThan(0)
    expect(exercise.check!(initial)).toBe(false)
    for (const action of initial.actions.filter((a) => a.enabled)) {
      expect(run.dispatch(action.id).activePaths).toContain("")
      expect(run.reset()).toEqual(initial)
    }
    for (const id of paths[key].split(" ")) {
      const before = run.snapshot()
      expect(run.dispatch("undeclared")).toBe(before)
      for (const disabled of before.actions.filter((a) => !a.enabled))
        expect(run.dispatch(disabled.id)).toBe(before)
      expect(before.actions.find((a) => a.id === id)?.enabled).toBe(true)
      const next = run.dispatch(id)
      expect(next.activePaths).toContain("")
      for (const path of next.activePaths) expect([...chart.paths.values()]).toContain(path)
    }
    expect(exercise.check!(run.snapshot())).toBe(true)
    expect(run.reset()).toEqual(initial)
  })
}

it.each(["typescript-ts6", "typescript"])(
  "checks each standalone program and prose snippet with %s",
  (compiler) => {
    const dir = mkdtempSync(join(import.meta.dirname, "../.wave2c-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const files = new Map(programs.map(({ example }) => [example.id + ".ts", example.sourceCode]))
    for (const { lesson } of wave2cLessons)
      for (const { blocks } of lesson.proseSections)
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          expect(block.filename).toMatch(/^(?!w2[a-f]-)[\w.-]+\.ts$/u)
          expect(files.has(block.filename!)).toBe(false)
          files.set(block.filename!, block.code)
        }
    expect(files.size).toBeGreaterThan(46)
    for (const [name, text] of files) writeFileSync(join(dir, name), text)
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "../../../tsconfig.base.json",
        compilerOptions: { strict: true, skipLibCheck: false, noEmit: true, types: ["node"] },
        include: ["*.ts"],
      }),
    )
    const result = spawnSync(
      process.execPath,
      [join(workspace, "node_modules", compiler, "bin/tsc"), "-p", dir, "--pretty", "false"],
      { cwd: dir, encoding: "utf8", timeout: 180000 },
    )
    if (result.error) throw result.error
    expect({ status: result.status, diagnostics: result.stdout + result.stderr }).toEqual({
      status: 0,
      diagnostics: "",
    })
  },
  190000,
)
it("holds completion outside the parent commit and distinguishes child retention from retirement", () => {
  for (const key of ["done01", "done02"] as const) {
    const run = start(key)
    const id = valueOf(run.snapshot(), "Child instance")
    const held = run.dispatch("render")
    expect(held.seq).toBe(1)
    expect(valueOf(held, "Child sequence")).toBe("2")
    expect(valueOf(held, "Delivery")).toBe("Held")
    expect(valueOf(held, "Parent slot")).toBe("Running")
    const complete = run.dispatch("deliver")
    expect(complete.seq).toBe(2)
    expect(valueOf(complete, "Child instance")).toBe(id)
    expect(valueOf(complete, "Parent slot")).toBe(key === "done01" ? "Settled" : "Retired")
  }
})
it("separates public validation, child construction and fenced old outcomes", () => {
  const run = start("inputs02")
  expect(valueOf(run.dispatch("invalid"), "Result")).toBe("SchemaError")
  expect(valueOf(run.dispatch("zero"), "Result")).toBe("ChildArmingDefect")
  expect(run.snapshot().seq).toBe(1)
  const worker = valueOf(run.dispatch("begin"), "Worker")
  expect(valueOf(run.dispatch("cancel"), "Result")).toBe("Cancelled")
  const next = run.dispatch("begin")
  expect(valueOf(next, "Worker")).not.toBe(worker)
  expect(valueOf(next, "Previous worker")).toBe(worker)
  expect(run.dispatch("late").seq).toBe(next.seq)
  expect(run.snapshot().trace.at(-1)?.outcome).toBe("Stale")
})
it("saves only reasons that crossed the terminal boundary", () => {
  const run = start("error02")
  run.dispatch("translate")
  expect(valueOf(run.dispatch("deliver"), "Saved reasons")).toBe("1")
  run.reset()
  run.dispatch("escalate")
  expect(valueOf(run.dispatch("deliver"), "Saved reasons")).toBe("2")
})
it("keeps held mail addressed to its retired recipient", () => {
  const run = start("mail03")
  const held = run.dispatch("export")
  expect(valueOf(held, "Envelope")).toBe("Render · guide-42")
  expect(valueOf(run.dispatch("replace"), "Child instance")).not.toBe(valueOf(held, "Child instance"))
  expect(valueOf(run.dispatch("release"), "Mail")).toBe("Retired recipient")
  expect(valueOf(run.snapshot(), "Child state")).toBe("Waiting")
  run.dispatch("export")
  expect(valueOf(run.dispatch("release"), "Child state")).toBe("Rendering")
})
it("commits each subscribed position once and starts a fresh cursor on replacement", () => {
  const run = start("emissions02")
  run.dispatch("emit")
  run.dispatch("emit")
  const gap = run.dispatch("second")
  expect(valueOf(gap, "Delivery")).toBe("Gap")
  expect(gap.seq).toBe(1)
  const one = run.dispatch("first")
  expect(valueOf(one, "Parent progress")).toBe("40%")
  const duplicate = run.dispatch("first")
  expect(valueOf(duplicate, "Delivery")).toBe("Duplicate")
  expect(duplicate.seq).toBe(one.seq)
  const two = run.dispatch("second")
  expect(valueOf(two, "childThrough")).toBe("2")
  const retried = run.dispatch("retry")
  expect(valueOf(retried, "Attempt")).toBe("2")
  expect(valueOf(retried, "childThrough")).toBe("0")
  expect(valueOf(retried, "Child instance")).not.toBe(valueOf(two, "Child instance"))
  run.dispatch("emit")
  expect(valueOf(run.dispatch("first"), "childThrough")).toBe("1")
  const restarted = run.dispatch("restart")
  expect(valueOf(restarted, "Attempt")).toBe("1")
  expect(valueOf(restarted, "childThrough")).toBe("0")
  expect(valueOf(restarted, "Child instance")).not.toBe(valueOf(two, "Child instance"))
})
it("distinguishes an inactive Activity slot, an unexpected interruption and cancellation", () => {
  const rendering = start("activity01")
  rendering.dispatch("die")
  const refreshed = rendering.dispatch("refresh")
  expect(valueOf(refreshed, "State")).toBe("Rendering")
  expect(valueOf(refreshed, "Render")).toBe("Retired")
  const run = start("causes02")
  expect(valueOf(run.dispatch("interrupt"), "Defect")).toBe("ActivityInterruptedWithoutCancellation")
  expect(valueOf(run.snapshot(), "Evidence")).toBe("0 Interrupt")
  run.reset()
  expect(valueOf(run.dispatch("cancel"), "Channel")).toBe("—")
  run.reset()
  expect(valueOf(run.dispatch("reverse"), "Evidence")).toBe("0 Die · 1 Fail")
  expect(valueOf(run.snapshot(), "State")).toBe("Halted")
})
it("shows occurrence references and the supervising handler’s fresh incident ID", () => {
  const run = start("childDefect02")
  run.dispatch("die")
  run.dispatch("renderer")
  const last = run.dispatch("publisher")
  const id = valueOf(last, "Publisher incident")
  expect(id).toMatch(/^incident-[0-9a-f-]{36}$/u)
  expect(new Set([valueOf(last, "RenderEdition ref"), valueOf(last, "Renderer ref"), id, "—"]).size).toBe(4)
  run.reset()
  run.dispatch("die")
  run.dispatch("renderer")
  expect(valueOf(run.dispatch("publisher"), "Publisher incident")).not.toBe(id)
})
it("delays the modeled result and bypasses retry for defects", () => {
  const run = start("retry03")
  const first = run.dispatch("charge")
  expect(valueOf(first, "State")).toBe("Charging")
  expect(valueOf(first, "ChargeCard")).toBe("Retrying")
  const second = run.dispatch("retry")
  expect(valueOf(second, "idempotencyKey")).toBe(valueOf(first, "idempotencyKey"))
  expect(valueOf(first, "includeAttempt")).toBe("ChargeCard · gen 1 · attempt 1")
  expect(valueOf(second, "includeAttempt")).toBe("ChargeCard · gen 1 · attempt 2")
  const wire = "Wire key with attempt"
  expect(valueOf(second, wire)).not.toBe(valueOf(first, wire))
  expect(run.dispatch("charge").trace.map((t) => t.trigger)).toEqual([
    "Start",
    "ChargeCard.WaitRetry",
    "Retry",
    "ChargeCard.Error",
  ])
  run.reset()
  const key = valueOf(run.snapshot(), "idempotencyKey")
  expect(valueOf(run.dispatch("defect"), "State")).toBe("Halted")
  expect(valueOf(run.snapshot(), "Attempt")).toBe("1")
  expect(valueOf(run.snapshot(), "idempotencyKey")).toBe(key)
  expect(valueOf(run.snapshot(), "includeAttempt")).toBe("ChargeCard · gen 1 · attempt 1")
  expect(valueOf(run.snapshot(), wire)).toBe(valueOf(first, wire))
  expect(valueOf(run.snapshot(), "Policy evaluations")).toBe("0")
  run.reset()
  const attempt1 = run.dispatch("charge")
  const attempt1Key = valueOf(attempt1, "idempotencyKey")
  run.dispatch("retry")
  const secondDefect = run.dispatch("defect")
  expect(valueOf(secondDefect, "State")).toBe("Halted")
  expect(valueOf(secondDefect, "ChargeCard")).toBe("Retired")
  expect(valueOf(secondDefect, "Attempt")).toBe("2")
  expect(valueOf(secondDefect, "idempotencyKey")).toBe(attempt1Key)
  expect(valueOf(secondDefect, "includeAttempt")).toBe("ChargeCard · gen 1 · attempt 2")
  expect(valueOf(secondDefect, wire)).toBe(valueOf(second, wire))
  expect(valueOf(secondDefect, "Policy evaluations")).toBe("1")
})
it("selects the guarded remedy, the fallback, the exact supervisor and its scope", () => {
  const run = start("dispositions02")
  for (const [action, state] of [
    ["done", "Live"],
    ["typo", "NeedsChanges"],
    ["other", "Blocked"],
    ["die", "Halted"],
    ["index", "IndexOffline"],
  ] as const) {
    run.reset()
    expect(valueOf(run.dispatch(action), "State")).toBe(state)
  }
})

for (const kind of ["fixed", "instance"] as const) {
  it("delivers both aliases and both audit sources with the " + kind + " Gateway Layer", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const receipts: string[] = []
        const ready = yield* Deferred.make<void>()
        const record = (receipt: string) => {
          receipts.push(receipt)
          if (receipts.length === 4) Deferred.doneUnsafe(ready, Effect.void)
        }
        const layer = kind === "fixed" ? gateway.fixedGateway(record) : gateway.perOrderGateway(record)
        yield* gateway.OrderChart.register().pipe(Effect.provide(layer))
        const order = (yield* gateway.OrderChart.client)(Statechart.id("order-42"))
        yield* order.start()
        yield* Deferred.await(ready)
        const prefix = kind === "fixed" ? "demo" : "order-42"
        expect(receipts.sort()).toEqual(
          ["Deposit", "Balance"]
            .flatMap((part) => ["issued ", "accepted "].map((phase) => phase + prefix + "-" + part))
            .sort(),
        )
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
    )
  })
}

for (const path of ["success", "exhaustion", "defect"] as const) {
  it("uses the live payment policy for " + path, async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const calls: Array<[number, string]> = []
        const record = (attempt: number, key: string) => calls.push([attempt, key])
        if (path === "success") yield* recovered.PaymentChart.register(recovered.paymentBindings(record))
        else if (path === "exhaustion")
          yield* exhausted.PaymentChart.register(exhausted.paymentBindings(record))
        else
          yield* exhausted.PaymentChart.register({
            activities: { ChargeCard: () => Effect.die("adapter") },
            retries: {
              RetryOnce: () => {
                throw new Error("Defects must bypass retry")
              },
            },
          })
        const engine = yield* StatechartEngine.StatechartEngine
        yield* engine.start("Payment", "order")
        const outcome = yield* engine.changes("Payment", "order").pipe(
          Stream.filter((c) => !c.snapshot.activities.length),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        )
        expect(outcome.snapshot.configuration).toContain(
          path === "success" ? "Paid" : path === "exhaustion" ? "Declined" : "Halted",
        )
        expect(calls.map((c) => c[0])).toEqual(path === "defect" ? [] : [1, 2])
        expect(new Set(calls.map((c) => c[1])).size).toBe(path === "defect" ? 0 : 1)
        expect(outcome.snapshot.states.at(-1)).toMatchObject(
          path === "success"
            ? { receipt: "receipt-42" }
            : path === "exhaustion"
              ? { lastFailure: "card declined" }
              : { _tag: "Halted" },
        )
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
    )
  })
}

for (const [m, status] of [
  [retained, "Settled"],
  [retired, "Retired"],
] as const) {
  it("runs a live identity check with its parent slot " + status, async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* m.IdentityCheckChart.register()
        yield* status === "Settled"
          ? retained.OnboardingChart.register()
          : retired.OnboardingChart.register()
        const engine = yield* StatechartEngine.StatechartEngine
        yield* engine.start("Onboarding", "applicant")
        const initial = yield* engine.snapshot("Onboarding", "applicant")
        const member = initial.children[0]!
        const child = (yield* m.IdentityCheckChart.client)(Identity.child(member))
        expect((yield* child.snapshot).seq).toBe(1)
        yield* child.send.Verify({ record: "Ada" })
        const after = yield* engine.changes("Onboarding", "applicant").pipe(
          Stream.filter((c) => c.snapshot.seq > initial.seq),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        )
        expect(after.snapshot.children[0]?.status ?? "Retired").toBe(status)
        expect(after.snapshot.configuration).toContain(status === "Settled" ? "Verifying" : "Approved")
        expect(after.snapshot.children[0]?.exit).toEqual(
          status === "Settled" ? Exit.succeed("Ada") : undefined,
        )
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
    )
  })
}

it.each(["hero", "thumbnail"])("settles %s first and restarts only its owner", (first) => {
  const run = start("named02")
  const second = first === "hero" ? "thumbnail" : "hero"
  const initial = run.snapshot()
  const other = second === "hero" ? "Hero" : "Thumbnail"
  const own = first === "hero" ? "Hero" : "Thumbnail"
  expect(valueOf(run.dispatch(first), other + " ref")).toBe(valueOf(initial, other + " ref"))
  expect(valueOf(run.dispatch(second), own)).toBe(first + ".png")
  const restarted = run.dispatch("restart" + own)
  expect(valueOf(restarted, own)).toBe("Running")
  expect(valueOf(restarted, own + " ref")).not.toBe(valueOf(initial, own + " ref"))
  expect(valueOf(restarted, other)).toBe(second + ".png")
  expect(valueOf(run.dispatch(first), own)).toBe(first + ".png")
})

it("rejects duplicate iterable keys atomically and completes an empty capture immediately", () => {
  const run = start("fixed02")
  const initial = valueOf(run.snapshot(), "Captured")
  const duplicate = run.dispatch("duplicate")
  const failed = run.dispatch("rearm")
  expect(valueOf(failed, "Capture")).toBe("DuplicateMember")
  expect(failed.seq).toBe(duplicate.seq)
  expect(valueOf(failed, "Captured")).toBe(initial)
  expect(valueOf(run.dispatch("empty"), "Captured")).toBe(initial)
  const empty = run.dispatch("rearm")
  expect(valueOf(empty, "Captured")).toBe("∅")
  expect(valueOf(empty, "Deliveries.Done")).toBe("{}")
})

it("separates initial emptiness, finishing in place and removing the last running watcher", () => {
  const run = start("dynamic02")
  expect(valueOf(run.dispatch("empty"), "Lifecycle")).toBe("—")
  const opened = run.dispatch("both")
  expect(valueOf(opened, "Lifecycle")).toBe("MemberAdded guide → MemberAdded spec")
  const finished = run.dispatch("finish")
  expect(valueOf(finished, "Mounted")).toBe("guide · spec")
  expect(valueOf(finished, "Lifecycle")).toMatch(/Settled$/u)
  expect(valueOf(run.dispatch("clear"), "Lifecycle")).toMatch(/MemberRemoved spec → Empty$/u)
  run.reset()
  const closed = run.dispatch("close")
  expect(valueOf(closed, "Lifecycle")).toBe("MemberAdded guide → MemberRemoved guide → Settled → Empty")
  expect(valueOf(closed, "Previous roster")).toBe("guide")
})

it("fences the retired guide by its generation while keeping the logical key", () => {
  const run = start("identity03")
  const first = run.snapshot()
  for (const field of ["revision", "microstep", "ordinal", "attempt"])
    expect(valueOf(first, field)).toMatch(/^\d+$/u)
  const edited = run.dispatch("edit")
  expect(valueOf(edited, "ref")).toBe(valueOf(first, "ref"))
  expect(valueOf(edited, "Admitted input")).toBe("guide-v1.md")
  const restarted = run.dispatch("restart")
  expect(valueOf(restarted, "ref")).not.toBe(valueOf(first, "ref"))
  expect(valueOf(restarted, "Admitted input")).toBe("guide-v1.md")
  run.dispatch("remove")
  const reopened = run.dispatch("add")
  expect(valueOf(reopened, "ref")).not.toBe(valueOf(restarted, "ref"))
  expect(valueOf(reopened, "Old ref")).toBe(valueOf(restarted, "ref"))
  expect(valueOf(reopened, "Admitted input")).toBe("guide-v2.md")
  const stale = run.dispatch("late")
  expect(stale.trace.at(-1)?.outcome).toBe("Stale")
  expect(stale.seq).toBe(reopened.seq)
  expect(valueOf(stale, "Exit")).toBe("Pending")
})

it("applies a changed capture width and appended job only at subsequent barriers", () => {
  const run = start("epochs02")
  run.dispatch("resize")
  run.dispatch("enqueue")
  const first = run.dispatch("index")
  expect(valueOf(first, "Captured")).toBe("A · B")
  expect(valueOf(first, "Queue")).toBe("B · C · D · E · F")
  for (const key of ["C", "D", "E", "F"]) expect(valueOf(run.dispatch("index"), "Captured")).toBe(key)
  const end = run.dispatch("index")
  expect(valueOf(end, "Epoch sizes")).toBe("2 → 1 → 1 → 1 → 1")
  expect(valueOf(end, "State")).toBe("Drained")
})

it("consumes a mixed Exit record only while the final member leaves its owner active", () => {
  const run = start("regions03")
  for (const halt of [false, true]) {
    run.reset()
    run.dispatch("finish-us-east")
    run.dispatch("reject-eu-west")
    if (halt) run.dispatch("stop")
    const last = run.dispatch("die-ap-south")
    expect(valueOf(last, "State")).toBe(halt ? "Halted" : "Reviewed")
    expect(valueOf(last, "Mounted")).toBe("0")
    expect(valueOf(last, "Regions.Done")).toBe(
      halt ? "Retired" : "ap-south Defect · eu-west Failure · us-east Success",
    )
  }
})

it("shows recorded outcomes, missing keys, replacement drift and both levels of absence", () => {
  const run = start("views02")
  const success = run.dispatch("finish-guide")
  const replacement = run.dispatch("replace")
  expect(valueOf(replacement, "guide ref")).not.toBe(valueOf(success, "guide ref"))
  expect(valueOf(replacement, "Counted events")).toBe("1")
  expect(valueOf(replacement, "Settled now")).toBe("0")
  expect(valueOf(run.dispatch("fail-spec"), "spec")).toBe("Some(Failure)")
  expect(valueOf(run.dispatch("remove"), "guide")).toBe("Missing")
  expect(valueOf(run.dispatch("clear"), "Site")).toBe("Some({})")
  const paused = run.dispatch("pause")
  expect(valueOf(paused, "Watching selection")).toBe("None")
  expect(valueOf(paused, "Site")).toBe("None")
  expect(valueOf(run.dispatch("resume"), "Site")).toBe("Some({})")
})

function inMemory<E>(effect: Effect.Effect<void, E, StatechartEngine.StatechartEngine>) {
  return Effect.runPromise(
    effect.pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
  )
}
function waitFor(
  engine: StatechartEngine.StatechartEngine["Service"],
  name: string,
  ready: (frame: Frame) => boolean,
) {
  return engine.changes(name, "live").pipe(
    Stream.filter((change) => ready(change.snapshot)),
    Stream.runHead,
    Effect.map((row) => Option.getOrThrow(row).snapshot),
  )
}

it("runs both named sites through one live renderer", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* artwork.ArtworkChart.register(artwork.bindings)
      const client = (yield* artwork.ArtworkChart.client)(Statechart.id("live"))
      yield* client.start()
      const first = yield* waitFor(engine, "Artwork", (frame) => !frame.activities.length)
      expect(Option.getOrThrow(first.at(artwork.Hero)).file).toBe("hero.png")
      expect(Option.getOrThrow(first.at(artwork.Preview)).file).toBe("thumbnail.png")
      yield* client.send.RestartThumbnail()
      const next = yield* waitFor(
        engine,
        "Artwork",
        (frame) => frame.seq > first.seq && !frame.activities.length,
      )
      expect(Option.getOrThrow(next.at(artwork.Preview)).file).toBe("thumbnail.png")
      expect(next.seq).toBe(first.seq + 2)
    }),
  )
})

it("keeps the live delivery roster across edits and rearms from the new request", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* shipping.ShippingChart.register({ activities: { DeliverPackage: () => Effect.never } })
      const client = (yield* shipping.ShippingChart.client)(Statechart.id("live"))
      yield* client.start()
      const members = (yield* client.snapshot).activities
      expect(members.map((m) => m.key)).toEqual(["alpha", "beta", "gamma"])
      yield* client.send.Edit({ keys: ["delta", "beta"] })
      expect((yield* client.snapshot).activities.map((m) => m.ref)).toEqual(members.map((m) => m.ref))
      yield* client.send.Rearm()
      const next = (yield* client.snapshot).activities
      expect(next.map((m) => m.key)).toEqual(["beta", "delta"])
      expect(next[0]!.ref).not.toBe(members[1]!.ref)
      yield* client.send.Edit({ keys: [] })
      yield* client.send.Rearm()
      expect(Option.getOrThrow((yield* client.snapshot).at(shipping.Delivering)).receipts).toEqual([])
    }),
  )
})

it("controls a live keyed watcher without replacing its admitted input", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* identity.WorkspaceChart.register({ activities: { WatchDocument: () => Effect.never } })
      const client = (yield* identity.WorkspaceChart.client)(Statechart.id("live"))
      yield* client.start()
      const first = (yield* client.snapshot).activities[0]!
      yield* client.send.Edit({ path: "guide-v2.md" })
      expect((yield* client.snapshot).activities[0]!.ref).toBe(first.ref)
      yield* client.send.Restart({ key: "guide" })
      const restarted = (yield* client.snapshot).activities[0]!
      expect(restarted.ref).not.toBe(first.ref)
      expect(restarted.input).toBe("guide-v1.md")
      yield* client.send.Cancel({ key: "guide" })
      expect((yield* client.snapshot).activities[0]!.exit).toEqual(Exit.interrupt())
      yield* client.send.SetOpen({ open: false })
      expect((yield* client.snapshot).activities).toHaveLength(0)
      yield* client.send.SetOpen({ open: true })
      const fresh = (yield* client.snapshot).activities[0]!
      expect(fresh.ref).not.toBe(restarted.ref)
      expect(fresh.input).toBe("guide-v2.md")
    }),
  )
})

it("drains all five jobs through successive live batches", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const indexed: string[] = []
      yield* queue.QueueChart.register({
        activities: {
          IndexJob: ({ input }) =>
            Effect.sync(() => {
              indexed.push(input)
            }),
        },
      })
      yield* engine.start("JobQueue", "live")
      const last = yield* waitFor(engine, "JobQueue", (frame) => frame.configuration.includes("Drained"))
      expect(indexed.sort()).toEqual(["A", "B", "C", "D", "E"])
      expect(Option.getOrThrow(last.at(queue.JobQueue)).queue).toEqual([])
    }),
  )
})

it("routes keyed child mail and preserves a locally handled failure at the live barrier", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* rollout.RegionChart.register()
      yield* rollout.RolloutChart.register()
      const client = (yield* rollout.RolloutChart.client)(Statechart.id("live"))
      yield* client.start()
      yield* client.send.FinishRegion({ key: "us-east" })
      yield* client.send.RejectRegion({ key: "eu-west" })
      yield* client.send.FinishRegion({ key: "ap-south" })
      const last = yield* waitFor(engine, "Rollout", (frame) => frame.configuration.includes("Reviewed"))
      expect(Option.getOrThrow(last.at(rollout.Reviewed)).results).toEqual({
        "us-east": Exit.succeed("deployed"),
        "eu-west": Exit.fail("quota"),
        "ap-south": Exit.succeed("deployed"),
      })
      expect(last.children).toHaveLength(0)
    }),
  )
})

it("projects live Query.each and both optional forms from the same frame", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* views.WorkspaceChart.register({ activities: { WatchDocument: () => Effect.never } })
      const client = (yield* views.WorkspaceChart.client)(Statechart.id("live"))
      const strict = views.WorkspaceChart.at(views.Watching).select(Query.each(views.Watchers))
      // @ts-expect-error Watching can be inactive here. Also exercise the dynamic read below.
      const unsafe = views.WorkspaceChart.at(views.Workspace).select(Query.each(views.Watchers))
      yield* client.start()
      const initial = yield* client.snapshot
      const rows = Option.getOrThrow(Selection.option(strict, initial))
      expect(rows.guide?.exit).toEqual(Option.none())
      expect(Selection.option(views.watcherView, initial)).toEqual(Option.some(rows))
      expect(Selection.option(views.workspaceView, initial)).toEqual(Option.some(Option.some(rows)))
      yield* client.send.Pause()
      const paused = yield* client.snapshot
      expect(Selection.option(strict, paused)).toEqual(Option.none())
      expect(() => Selection.option(unsafe, paused)).toThrow("StrictEachReadRequiresMountedSite")
      yield* client.send.Resume()
      const empty = yield* client.snapshot
      for (const view of [views.workspaceView, views.optionalView]) {
        expect(Selection.option(view, paused)).toEqual(Option.some(Option.none()))
        expect(Selection.option(view, empty)).toEqual(Option.some(Option.some({})))
      }
    }),
  )
})

it("requires a successful guide settlement before replacement and a subsequent pause and resume", () => {
  const lesson = wave2cLessons.find((p) => p.lesson.slug === "dynamic-family-views")!.lesson
  const exercise = lesson.exercises[1]!
  for (const commands of [
    "finish-spec replace pause resume",
    "replace finish-guide pause resume",
    "fail-guide replace pause resume",
    "finish-guide pause resume open replace pause resume",
    "finish-guide replace pause resume",
  ]) {
    const run = lesson.beats[1]!.createRuntime!()
    for (const command of commands.split(" ")) run.dispatch(command)
    expect(exercise.check!(run.snapshot())).toBe(commands === "finish-guide replace pause resume")
  }
})
