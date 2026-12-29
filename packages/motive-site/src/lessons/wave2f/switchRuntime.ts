import { Effect, Exit, Layer, Option, Scope } from "effect"
import type { LessonBeatTraceEntry } from "../../contracts.js"
import { action, experiment, readout } from "../runtime.js"
import { connect, live } from "./charts/switch.js"

function start() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  const handles = Effect.runSync(Effect.provide(connect, context))
  const frame = Effect.runSync(handles.client.snapshot)
  const trace: LessonBeatTraceEntry[] = [
    {
      trigger: "Start",
      outcome: "Step",
      seq: frame.seq,
      activePaths: frame.configuration,
      summary: frame.instanceId,
    },
  ]
  return { scope, ...handles, frame, trace }
}
export const SwitchRuntime = experiment(
  start,
  ({ frame, trace, view, ledger }) => {
    const book = Effect.runSync(ledger)
    const lit = Option.getOrThrow(Effect.runSync(view.read("lit")))
    return {
      seq: frame.seq,
      activePaths: frame.configuration,
      trace,
      actions: [action("Toggle")],
      readouts: [
        readout("Chart", frame.chartName),
        readout("State", frame.configuration.at(-1)!),
        readout("Instance", frame.instanceId),
        readout("Snapshot", frame._tag + " #" + frame.seq),
        readout("Engine", "Memory"),
        readout("View · lit", String(lit)),
        readout("Ledger", "revision " + book.revision + " · " + book.providers.length + " providers"),
      ],
    }
  },
  (state, id) => {
    const ack = Effect.runSync(state.view.send.Toggle())
    const frame = Effect.runSync(state.client.snapshot)
    return {
      ...state,
      frame,
      trace: [
        ...state.trace,
        {
          trigger: id,
          outcome: ack._tag,
          seq: ack.position.seq,
          activePaths: frame.configuration,
          summary: "View send · " + frame.configuration.at(-1),
        },
      ],
    }
  },
  ({ scope }) => Effect.runSync(Scope.close(scope, Exit.void)),
)
