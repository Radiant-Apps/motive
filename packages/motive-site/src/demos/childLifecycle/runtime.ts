import {
  Statechart,
  StatechartEngine,
  type Frame,
  type Snapshot,
  type StatechartClient,
} from "@radiantops/motive"
import { Delivery, Identity, Kernel } from "@radiantops/motive/driver"
import { Deferred, Effect, Exit, Layer, Option, Schema } from "effect"
import {
  DocumentChart,
  Draft,
  ExportInput,
  Exporting,
  ExportJobChart,
  ExportWorker,
  UploadDocument,
  Uploading,
} from "./chart.js"

type Input = typeof ExportInput.Type
export interface Worker {
  readonly handle: StatechartClient.ChildClient<typeof ExportWorker>
  readonly number: number
  readonly member: Snapshot.Member
  readonly input: Input
  readonly id: string
  readonly coordinate: string
  readonly child: Frame
}
interface Verdict {
  readonly action: string
  readonly outcome: string
  readonly explanation: string
  readonly before: number
  readonly after: number
}
export interface Lab {
  readonly parent: Frame
  readonly draft: Input
  readonly history: readonly Worker[]
  readonly active: Worker | undefined
  readonly uploading: Uploading | undefined
  readonly activity: Input | undefined
  readonly verdict: Verdict
}

const inputOf = Schema.decodeUnknownSync(ExportInput)
function filename({ documentId, revision }: Input) {
  return documentId + "-r" + revision + ".pdf"
}

export const openLab = Effect.gen(function* () {
  // A new gate for each invocation prevents a retired upload from completing a later one.
  const gates = Effect.gen(function* () {
    return { entered: yield* Deferred.make<void>(), result: yield* Deferred.make<string>() }
  })
  let gate = yield* gates
  const charts = Layer.mergeAll(
    DocumentChart.toLayer(),
    ExportJobChart.toLayer({
      activities: {
        UploadDocument: UploadDocument.of(() =>
          Deferred.succeed(gate.entered, undefined).pipe(Effect.andThen(Deferred.await(gate.result))),
        ),
      },
    }),
  )
  const context = yield* Layer.build(charts.pipe(Layer.provideMerge(StatechartEngine.layerMemory)))
  const make = yield* DocumentChart.client.pipe(Effect.provideContext(context))
  const doc = make(Statechart.id("doc-42"))
  yield* doc.start()
  let history: Worker[] = []
  let draft: Input = { documentId: "guide", revision: 1 }
  let verdict: Verdict

  return Effect.fnUntraced(function* (command: string) {
    const before = yield* doc.snapshot
    const current = history.at(-1)
    const exporting = Option.getOrUndefined(before.at(Exporting))
    const [op, index] = command.split(":")
    const retired = history[Number(index)]
    let action = ""
    let outcome = ""
    let explanation = ""
    if (op === "late" && retired?.child._tag === "Cancelled") {
      const packet = {
        ...retired.member,
        _tag: "ChildOutcome" as const,
        through: 0,
        exit: Exit.succeed(filename(retired.input)),
      }
      // Probe the same immutable frame the client read. Never inject into the live mailbox.
      const decision = Kernel.step(before.program, before, packet)
      if (decision.committed) throw new Error("A retired worker matched the current slot")
      action = `ChildOutcome #${retired.number} → Document #${before.seq}`
      outcome = decision.outcome
      const slot = before.children[0]
      explanation =
        before._tag !== "Running"
          ? `Document is already ${before._tag}.`
          : slot
            ? `Packet ref (rev ${packet.revision}) does not match the active ref (rev ${slot.revision}). Worker #${current!.number} keeps uploading revision ${current!.input.revision}.`
            : "Document is in Draft. No ExportWorker is mounted."
    } else if (op === "handle" && retired?.child._tag === "Cancelled") {
      const reply = yield* retired.handle.send
        .CheckUpload()
        .pipe(Effect.catchTag("InstanceEnded", Effect.succeed))
      action = `worker${retired.number}.send.CheckUpload()`
      outcome = reply._tag === "InstanceEnded" ? `InstanceEnded { status: "${reply.status}" }` : reply._tag
      explanation = `The saved handle still addresses worker #${retired.number}.`
    } else if (before._tag === "Running" && op === "interrupt") {
      const terminal = yield* doc.interrupt
      action = "doc.interrupt"
      outcome = terminal._tag
      explanation = before.children.length
        ? "The root was interrupted. Its worker was cancelled."
        : "The root was interrupted in Draft."
    } else if (before._tag === "Running" && exporting && current) {
      if (op === "edit") {
        const revision = exporting.revision + 1
        outcome = (yield* doc.send.Edit({ revision }))._tag
        action = `Edit { revision: ${revision} }`
        explanation = `Document moved to revision ${revision}. Worker #${current.number} is still uploading revision ${current.input.revision}.`
      } else if (op === "cancel") {
        outcome = (yield* doc.send.CancelExport())._tag
        action = "CancelExport"
        explanation = `Document returned to Draft. Worker #${current.number} was cancelled without sending an outcome.`
      } else if (op === "finish") {
        yield* Deferred.succeed(gate.result, filename(current.input))
        yield* doc.awaitPresent(DocumentChart.at(Draft))
        action = "UploadDocument.Done → ExportWorker.Done"
      }
    } else if (before._tag === "Running") {
      if (op === "next" || op === "previous") {
        draft = { ...draft, revision: Math.max(1, draft.revision + (op === "next" ? 1 : -1)) }
      } else if (op === "guide" || op === "notes") {
        draft = { ...draft, documentId: op }
      } else if (op === "Start" || op === "begin" || op === "empty" || op === "zero") {
        const input =
          op === "empty" ? { ...draft, documentId: "" } : op === "zero" ? { ...draft, revision: 0 } : draft
        action = `BeginExport { documentId: "${input.documentId}", revision: ${input.revision} }`
        if (op !== "Start") gate = yield* gates
        const reply = yield* doc.send.BeginExport(input).pipe(
          Effect.catchTags({
            MalformedEvent: (e) => Effect.succeed(e),
            ChildArmingDefect: (e) => Effect.succeed(e),
          }),
        )
        outcome = reply._tag
        if (reply._tag === "MalformedEvent") {
          explanation = `${reply.address} requires a non-empty ${reply.field}. The command never reached Draft.`
        } else if (reply._tag === "ChildArmingDefect") {
          explanation = `BeginExport accepted 0, but ${reply.site} requires a positive revision. The step rolled back.`
        } else if (reply._tag === "Handled") {
          const parent = yield* doc.snapshot
          const member = parent.children[0]!
          const handle = yield* doc.child(ExportWorker, parent)
          yield* Deferred.await(gate.entered)
          const [, , , , , rev, ms, ord] = yield* Schema.decodeEffect(Delivery.Ref)(member.ref)
          const worker = {
            member,
            handle,
            number: history.length + 1,
            input: inputOf(member.input),
            id: Identity.child(member),
            coordinate: `rev ${rev} · ms ${ms} · ord ${ord} · attempt ${member.attempt}`,
            child: yield* handle.snapshot,
          }
          history = [...history, worker]
          explanation = `Worker #${worker.number} captured revision ${worker.input.revision} when Document entered Exporting.`
        }
      }
    }
    const parent = yield* doc.snapshot
    if (current?.child._tag === "Running") {
      const child = yield* parent.children.length ? current.handle.snapshot : current.handle.awaitTerminal
      if (op === "finish") {
        outcome = child._tag
        explanation = `Worker #${current.number} finished ${String(child.value)}. Document returned to Draft.`
      }
      history = [...history.slice(0, -1), { ...current, child }]
    }
    const active = parent.children.length ? history.at(-1) : undefined
    const state = Option.getOrUndefined(parent.at(Exporting))
    if (state) draft = { documentId: state.documentId, revision: state.revision }
    if (action) verdict = { action, outcome, explanation, before: before.seq, after: parent.seq }
    return {
      parent,
      draft,
      history,
      active,
      verdict,
      uploading: active && Option.getOrUndefined(active.child.at(Uploading)),
      activity: active && inputOf(active.child.activities[0]!.input),
    } satisfies Lab
  })
})
