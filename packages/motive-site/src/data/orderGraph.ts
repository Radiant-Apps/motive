import { ModelCheck, type Simulator, type Snapshot } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import * as Broken from "../lessons/charts/order01.js"
import * as Refunded from "../lessons/charts/order02.js"

/** What one run of the checker found, in the order it found it. */
export const Findings = Schema.Struct({
  status: Schema.Literals(["Passed", "Violated", "Partial"]),
  exhaustive: Schema.Boolean,
  states: Schema.Int,
  transitions: Schema.Int,
  /** A state such as Paid+SoldOut, or a transition such as Paid+Reserving>Paid+SoldOut. */
  found: Schema.Array(Schema.String),
  /** The steps that strand the order, and the states they pass through. */
  steps: Schema.Array(Schema.String),
  path: Schema.Array(Schema.String),
})
export type Findings = typeof Findings.Type

/** The active leaves. Payment and stock vary on their own, so together they name one well. */
const nameOf = ({ configuration }: Snapshot.Frame) =>
  configuration
    .filter(
      (path) => !configuration.some((other) => other !== path && other.startsWith(path && path + ".")),
    )
    .map((path) => path.split(".").at(-1))
    .join("+")

// Both checks are always true. They are here to write down what the checker visits.
function recorder() {
  const found: string[] = []
  return {
    found,
    invariants: { state: (order: Snapshot.Frame) => found.push(nameOf(order)) > 0 },
    transitionInvariants: {
      transition: (before: Snapshot.Frame, after: Snapshot.Frame) =>
        found.push(nameOf(before) + ">" + nameOf(after)) > 0,
    },
  }
}

/** The parts of a report that both charts share. */
interface Report extends Pick<Findings, "status" | "exhaustive" | "states" | "transitions"> {
  readonly violations: readonly {
    readonly trace: readonly ModelCheck.Step[]
    readonly simulator: { readonly trace: readonly Simulator.TraceEntry[] }
  }[]
}

function summarize({ status, exhaustive, states, transitions, violations }: Report, found: string[]) {
  const [stranded] = violations
  return {
    status,
    exhaustive,
    states,
    transitions,
    found,
    steps: stranded ? stranded.trace.map(ModelCheck.formatStep) : [],
    path: stranded
      ? stranded.simulator.trace.flatMap(({ step }) => (step ? [nameOf(step.snapshot)] : []))
      : [],
  }
}

/** Explore the order with or without its refund, in this browser. */
export function exploreOrder(refund: boolean): Findings {
  const { found, ...recording } = recorder()
  if (refund) {
    const report = Effect.runSync(
      ModelCheck.explore(Refunded.OrderChart, { ...Refunded.model, ...recording }),
    )
    return summarize(report, found)
  }
  const report = Effect.runSync(ModelCheck.explore(Broken.OrderChart, { ...Broken.model, ...recording }))
  return summarize(report, found)
}
