import { Guard, HistoryDefault, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import * as DiagramModel from "@radiantops/motive-ui/DiagramModel"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Effect, Result, Schema } from "effect"

const Revise = Schema.TaggedStruct("Revise", {})
const Resume = Schema.TaggedStruct("Resume", {})
const Clear = Schema.TaggedStruct("Clear", {})
const Save = Schema.TaggedStruct("Save", {})
const Submit = Schema.TaggedStruct("Submit", {})
const Recheck = Schema.TaggedStruct("Recheck", {})
const Publish = Schema.TaggedStruct("Publish", {})
const Reject = Schema.TaggedStruct("Reject", {})
const rules = Rules.of<typeof Manuscript>()

class Manuscript extends State.Compound<Manuscript>()("Manuscript") {
  static states = States.make(() => [Draft, Review, Published, Rejected])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [on(Save), on(Submit, [Screening, Editing]), on(Resume, Previous)])
}
class Review extends State.Parallel<Review>()("Review") {
  static states = States.make(() => [Legal, Editorial])
}
class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [Screening, Cleared])
  static rules = rules(this, ({ on }) => [on(Recheck, Legal).reenter()])
}
class Screening extends State.Atomic<Screening>()("Screening") {
  static rules = rules(this, ({ on }) => [on(Clear, Cleared), on(Reject, Rejected)])
}
class Cleared extends State.Atomic<Cleared>()("Cleared") {}
class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [Editing, Previous])
}
class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [
    on(Publish, Published).when(Guard.active(Cleared)),
    on(Revise, Draft),
  ])
}
class Previous extends State.DeepHistory()("Previous") {
  static default = HistoryDefault.make(this, () => Editing)
}
class Published extends State.Done<Published>()("Published") {}
class Rejected extends State.Error<Rejected>()("Rejected") {}

const chart = Statechart.make(Manuscript, {
  accepts: [Clear, Revise, Resume, Save, Submit, Recheck, Publish, Reject],
})
export const manuscript = ReadModel.projectStatechart(chart)

export function read<A, E>(result: Result.Result<A, E>): A {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

/** These states are dataless with no mounted work. Keep the simulator's
 * actual event, sequence, configuration, facets, trace and decision. */
export function record(entry: Simulator.TraceEntry): readonly ReadModel.InspectStepRow[] {
  const step = entry.step
  if (!step?.committed) return []
  const { snapshot, meta } = step
  const { chartName, instanceId, seq, configuration } = snapshot
  const facets = Object.fromEntries(
    snapshot.active.map((i) => {
      const state = snapshot.program.nodes[i]
      if (!state || !Schema.isSchema(state.ref)) throw new Error("Missing state schema")
      const codec = Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown>>(state.ref.ast))
      return [state.path, Schema.encodeUnknownSync(codec)(snapshot.data[i])]
    }),
  )
  return [
    ReadModel.inspectStepRow(
      { chartName, instanceId },
      {
        seq,
        event: entry.event ?? { _tag: "Start" },
        occurredAt: meta.receivedAt,
        trace: step.trace ?? [],
        provenance: { _tag: "ExternalAdmission", admissionId: meta.messageId },
        snapshot: {
          _tag: snapshot._tag,
          seq,
          configuration,
          facets,
          history: Object.keys(snapshot.history),
          timers: [],
          activities: [],
          children: [],
        },
      },
      step,
    ),
  ]
}

export const witness = Effect.gen(function* () {
  const birth = yield* Simulator.make(chart)
  const saved = read(birth.send(Save.make({})))
  const submitted = read(saved.send(Submit.make({})))
  let head = submitted
  for (let i = 0; i < 13; i++) head = read(head.send(Recheck.make({})))
  const rows = head.trace.flatMap(record)
  const row = rows.find((r) => r.seq === submitted.snapshot.seq)
  if (!row) throw new Error("Missing submit decision")
  const selected = read(ReadModel.projectSelectedMacrostep(row, manuscript))
  const index = read(DiagramModel.buildSemanticIndex(manuscript))
  const signals = read(DiagramModel.projectSelectedSignals(index, selected))
  const temporalIndex = read(
    ReadModel.projectTemporalIndex({
      model: manuscript,
      rows,
      retainedStartSeq: birth.snapshot.seq,
      coherentHeadSeq: head.snapshot.seq,
    }),
  )
  const frames = rows.map((step) =>
    read(
      DiagramModel.projectSelectedSignals(
        index,
        read(ReadModel.projectSelectedMacrostep(step, manuscript)),
      ),
    ),
  )
  return { model: manuscript, selected, signals, temporalIndex, frames }
})
