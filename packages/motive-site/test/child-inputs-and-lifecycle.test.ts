import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { Exporting, Uploading } from "../src/demos/childLifecycle/chart.js"
import { openLab } from "../src/demos/childLifecycle/runtime.js"
import { childInputsAndLifecycle } from "../src/lessons/wave2c/childInputsAndLifecycle.js"
import { sources } from "../src/lessons/wave2c/sources.js"

it("keeps the parent edit out of the captured input, seeded state and running Activity", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openLab
        const start = yield* run("Start")
        expect(start.parent.seq).toBe(2)
        expect(start.active?.child._tag).toBe("Running")
        expect(start.active?.child.instanceId).toBe(start.active?.id)
        expect(start.active?.coordinate).toBe("rev 2 · ms 1 · ord 0 · attempt 1")
        const edited = yield* run("edit")
        expect(edited.parent.seq).toBe(3)
        expect(Option.getOrThrow(edited.parent.at(Exporting)).revision).toBe(2)
        expect(edited.active?.id).toBe(start.active?.id)
        for (const input of [edited.parent.children[0]?.input, edited.uploading, edited.activity])
          expect(input).toMatchObject({ documentId: "guide", revision: 1 })
        const done = yield* run("finish")
        expect(done.history[0]?.child).toMatchObject({ _tag: "Done", value: "guide-r1.pdf" })
        expect(done.active).toBeUndefined()
        expect(done.parent.configuration.at(-1)).toBe("Draft")
        expect(done.parent.seq).toBe(4)
        expect(done.draft.revision).toBe(2)
      }),
    ),
  )
})

it("checks the command and child input at distinct boundaries without committing either", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openLab
        yield* run("Start")
        const draft = yield* run("cancel")
        expect(draft.active).toBeUndefined()
        expect(draft.history[0]?.child._tag).toBe("Cancelled")
        for (const [command, outcome, evidence] of [
          ["empty", "MalformedEvent", "documentId"],
          ["zero", "ChildArmingDefect", "ExportWorker"],
        ] as const) {
          const lab = yield* run(command)
          expect(lab.verdict).toMatchObject({ outcome, before: 3, after: 3 })
          expect(lab.verdict.explanation).toContain(evidence)
          expect(lab.parent.configuration.at(-1)).toBe("Draft")
          expect(lab.parent.children).toHaveLength(0)
          expect(lab.history).toHaveLength(1)
        }
        yield* run("notes")
        yield* run("next")
        const replacement = yield* run("begin")
        expect(replacement.activity).toEqual({ documentId: "notes", revision: 2 })
      }),
    ),
  )
})

it("fences any retired worker in Draft, during replacement and after root interruption", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openLab
        const first = (yield* run("Start")).active!
        yield* run("edit")
        yield* run("cancel")
        expect((yield* run("late:0")).verdict).toMatchObject({ outcome: "Stale", before: 4, after: 4 })
        const second = (yield* run("begin")).active!
        expect(second.id).not.toBe(first.id)
        expect(second.coordinate).toBe("rev 5 · ms 1 · ord 0 · attempt 1")
        expect(second.member.ref).not.toBe(first.member.ref)
        expect(Option.getOrThrow(second.child.at(Uploading)).revision).toBe(2)
        yield* run("cancel")
        const third = (yield* run("begin")).active!
        expect(third.id).not.toBe(second.id)
        for (const index of [0, 1]) {
          for (const [action, outcome] of [
            ["late", "Stale"],
            ["handle", 'InstanceEnded { status: "cancelled" }'],
          ] as const) {
            const lab = yield* run(action + ":" + index)
            expect(lab.verdict).toMatchObject({ outcome, before: 7, after: 7 })
            expect(lab.active?.child.instanceId).toBe(third.id)
            expect(lab.active?.child.seq).toBe(1)
            expect(lab.activity?.revision).toBe(2)
          }
        }
        const interrupted = yield* run("interrupt")
        expect(interrupted.parent._tag).toBe("Interrupted")
        expect(interrupted.active).toBeUndefined()
        expect(interrupted.history.map((worker) => worker.child._tag)).toEqual([
          "Cancelled",
          "Cancelled",
          "Cancelled",
        ])
        expect((yield* run("late:2")).verdict).toMatchObject({
          outcome: "AlreadyTerminal",
          before: 8,
          after: 8,
        })
      }),
    ),
  )
})

it("preserves both beat anchors and the validation table, and shows the running chart verbatim", async () => {
  const { lesson } = childInputsAndLifecycle
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((s) => [s.id, s.headingAlias])).toEqual([
    ["export-lifecycle", undefined],
    ["birth-input-capture", "beat-1"],
    ["cancellation-and-fencing", "beat-2"],
    ["input-boundaries", undefined],
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(1)
  const source = readFileSync(
    join(import.meta.dirname, "../src/demos/childLifecycle/chart.ts"),
    "utf8",
  ).trimEnd()
  expect(blocks.find((b) => b._tag === "Code")).toMatchObject({
    filename: "export-lifecycle.ts",
    code: source,
  })
  await expect(
    "// Generated by child-inputs-and-lifecycle.test.ts --update.\nexport const exportLifecycle = `" +
      source +
      "`\n",
  ).toMatchFileSnapshot("../src/lessons/wave2c/lifecycleSource.ts")
})

it.each(["01", "02"] as const)(
  "loads the original bookmarked Playground program %s on a cold visit",
  async (suffix) => {
    const example = "child-inputs-and-lifecycle-" + suffix
    const browser = createBrowserCatalog()
    const load = browser.loader(SiteRoute.Playground({ search: { example } }))
    await load!()
    const program = browser.catalog.getPlaygroundExample(example)!
    expect(program).toEqual(childInputsAndLifecycle.examples.find((e) => e.id === example))
    expect(program.sourceCode).toBe(sources[`inputs${suffix}`])
    expect(program.beatId).toBeUndefined()
  },
)
