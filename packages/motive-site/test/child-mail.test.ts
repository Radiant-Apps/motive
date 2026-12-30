import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Ready, RenderJobChart, Replace } from "../src/demos/mail/export-mail.js"
import { BeginExport, DocumentExportChart, ForceFinish } from "../src/demos/mail/entry-newborn-send.js"
import { BatchExportChart, Batching, DispatchNext, FinishPrimary } from "../src/demos/mail/family-mail.js"
import { EnvelopeRun, FamilyRun } from "../src/demos/mail/runtime.js"
import { childMailAndSend } from "../src/lessons/wave2c/childMailAndSend.js"
import { Run } from "../src/lessons/wave2c/lab.js"

it("keeps a local parent command out of the child mailbox", () => {
  const run = new EnvelopeRun().dispatch("local")
  run.dispatch("export")
  expect(run.parent.frame.seq).toBe(2)
  expect(run.parent.plan).toEqual([])
  expect(run.envelope).toBeUndefined()
  expect(run.child.frame.seq).toBe(1)
  expect(run.child.state).toBe("Waiting")
})

it("holds the captured recipient through replacement and delivers only the next envelope", () => {
  const run = new EnvelopeRun()
  const id = run.child.frame.instanceId
  run.dispatch("export")
  expect(run.envelope).toMatchObject({
    id,
    matches: true,
    address: "Render",
    documentId: "guide-42",
    ref: run.slot!.ref,
  })
  expect(run.child.frame.seq).toBe(1)
  run.dispatch("replace")
  expect(run.parent.plan.map((i) => i._tag)).toEqual(["Stop", "Start"])
  expect(run.retired!.frame._tag).toBe("Cancelled")
  expect(run.child.frame.instanceId).not.toBe(id)
  expect(run.envelope).toMatchObject({ id, matches: false })
  const fresh = run.child.frame
  run.dispatch("deliver")
  expect(run.child.frame).toBe(fresh)
  expect(run.result).toBe("Fenced · Retired recipient")
  expect(run.parent.frame.seq).toBe(3)
  run.dispatch("export").dispatch("deliver")
  expect(run.result).toBe("Handled · Render delivered")
  expect(run.child.state).toBe("Rendering")
  expect(run.child.frame.seq).toBe(2)
  run.dispatch("finish")
  expect(run.child.frame._tag).toBe("Done")
  expect(Option.getOrThrow(run.parent.frame.at(Ready)).artifactId).toBe("guide-42")
  expect(run.slot).toBeUndefined()
  expect(run.dispatch("reset").parent.frame.seq).toBe(1)
})

it("distinguishes a send on re-entry from a send followed by re-entry", () => {
  const SendFirst = Schema.TaggedStruct("SendFirst", {})
  const Renderer = RenderJobChart.as("Renderer")
  const rules = Rules.of<typeof Exporting>()
  class Exporting extends State.Atomic<Exporting>()("Exporting", {
    replace: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  }) {
    static rules = rules(this, ({ spawn, on, always }) => [
      spawn(Renderer),
      on(Renderer.Done),
      on(Replace, Exporting).send(Renderer.events.Finish).reenter(),
      on(SendFirst)
        .send(Renderer.events.Finish)
        .update(Exporting, () => ({ replace: true })),
      always(Exporting)
        .when(({ state }) => state.replace)
        .reenter(),
    ])
  }
  const run = new Run(Statechart.make(Exporting, { accepts: [Replace, SendFirst] }))
  const before = run.frame
  expect(() => run.step({ _tag: "Event", event: Replace.make({}) })).toThrow("ChildSendTargetMustExist")
  expect(() => run.step({ _tag: "Event", event: SendFirst.make({}) })).toThrow("SendTargetMustBeRunning")
  expect(run.frame).toBe(before)
})

it("rolls back missing, removed and settled recipients without disturbing the other member", () => {
  const run = new FamilyRun()
  const epub = run.epub.frame
  function refused(action: string, law: string) {
    const previous = run.parent.frame
    run.dispatch(action)
    expect(run.verdict).toMatchObject({
      result: law,
      committed: false,
      before: previous.seq,
      after: previous.seq,
    })
    expect(run.parent.frame).toBe(previous)
    expect(run.queue).toEqual(["pdf", "epub"])
    expect(run.epub.frame).toBe(epub)
  }
  refused("missing", "ChildSendTargetMustExist")
  refused("drop", "SendTargetMustBeRunning")
  run.dispatch("pdf")
  expect(run.verdict).toMatchObject({ before: 1, after: 2, committed: true })
  expect(run.verdict!.detail).toContain('to("pdf", { documentId: "guide-42" })')
  expect(run.pdf.state).toBe("Rendering")
  run.dispatch("settle")
  expect(run.pdf.state).toBe("Rendered")
  expect(run.parent.frame.children.find((m) => m.key === "pdf")!.status).toBe("Settled")
  expect(run.parent.frame.seq).toBe(3)
  refused("settled", "SendTargetMustBeRunning")
  refused("drop", "SendTargetMustBeRunning")
})

it("queues newborn mail after Start and keeps a fixed batch despite a queue update", () => {
  const doc = new Run(DocumentExportChart)
  doc.step({ _tag: "Event", event: BeginExport.make({ documentId: "guide-42" }) })
  expect(doc.plan.map((i) => i._tag)).toEqual(["Start", "Send"])
  expect(doc.plan[1]).toMatchObject({ address: "Render", member: { ref: doc.frame.children[0]!.ref } })
  doc.step({ _tag: "Event", event: ForceFinish.make({}) })
  expect(doc.plan[0]).toMatchObject({ _tag: "Send", address: "Finish" })
  const batch = new Run(BatchExportChart)
  batch.step({ _tag: "Event", event: DispatchNext.make({}) })
  expect(batch.plan[0]).toMatchObject({ _tag: "Send", address: "Render", member: { key: "pdf" } })
  expect(Option.getOrThrow(batch.frame.at(Batching)).queue).toEqual(["epub"])
  batch.step({ _tag: "Event", event: FinishPrimary.make({}) })
  expect(batch.plan[0]).toMatchObject({ _tag: "Send", address: "Finish", member: { key: "pdf" } })
})

it("keeps the two experiments and the copied modules together on the reference page", async () => {
  const { lesson } = childMailAndSend
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.exercises).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "local-by-default",
    "singular-and-family-sends",
    "ref-fencing",
    "address",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const examples = blocks.filter((b) => b._tag === "Code")
  expect(examples.map((b) => b.filename)).toEqual([
    "export-mail.ts",
    "entry-newborn-send.ts",
    "family-mail.ts",
  ])
  let generated = "// Generated by child-mail.test.ts --update.\n"
  for (const [i, name] of ["exportMail", "newborn", "familyMail"].entries()) {
    const block = examples[i]!
    const source = readFileSync(
      join(import.meta.dirname, "../src/demos/mail", block.filename!),
      "utf8",
    ).trimEnd()
    generated +=
      "export const " + name + " = `" + source.replaceAll("`", "\\`").replaceAll("${", "\\${") + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2c/mailSources.ts")
})
