import {
  type Frame,
  Component,
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Cause, Effect, Option, Result, Schema } from "effect"

const Approve = Schema.TaggedStruct("Approve", { note: Schema.String })
const Reject = Schema.TaggedStruct("Reject", { reason: Schema.String })
export const Review = Component.make(({ namespace }) => {
  const events = namespace(Schema.Union([Approve, Reject]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved, Rejected])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [
      on(events.Approve, Approved, ({ event }) => event.note),
      on(events.Reject, Rejected, ({ event }) => event.reason),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved", Schema.String) {}
  class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
  return Review
})

type Order = "legal-first" | "editorial-first"
const reason = (cause: Cause.Cause<string>) => ({
  reason: Option.getOrElse(Cause.findErrorOption(cause), () => "rejected"),
})
function makeReleaseGateChart(order: Order) {
  const rules = Rules.of<typeof ReleaseGate>()
  class ReleaseGate extends State.Compound<ReleaseGate>()("ReleaseGate") {
    static states = States.make(() => [Reviewing, Ship, LegalHold, EditorialRework])
    static rules = rules(this, ({ on }) => [
      on(State.done(Reviewing), ({ match }) => {
        const both = match.when(
          [
            [Legal, Legal.Approved],
            [Editorial, Editorial.Approved],
          ],
          (then) =>
            then(Ship, ({ event }) => ({
              legal: event.value.Legal.value,
              editorial: event.value.Editorial.value,
            })),
        )
        const legal = (arms: typeof both) =>
          arms.when([[Legal, Legal.Rejected]], (then) =>
            then(LegalHold, ({ event }) => reason(event.value.Legal.cause)),
          )
        const editorial = (arms: typeof both) =>
          arms.when([[Editorial, Editorial.Rejected]], (then) =>
            then(EditorialRework, ({ event }) => reason(event.value.Editorial.cause)),
          )
        const ordered = order === "legal-first" ? editorial(legal(both)) : legal(editorial(both))
        return ordered.orElse((then) => then(LegalHold, () => ({ reason: "unexpected" })))
      }),
    ])
  }
  class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
    static states = States.make(() => [Legal, Editorial])
  }
  class Legal extends Review.as<Legal>()("Legal") {}
  class Editorial extends Review.as<Editorial>()("Editorial") {}
  class Ship extends State.Done<Ship>()(
    "Ship",
    Schema.Struct({ legal: Schema.String, editorial: Schema.String }),
  ) {}
  class LegalHold extends State.Atomic<LegalHold>()("LegalHold", { reason: Schema.String }) {}
  class EditorialRework extends State.Atomic<EditorialRework>()("EditorialRework", {
    reason: Schema.String,
  }) {}
  const chart = Statechart.make(ReleaseGate, {
    accepts: [Legal.events.Approve, Legal.events.Reject, Editorial.events.Approve, Editorial.events.Reject],
  })
  const votes = [
    {
      id: "Legal.Approve",
      event: Namespace.prepare(Legal.events.Approve, Approve.make({ note: "cleared" })),
    },
    {
      id: "Legal.Reject",
      event: Namespace.prepare(Legal.events.Reject, Reject.make({ reason: "policy hold" })),
    },
    {
      id: "Editorial.Approve",
      event: Namespace.prepare(Editorial.events.Approve, Approve.make({ note: "ready" })),
    },
    {
      id: "Editorial.Reject",
      event: Namespace.prepare(Editorial.events.Reject, Reject.make({ reason: "missing citation" })),
    },
  ]
  return { chart, votes }
}
const gates = {
  "legal-first": makeReleaseGateChart("legal-first"),
  "editorial-first": makeReleaseGateChart("editorial-first"),
}
interface GateState {
  readonly order: Order
  readonly votes: readonly string[]
  readonly run: Simulator.Simulator<ReturnType<typeof makeReleaseGateChart>["chart"]>
}
export interface GateCursor {
  readonly order: Order
  readonly trace: readonly Simulator.TraceEntry[]
  readonly view: ReturnType<typeof gateView>
  readonly step: (id: string) => GateCursor
}
function cursor(state: GateState): GateCursor {
  const current: GateCursor = {
    order: state.order,
    trace: state.run.trace,
    view: gateView(state.run),
    step(id) {
      const next = decide(state, id)
      return state === next ? current : cursor(next)
    },
  }
  return current
}
export function startGate(order: Order = "legal-first"): GateCursor {
  return cursor(start(order))
}
function start(order: Order): GateState {
  return { order, votes: [], run: Effect.runSync(Simulator.make(gates[order].chart)) }
}
function decide(state: GateState, id: string): GateState {
  if (id === "legal-first" || id === "editorial-first") {
    // Addresses belong to the placement in each compiled chart. Replay the
    // same ordered commands using the new chart's own namespace references.
    return id === state.order ? state : state.votes.reduce(decide, start(id))
  }
  const vote = gates[state.order].votes.find((v) => v.id === id)
  if (!vote || state.votes.includes(id)) return state
  const region = id.slice(0, id.indexOf(".") + 1)
  const previous = state.votes.find((command) => command.startsWith(region))
  if (previous) {
    const votes = state.votes.map((command) => (command === previous ? id : command))
    return votes.reduce(decide, start(state.order))
  }
  const run = Result.getOrThrow(state.run.send(vote.event))
  return run.trace.at(-1)?.step?.committed ? { ...state, votes: [...state.votes, id], run } : state
}
function gateView({ snapshot, trace }: { snapshot: Frame; trace: readonly Simulator.TraceEntry[] }) {
  const nodes = snapshot.program.nodes
  // The second vote and the join share a commit. The terminal leaves are
  // already gone in the final snapshot, but both entries remain in the trace.
  const entered = trace.flatMap(
    (t) => t.step?.trace?.flatMap((row) => row.entries.map((i) => nodes[i]!)) ?? [],
  )
  const lanes = (["Legal", "Editorial"] as const).map((region) => {
    const leaf = entered.findLast((n) => n.path.startsWith("Reviewing." + region + "."))
    return { region, status: leaf!.tag, kind: leaf!.kind }
  })
  const settled = lanes.filter((l) => l.kind === "Done" || l.kind === "Error").length
  const winner = trace
    .at(-1)
    ?.step?.trace?.flatMap((row) => row.winners)
    .find((w) => w.branch !== undefined)
  const dispatch = nodes.find((n) => n.tag === "ReleaseGate")!.dispatch
  const arms = Object.values(dispatch)
    .flat()
    .map((edge) => {
      const pins = edge.required.map((i) => nodes[i]!)
      const tuple = pins.map((n) => {
        const region = nodes[n.parent]!.tag
        return "[" + region + ", " + region + "." + n.tag + "]"
      })
      const types = lanes.map(({ region }) => {
        const leaf = pins.find((n) => nodes[n.parent]!.tag === region)
        const type =
          leaf?.kind === "Done"
            ? "Exit.Success<string>"
            : leaf?.kind === "Error"
              ? "Exit.Failure<never, string>"
              : "Exit.Exit<string, string>"
        return region + ": " + type
      })
      return {
        syntax: tuple.length ? ".when([" + tuple.join(", ") + "])" : ".orElse()",
        target: nodes[edge.targets[0]!]!.tag,
        types,
      }
    })
  const destination = winner && snapshot.configuration.at(-1)
  const fields =
    winner && Object.fromEntries(Object.entries(snapshot.states.at(-1)!).filter(([key]) => key !== "_tag"))
  return { lanes, settled, winner, arms, destination, fields, seq: snapshot.seq }
}
