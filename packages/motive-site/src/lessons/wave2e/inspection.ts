import { Statechart, type Frame } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Exit, Layer, Result, Scope } from "effect"
import { action, experiment, readout } from "../runtime.js"
import { archive, project } from "./charts/archive.js"
import { DocumentChart } from "./charts/document.js"
import * as T from "./charts/ticket.js"

const revision = archive(T.TicketChart, "helpdesk-2")
const other = archive(DocumentChart.pipe(Statechart.named("Ticket")), "publishing-1")
const identity = { chartName: T.TicketChart.name, instanceId: "42" }

function open() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(T.live, scope))
  const { client } = Effect.runSync(Effect.provide(T.address, context))
  Effect.runSync(client.start())
  const birth = Effect.runSync(client.snapshot)
  Effect.runSync(client.send.Assign({ assignee: "Mina" }))
  const pinned = Effect.runSync(client.snapshot)
  const rows = () =>
    Effect.runSync(client.timeline()).entries.map((row) => ReadModel.inspectStepRow(identity, row))
  return {
    scope,
    client,
    frames: [birth, pinned],
    published: pinned,
    rows,
    selected: rows()[1]!,
    artifact: revision,
  }
}
function candidate(
  live: Frame,
  step: ReadModel.InspectStepRow,
  artifact: typeof revision,
  previous?: ReadModel.InspectStepRow,
) {
  const view = project(artifact, step, previous)
  const projection = Result.isFailure(view) ? view.failure._tag : "Valid step"
  const same =
    step.seq === live.seq && step.chartName === live.chartName && step.instanceId === live.instanceId
  const hold = !same
    ? "Hold · mixed sequences"
    : revision.build !== artifact.build
      ? "Hold · wrong build"
      : Result.isFailure(view)
        ? projection
        : undefined
  return { projection, hold }
}
function describe(frame: Frame) {
  return frame.configuration.at(-1)! + " #" + frame.seq
}

export const inspectTicket = experiment(
  open,
  (s) => {
    const live = Effect.runSync(s.client.snapshot)
    const shown = s.published
    const rows = s.rows()
    const step = s.selected
    const previous = rows.find((r) => r.seq === step.seq - 1)
    const { projection, hold } = candidate(live, step, s.artifact, previous)
    const advance = action(
      "Advance",
      live.seq === 2 ? "Tab B adds a note" : "Tab B resolves",
      "send",
      live.seq < 4,
    )
    const actions = [
      advance,
      action("Refresh", "Read latest step", "preset"),
      action("Other", "Load namesake", "preset"),
      action("Original", "Load exact build", "preset"),
    ]
    const readouts = [
      readout("Head", describe(live)),
      readout("Step", identity.chartName + "/42 #" + step.seq),
      readout("Artifact", s.artifact.document.chartName + " · " + s.artifact.build),
      readout("Projection", projection),
      readout("Render", hold ?? "Show #" + step.seq),
      readout("Visible", describe(shown)),
    ]
    return {
      seq: shown.seq,
      activePaths: shown.configuration,
      actions,
      readouts,
      trace: rows.map((row) => ({
        seq: row.seq,
        activePaths: s.frames[row.seq - 1]!.configuration,
        trigger: ["Start", "Assign", "AddNote", "Resolve"][row.seq - 1]!,
        outcome: "Handled" as const,
        summary: "Live · #" + row.seq,
      })),
    }
  },
  (s, id) => {
    switch (id) {
      case "Refresh":
      case "Other":
      case "Original": {
        const rows = s.rows()
        const selected = id === "Refresh" ? rows.at(-1)! : s.selected
        const artifact = id === "Other" ? other : id === "Original" ? revision : s.artifact
        const live = Effect.runSync(s.client.snapshot)
        const { hold } = candidate(
          live,
          selected,
          artifact,
          rows.find((r) => r.seq === selected.seq - 1),
        )
        return { ...s, selected, artifact, published: hold ? s.published : live }
      }
      default:
        if (Effect.runSync(s.client.snapshot).seq === 2)
          Effect.runSync(s.client.send.AddNote({ text: "Called" }))
        else Effect.runSync(s.client.send.Resolve())
        return { ...s, frames: [...s.frames, Effect.runSync(s.client.snapshot)] }
    }
  },
  (s) => Effect.runSync(Scope.close(s.scope, Exit.void)),
)
