import type { Snapshot, Violation } from "@radiantops/motive"
import { Option, Result, type Schema } from "effect"
import { action, evidence, type Execution, experiment, readout } from "../runtime.js"
import * as ordinary from "./charts/editorOrdinary.js"
import type * as shallow from "./charts/editorShallow.js"

type Editor = typeof ordinary | typeof shallow
interface Run extends Execution {
  readonly send: (event: (typeof commands)[number]) => Result.Result<Run, Violation | Schema.SchemaError>
}

const input = ordinary.EditorEvent.cases
const commands = [
  input.Resume.make({}),
  input.EditWorkspace.make({ label: "Newsroom" }),
  input.BeginEditing.make({}),
  input.RenameDraft.make({ title: "Night ferry" }),
  input.EditBody.make({}),
  input.WriteBody.make({ text: "Last crossing at nine." }),
  input.Pause.make({}),
]

function recorded(snapshot: Snapshot.Frame, model: Editor) {
  const data = "Recent" in model && snapshot.history[snapshot.program.resolve(model.Recent)]
  return data
    ? Object.keys(data)
        .map((key) => snapshot.program.nodes[Number(key)]!.tag)
        .join(" → ")
    : "None"
}

export function editor(model: Editor, begin: () => Run) {
  return experiment(
    begin,
    (run) => {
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
      const fields = [
        readout("Editing.draftTitle", editing?.draftTitle ?? "None"),
        readout("Body.bodyText", body ? body.bodyText || "Empty" : "None"),
        readout("Workspace.workspaceLabel", workspace?.workspaceLabel ?? "None"),
        readout("Recorded states", recorded(s, model)),
      ]
      return evidence(run, actions, fields)
    },
    (run, id) => Result.getOrThrow(run.send(commands.find((item) => item._tag === id)!)),
  )
}
