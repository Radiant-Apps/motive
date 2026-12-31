import { Simulator, Statechart, type Frame } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Exit, Layer, Result, Scope } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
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
    pinned,
    frames: [birth, pinned],
    published: pinned,
    rows,
    selected: rows()[1]!,
    artifact: revision,
    hold: false,
    pruned: false,
    fork: undefined as Simulator.Simulator<typeof T.TicketChart> | undefined,
  }
}
function candidate(
  live: Frame,
  step: ReadModel.InspectStepRow,
  artifact: typeof revision,
  previous?: ReadModel.InspectStepRow,
) {
  const view = project(artifact, step, previous)
  const diff = Result.isSuccess(view) && view.success.views.step.result.predecessorAvailable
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
  return { diff, projection, hold }
}
function describe(frame: Frame) {
  return frame.configuration.at(-1)! + " #" + frame.seq
}

export function inspectTicket(explorer: boolean) {
  return experiment(
    open,
    (s) => {
      const live = Effect.runSync(s.client.snapshot)
      const shown = explorer ? (s.fork?.snapshot ?? (s.hold ? s.pinned : live)) : s.published
      const rows = s.rows()
      const step = explorer && !s.hold ? rows.at(-1)! : s.selected
      const previous = s.pruned ? undefined : rows.find((r) => r.seq === step.seq - 1)
      const { diff, projection, hold } = candidate(live, step, s.artifact, previous)
      const advance = action(
        "Advance",
        live.seq === 2 ? "Tab B adds a note" : "Tab B resolves",
        "send",
        live.seq < 4,
      )
      const actions = explorer
        ? [
            action("Pin", "Pin #2", "preset", !s.hold),
            advance,
            action("Fork", "Fork #2", "preset", s.hold && !s.fork),
            action("Resolve", "Resolve on fork", "send", s.fork?.snapshot._tag === "Running"),
            action("Prune", "Hide predecessor", "preset", s.hold && !s.pruned),
            action("Live", "Return to live", "preset", s.hold),
          ]
        : [
            advance,
            action("Refresh", "Read latest step", "preset"),
            action("Other", "Load namesake", "preset"),
            action("Original", "Load exact build", "preset"),
          ]
      const readouts = explorer
        ? [
            readout("Live", describe(live)),
            readout("Selection", s.hold ? "Pinned #2" : "Following head"),
            readout("Fork", s.fork ? describe(s.fork.snapshot) : "—"),
            readout("Retained diff", diff ? "Available" : "Predecessor unavailable"),
          ]
        : [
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
        trace: rows
          .filter((row) => !s.pruned || row.seq > 1)
          .map((row) => ({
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
        case "Pin":
          return { ...s, hold: true }
        case "Live":
          return { ...s, hold: false, fork: undefined, pruned: false }
        case "Fork":
          return { ...s, fork: Effect.runSync(Simulator.fromSnapshot(T.TicketChart, s.pinned)) }
        case "Resolve":
          return { ...s, fork: Result.getOrThrow(s.fork!.send(T.Resolve.make({}))) }
        case "Prune":
          return { ...s, pruned: true }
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
}

export const questions = [
  ["Who owns this ticket?", "View.client · ViewRpc · unary /http", "Expose only the assignee"],
  ["Was my note saved?", "read after receipt.position", "Check the returned position"],
  ["What changed?", "client.snapshot · client.timeline · Driver.changes", "After #2 begins at #3"],
  [
    "Who is parked?",
    "InspectRpc · StatechartInspect · BrowserInspect",
    "List parked instances, then read parkJournal",
  ],
  ["Who holds capacity?", "resourceLedger · observeLedger", "Check provider revision"],
  ["Did replay finish?", "StatechartOps.disposition", "Use target and requestId"],
  ["What if I resolve?", "Simulator.fromSnapshot", "Isolate the branch"],
] as const

export const chooseRead = experiment(
  () => ({
    sim: Result.getOrThrow(
      Effect.runSync(Simulator.make(T.TicketChart, { name: "42", input: {} })).send(
        T.Assign.make({ assignee: "Mina" }),
      ),
    ),
    index: 0,
  }),
  ({ sim, index }) => {
    const [question, surface, limit] = questions[index]!
    const frame = sim.snapshot
    return evidence(
      sim,
      questions.map(([q]) => action(q, q, "preset")),
      [
        readout("Ticket", describe(frame)),
        readout("Question", question),
        readout("Read", surface),
        readout("Check", limit),
      ],
    )
  },
  (s, id) => ({ ...s, index: questions.findIndex(([q]) => q === id) }),
)
