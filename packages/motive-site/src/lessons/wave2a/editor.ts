import type { Snapshot, Violation } from "@radiantops/motive"
import { Option, Result, type Schema } from "effect"
import { action, evidence, type Execution, experiment, readout } from "../runtime.js"
import * as ordinary from "./charts/editorOrdinary.js"
import type * as timed from "./charts/editorTimed.js"
import type * as deep from "./charts/editorDeep.js"

type Editor = typeof timed | typeof deep
interface Run extends Execution {
  readonly snapshot: Snapshot.Of<typeof deep.EditorChart>
  readonly send: (event: (typeof commands)[number]) => Result.Result<Run, Violation | Schema.SchemaError>
}
interface Session {
  readonly run: Run
  readonly saved?: Run["snapshot"]
  readonly forked: boolean
}

const input = ordinary.EditorEvent.cases
export const editorEvents = {
  Resume: input.Resume.make({}),
  EditWorkspace: input.EditWorkspace.make({ label: "Newsroom" }),
  BeginEditing: input.BeginEditing.make({}),
  RenameDraft: input.RenameDraft.make({ title: "Night ferry" }),
  EditBody: input.EditBody.make({}),
  WriteBody: input.WriteBody.make({ text: "Last crossing at nine." }),
  Pause: input.Pause.make({}),
}
const commands = Object.values(editorEvents)
export const forkCheckpoint = action("fork", "Fork checkpoint", "preset")

function recorded(snapshot: Snapshot.Frame, model: Editor) {
  const data = snapshot.history[snapshot.program.resolve(model.Recent)]
  return data
    ? Object.keys(data)
        .map((key) => snapshot.program.nodes[Number(key)]!.tag)
        .join(" → ")
    : "None"
}

export function editor(model: Editor, begin: () => Run, fork?: (saved: Run["snapshot"]) => Run) {
  const start = (): Session => ({
    run: begin(),
    forked: false,
  })
  return experiment(
    start,
    ({ run, saved, forked }) => {
      const s = run.snapshot
      const workspace = Option.getOrUndefined(s.at(model.Workspace))
      const editing = Option.getOrUndefined(s.at(model.Editing))
      const body = Option.getOrUndefined(s.at(model.Body))
      const enabled = {
        Resume: !workspace,
        EditWorkspace: !!workspace,
        BeginEditing: !!workspace && !editing,
        RenameDraft: !!editing,
        EditBody: !!editing && !body,
        WriteBody: !!body,
        Pause: !!workspace,
      }
      const actions = commands.map(({ _tag }) => action(_tag, _tag, "send", enabled[_tag]))
      if (fork) actions.push({ ...forkCheckpoint, enabled: !!saved && !forked })
      const fields = [
        readout("Editing.draftTitle", editing?.draftTitle ?? "None"),
        readout("Body.bodyText", body ? body.bodyText || "Empty" : "None"),
        readout("Workspace.workspaceLabel", workspace?.workspaceLabel ?? "None"),
        readout("Recorded states", recorded(s, model)),
      ]
      if ("Autosave" in model) {
        const entries = Option.getOrThrow(s.at(model.Editor)).entries
        const previous = saved && Option.getOrThrow(saved.at(model.Editor)).entries
        fields.unshift(
          readout("Editing entries", entries),
          readout("Autosave.ref", s.timers[0]?.ref ?? "None"),
          readout("Entries since checkpoint", previous === undefined ? "—" : entries - previous),
        )
        fields.push(
          readout("Checkpoint entries", previous ?? "None"),
          readout("Checkpoint ref", saved?.timers[0]?.ref ?? "None"),
          readout("Checkpoint sequence", saved?.seq ?? "None"),
          readout("Branch", forked ? "Checkpoint fork" : "Editor"),
        )
      }
      return evidence(run, actions, fields)
    },
    (state, id): Session => {
      if (id === forkCheckpoint.id && state.saved && fork) {
        return { ...state, run: fork(state.saved), forked: true }
      }
      const event = commands.find((item) => item._tag === id)!
      const snapshot = state.run.snapshot
      // Capture the committed body before Pause exits Editing and cancels its timer.
      const save = id === "Pause" && Option.isSome(snapshot.at(model.Body))
      return {
        ...state,
        run: Result.getOrThrow(state.run.send(event)),
        ...(save && { saved: snapshot, forked: false }),
      }
    },
  )
}
