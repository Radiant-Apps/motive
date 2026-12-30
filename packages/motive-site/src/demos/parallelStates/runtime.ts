import { Selection, Simulator, type Snapshot } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import type { LessonBeatRuntime, LessonBeatSnapshot } from "../../contracts.js"
import { action, evidence, experiment, readout, valueOf, type Execution } from "../../lessons/runtime.js"
import { OrderChart as flat } from "../../lessons/wave2a/charts/orderFlat.js"
import * as parallel from "../../lessons/wave2a/charts/orderParallel.js"
import * as reset from "../../lessons/wave2a/charts/orderReset.js"

function readings(snapshot: Snapshot.Frame, model: typeof parallel | typeof reset) {
  const { Door, Payment } = Option.getOrThrow(Selection.option(model.regions, snapshot))
  return [
    readout("Query.substates(Order)", JSON.stringify({ Door, Payment })),
    readout(
      "Query.substate(Door)",
      Option.getOrThrow(Selection.option(model.door, snapshot))._tag,
      "active",
    ),
    readout(
      "Query.substate(Payment)",
      Option.getOrThrow(Selection.option(model.payment, snapshot))._tag,
      "active",
    ),
  ]
}

function project(run: Execution, model: typeof parallel | typeof reset) {
  const steps = run.trace.at(-1)?.step?.trace ?? []
  const path = (index: number) => run.snapshot.program.nodes[index]!.path
  const winners = steps.flatMap((step) => step.winners.map((edge) => path(edge.source)))
  const exits = steps.flatMap((step) => step.exits.map(path))
  return evidence(
    run,
    Object.keys(model.OrderEvent.cases).map((id) => action(id)),
    [
      ...readings(run.snapshot, model),
      readout("Microsteps", run.trace.at(-1)?.step?.microsteps ?? 0),
      readout("Winning sources", winners.join(", ") || "None"),
      readout("Exited together", exits.join(", ") || "None"),
    ],
  )
}

export const independent = experiment(
  () => Effect.runSync(Simulator.make(parallel.OrderChart)),
  (run) => project(run, parallel),
  (run, id) => Result.getOrThrow(run.send(Schema.decodeUnknownSync(parallel.OrderEvent)({ _tag: id }))),
)
const together = experiment(
  () => Effect.runSync(Simulator.make(reset.OrderChart)),
  (run) => project(run, reset),
  (run, id) => Result.getOrThrow(run.send(Schema.decodeUnknownSync(reset.OrderEvent)({ _tag: id }))),
)

export function pair(snapshot: LessonBeatSnapshot) {
  return valueOf(snapshot, "Query.substate(Door)") + " / " + valueOf(snapshot, "Query.substate(Payment)")
}

function prime(events: readonly string[]) {
  const run = together()
  for (const event of events) run.dispatch(event)
  return run
}

// Generate the untested rows for static HTML with independent simulator branches.
// Keep the reader's actual attempts separate, including refusals at sequence 1.
function configurations() {
  return [["OpenDoor", "Pay"], ["OpenDoor"], ["Pay"], []].map((events) => {
    const run = prime(events)
    const label = pair(run.snapshot())
    return { label, events, preview: run.dispatch("Reset") }
  })
}

export class Locker implements LessonBeatRuntime {
  readonly rows = configurations()
  readonly tested = new Map<string, LessonBeatSnapshot>()
  #run = together()
  snapshot = () => this.#run.snapshot()
  reset = () => {
    this.tested.clear()
    return this.#run.reset()
  }
  dispatch = (id: string) => {
    const row = this.rows.find(({ label }) => label === id)
    if (row) {
      this.#run = prime(row.events)
      return this.snapshot()
    }
    const before = this.snapshot()
    const next = this.#run.dispatch(id)
    if (id === "Reset") this.tested.set(pair(before), next)
    return next
  }
}

// The latch is a sizing question. Count the two compiled models first, then
// duplicate the flat rules and add one latch edge per new combination.
function inspectModels() {
  const { nodes } = Effect.runSync(Simulator.make(flat)).snapshot.program
  const leaves = nodes.filter((node) => node.kind === "Atomic")
  const regions = Effect.runSync(Simulator.make(parallel.OrderChart)).snapshot.program.nodes.filter(
    (node) => node.kind === "Atomic",
  )
  const rules = (list: typeof leaves) => list.flatMap((node) => Object.values(node.dispatch).flat()).length
  return {
    copies: leaves.map(({ path, dispatch }) => ({
      name: path,
      rules: Object.values(dispatch)
        .flat()
        .map((edge) => ({
          event: edge.triggers[0]!.slice("e:".length),
          target: nodes[edge.targets[0]!]!.path,
        })),
    })),
    flat: { leaves: leaves.length, rules: rules(leaves) },
    parallel: { leaves: regions.length, rules: rules(regions) },
  }
}

export const dimensions = inspectModels()
