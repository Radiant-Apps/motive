import { Simulator, type Snapshot } from "@radiantops/motive"
import { projectAcceptedEventTags } from "@radiantops/motive-ui/ReadModel"
import { Effect, Result } from "effect"
import * as ordinary from "../../lessons/wave2a/charts/editorOrdinary.js"
import * as shallow from "../../lessons/wave2a/charts/editorShallow.js"
import { editorEvents as events } from "../../lessons/wave2a/editor.js"

export const eventNames = Object.values(events).map((event) => event._tag)
export type EventName = keyof typeof events
const edit = ["Resume", "EditWorkspace", "BeginEditing", "RenameDraft", "EditBody", "WriteBody"] as const
export const presets = {
  Body: [...edit, "Pause", "Resume"],
  Browsing: ["Resume", "EditWorkspace", "Pause", "Resume"],
  Cold: ["Resume"],
} as const

function row(snapshot: Snapshot.Frame, id: number, value: object) {
  return {
    name: snapshot.program.nodes[id]!.tag,
    fields: Object.entries(value).filter(([key]) => key !== "_tag"),
  }
}

function bookmark(snapshot: Snapshot.Frame) {
  const saved = snapshot.history[snapshot.program.resolve(shallow.Recent)]
  if (!saved) return
  return Object.entries(saved).map(([id, value]) => row(snapshot, Number(id), value))
}

function states(snapshot: Snapshot.Frame) {
  return snapshot.active.slice(1).map((id) => row(snapshot, id, snapshot.data[id]!))
}

function column(snapshot: Snapshot.Frame, chart: typeof shallow.EditorChart | typeof ordinary.EditorChart) {
  return {
    seq: snapshot.seq,
    active: states(snapshot),
    enabled: projectAcceptedEventTags(chart, snapshot.configuration),
  }
}

// Replay a prefix on both machines. A command handled by only one editor is
// still sent to the other, just as it would be on a shared input stream.
export function replay(tape: readonly EventName[], cursor: number) {
  let left = Effect.runSync(Simulator.make(ordinary.EditorChart))
  let right = Effect.runSync(Simulator.make(shallow.EditorChart))
  let restored: ReturnType<typeof bookmark>
  let exited: { ordinary: ReturnType<typeof states>; shallow: ReturnType<typeof states> } | undefined
  for (const tag of tape.slice(0, cursor)) {
    if (tag === "Resume") restored = bookmark(right.snapshot)
    if (tag === "Pause") exited = { ordinary: states(left.snapshot), shallow: states(right.snapshot) }
    left = Result.getOrThrow(left.send(events[tag]))
    right = Result.getOrThrow(right.send(events[tag]))
  }
  const a = column(left.snapshot, ordinary.EditorChart)
  const b = column(right.snapshot, shallow.EditorChart)
  return {
    ordinary: a,
    shallow: b,
    paused: a.enabled.includes("Resume"),
    saved: bookmark(right.snapshot),
    restored,
    exited,
  }
}
