import { Protocol } from "@radiantops/motive-browser/internal"
import { Simulator, type Snapshot } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import * as deep from "../../lessons/wave2a/charts/editorDeep.js"
import * as shallow from "../../lessons/wave2a/charts/editorTimed.js"

export const Draft = Schema.Struct({
  workspaceLabel: Schema.String,
  draftTitle: Schema.String,
  bodyText: Schema.String,
  elapsed: Schema.Int,
  first: Schema.Boolean,
  restart: Schema.Boolean,
  seconds: Schema.Int,
  fire: Schema.Boolean,
})
export const initial = {
  workspaceLabel: "Newsroom",
  draftTitle: "Night ferry",
  bodyText: "Last crossing at nine.",
  elapsed: 12,
  first: false,
  restart: false,
  seconds: 0,
  fire: false,
}
type Editor = typeof deep | typeof shallow
type Run = Simulator.Simulator<typeof deep.EditorChart> | Simulator.Simulator<typeof shallow.EditorChart>

function remaining(run: Run) {
  const timer = run.snapshot.timers[0]
  return timer?.deadline === undefined ? 0 : (timer.deadline - DateTime.toEpochMillis(run.now)) / 1000
}

function record(frame: Snapshot.Frame, model: Editor) {
  const fields = frame.history[frame.program.resolve(model.Recent)]
  return Object.keys(fields ?? {}).map((index) => frame.program.nodes[Number(index)]!.tag)
}

function lane(model: Editor, draft: typeof Draft.Type, start: Run, saved?: Snapshot.Frame) {
  const timer = start.snapshot.timers[0]
  let run = start
  if (draft.seconds) run = Result.getOrThrow(run.advance(draft.seconds * 1000))
  if (draft.fire && run.snapshot.timers.length) run = Result.getOrThrow(run.fireTimer(model.Autosave))
  const s = run.snapshot
  const entries = Option.getOrThrow(s.at(model.Editor)).entries
  return {
    tree: s.active.map((index) => s.program.nodes[index]!.tag),
    workspace: Option.getOrThrow(s.at(model.Workspace)).workspaceLabel,
    title: Option.getOrUndefined(s.at(model.Editing))?.draftTitle,
    body: Option.getOrUndefined(s.at(model.Body))?.bodyText,
    history: record(s, model),
    seq: s.seq,
    entries,
    delta: entries - (saved ? Option.getOrThrow(saved.at(model.Editor)).entries : 0),
    ref: timer?.ref,
    generation: timer?.revision,
    same: !!timer && timer.ref === saved?.timers[0]?.ref,
    duration: remaining(start),
    left: remaining(run),
  }
}

const decodeHead = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      history: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
)

function branch(model: Editor, draft: typeof Draft.Type) {
  const e = model.EditorEvent.cases
  let paused: Run = Effect.runSync(model.start)
  let checkpoint: Run | undefined
  if (!draft.first) {
    for (const event of [
      e.Resume.make({}),
      e.EditWorkspace.make({ label: draft.workspaceLabel }),
      e.BeginEditing.make({}),
      e.RenameDraft.make({ title: draft.draftTitle }),
      e.EditBody.make({}),
      e.WriteBody.make({ text: draft.bodyText }),
    ])
      paused = Result.getOrThrow(paused.send(event))
    checkpoint = Result.getOrThrow(paused.advance(draft.elapsed * 1000))
    paused = Result.getOrThrow(checkpoint.send(e.Pause.make({})))
  }
  const frame = paused.snapshot
  const wire = Effect.runSync(Protocol.encodeWireSnapshot(frame))
  const { history } = decodeHead(wire.headJson)
  if (draft.restart) {
    // Decode the serialized head with the same schemas as a browser worker.
    const decoded = Effect.runSync(Protocol.decodeWireSnapshot(frame.program, frame.instanceId, wire))
    paused = Effect.runSync(
      Simulator.fromSnapshot(model.EditorChart, decoded, { timers: { Autosave: 30_000 } }),
    )
  }
  const resumed = Result.getOrThrow(paused.send(e.Resume.make({})))
  return {
    checkpoint,
    paused: paused.snapshot,
    history,
    result: lane(model, draft, resumed, checkpoint?.snapshot),
  }
}

export function restartDraft(bodyText: string) {
  return branch(deep, { ...initial, bodyText, restart: true }).result
}

export function compare(draft: typeof Draft.Type) {
  const short = branch(shallow, draft)
  const full = branch(deep, draft)
  const before = full.checkpoint
  const saved = before?.snapshot
  const fork = saved && Effect.runSync(deep.fork(saved))
  const recovered = before && Result.getOrThrow(before.crash())
  return {
    short,
    full,
    saved,
    fork: fork && lane(deep, draft, fork, saved),
    recovered: recovered && remaining(recovered),
    due: recovered && remaining(Result.getOrThrow(recovered.advance(draft.seconds * 1000))),
  }
}

export function preview(
  frame: Snapshot.Frame,
  history: ReturnType<typeof branch>["history"],
  raw: boolean,
) {
  const key = (id: string) => (raw ? id : frame.program.nodes.find((node) => node.id === id)!.path)
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(history).map(([id, row]) => [
        key(id),
        Object.fromEntries(Object.entries(row).map(([state, value]) => [key(state), value])),
      ]),
    ),
    null,
    2,
  ).replace(/\{\n +("_tag": [^{}\n]+),\n +([^{}\n]+)\n +\}/gu, "{ $1, $2 }")
}
